import fs from 'node:fs';
import path from 'node:path';
import { launch } from './local.mjs';
import { capture, reference, verify } from './catalogues.mjs';

const [input, dest] = process.argv.slice(2);
if (!input || process.argv.length > 4) throw Error('Usage: node scripts/release/check.mjs DIRECTORY|--public [NEW_REPORT.json]');
const processes = [];
const bases = {};

try {
    if (input !== '--public') {
        for (const [k, file] of Object.entries({ merchant: 'build/index.js', essential: 'build/essential.js',
            buyer: 'start.mjs', nearby: 'start.mjs' })) {
            const dir = path.join(path.resolve(input), k);
            if (fs.existsSync(path.join(dir, '.env'))) throw Error('Expected an isolated runtime for ' + k);
            bases[k] = await launch(processes, dir, file, k);
        }
    }
    const data = await capture(input === '--public' ? null : bases);
    if (dest) fs.writeFileSync(dest, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
    verify(data, reference());
    console.log('All five catalogues, instructions and guide pages match the approved reference on both protocols.');
} finally {
    for (const child of processes) if (child.exitCode === null) child.kill();
}
