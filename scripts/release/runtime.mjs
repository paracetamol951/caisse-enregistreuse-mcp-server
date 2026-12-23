import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../../', import.meta.url));
const json = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
export const entries = { merchant: 'index', essential: 'essential', buyer: 'buyer', nearby: 'buyer' };
export const runtimeNames = Object.keys(entries);
const pkg = json('package.json');

export function releaseMetadata(profile) {
    return profile === 'essential' ? { name: 'kash-essentiel', version: '1.0.0-rc.1' }
        : { name: 'kash-' + profile, version: pkg.version };
}

export function compile(profile, dest) {
    if (!Object.hasOwn(entries, profile) || fs.existsSync(dest)) throw Error('Expected a known profile and new directory');
    const entry = entries[profile];
    const cfg = { ...json('tsconfig.json'), include: [], files: ['src/' + entry + '.ts'] };
    const options = { outDir: path.join(dest, 'build'), noEmitOnError: true, newLine: ts.NewLineKind.LineFeed };
    const config = ts.parseJsonConfigFileContent(cfg, ts.sys, root, options);
    const program = ts.createProgram(config.fileNames, config.options);
    const diagnostics = [...config.errors, ...ts.getPreEmitDiagnostics(program)];
    if (diagnostics.length) {
        throw Error(ts.formatDiagnostics(diagnostics, {
            getCanonicalFileName: f => f, getCurrentDirectory: () => root, getNewLine: () => '\n',
        }));
    }
    fs.mkdirSync(dest);
    // Older checkouts may still have CRLF inside multi-line template literals.
    // The compiler's newLine setting only controls the lines it generates.
    const result = program.emit(undefined, (file, contents, bom) => {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        ts.sys.writeFile(file, contents.replace(/\r\n/g, '\n'), bom);
    });
    if (result.emitSkipped || result.diagnostics.length) throw Error('TypeScript emission failed for ' + profile);
    for (const other of ['index', 'buyer', 'essential', 'stdio', 'cli']) {
        if (fs.existsSync(path.join(dest, 'build', other + '.js')) !== (other === entry)) {
            throw Error(profile + ': unexpected entry point configuration for ' + other);
        }
    }

    // Only the runtime dependencies belong in each standalone package.
    const lock = json('package-lock.json');
    const metadata = releaseMetadata(profile);
    const start = entry === 'buyer' ? 'node start.mjs' : 'node build/' + entry + '.js';
    const manifest = { ...metadata, private: true, type: 'module', scripts: { start },
        engines: pkg.engines, dependencies: pkg.dependencies, overrides: pkg.overrides };
    Object.assign(lock, metadata);
    lock.packages[''] = { ...metadata, dependencies: pkg.dependencies, engines: pkg.engines };
    for (const [file, value] of [['package.json', manifest], ['package-lock.json', lock]]) {
        fs.writeFileSync(path.join(dest, file), JSON.stringify(value, null, 2) + '\n');
    }
    if (entry === 'buyer') {
        // A missing flag on a fresh machine must never switch Nearby to the general catalogue.
        const mode = profile === 'nearby' ? '1' : '0';
        fs.writeFileSync(path.join(dest, 'start.mjs'), [
            "const mode = '" + mode + "';",
            "if ((process.env.MCP_BUYER_NEARBY ?? mode) !== mode) throw Error('Wrong buyer profile');",
            "process.env.MCP_BUYER_NEARBY = mode;",
            "await import('./build/buyer.js');", '',
        ].join('\n'));
    }
    const assets = ['LICENSE'];
    if (entry !== 'buyer') assets.push('locales/en/common.json', 'locales/fr/common.json');
    for (const file of assets) {
        const to = path.join(dest, file);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.writeFileSync(to, fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n'));
    }
}
