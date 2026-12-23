// Run from the repository after npm ci. Compile the dependencies of one entry point only.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
if (process.argv.length !== 3) throw new Error('Usage: node scripts/build-essential.mjs NEW_OUTPUT_DIRECTORY');
const dest = path.resolve(process.argv[2]);
if (fs.existsSync(dest)) throw new Error('Use a new empty destination');
const read = f => JSON.parse(fs.readFileSync(path.join(root, f),'utf8'));
const pkg = read('package.json');
const lock = read('package-lock.json');
const cfg = { ...read('tsconfig.json'), include: [], files: ['src/essential.ts'] };
const config = ts.parseJsonConfigFileContent(cfg, ts.sys, root, { outDir:path.join(dest,'build'), noEmitOnError:true });
const program = ts.createProgram(config.fileNames, config.options);
const diagnostics = [...config.errors, ...ts.getPreEmitDiagnostics(program)];
if (diagnostics.length) {
    console.error(ts.formatDiagnostics(diagnostics, {
        getCanonicalFileName:f=>f, getCurrentDirectory:()=>root, getNewLine:()=>'\n',
    }));
    process.exit(1);
}
fs.mkdirSync(dest);
const result = program.emit();
if (result.emitSkipped || result.diagnostics.length) throw new Error('TypeScript emission failed');
for (const file of ['index.js','buyer.js','stdio.js','cli.js']) {
    if (fs.existsSync(path.join(dest,'build',file))) throw new Error('Unexpected public entry point: '+file);
}
const metadata = { name:'kash-essentiel', version:'1.0.0-rc.1' };
const manifest = { ...metadata, private:true, type:'module', scripts:{ start:'node build/essential.js' },
    engines:pkg.engines, dependencies:pkg.dependencies, overrides:pkg.overrides };
Object.assign(lock, metadata);
lock.packages[''] = { ...metadata, dependencies:pkg.dependencies, engines:pkg.engines };
for (const [file, value] of [['package.json',manifest], ['package-lock.json',lock]]) {
    fs.writeFileSync(path.join(dest,file), JSON.stringify(value,null,2)+'\n');
}
for (const lang of ['en','fr']) {
    const file = 'locales/'+lang+'/common.json';
    fs.mkdirSync(path.dirname(path.join(dest,file)), { recursive:true });
    fs.copyFileSync(path.join(root,file),path.join(dest,file));
}
fs.copyFileSync(path.join(root,'LICENSE'),path.join(dest,'LICENSE'));
console.log('Kash Essentiel runtime prepared. Install the locked runtime dependencies with npm ci --omit=dev --ignore-scripts.');
