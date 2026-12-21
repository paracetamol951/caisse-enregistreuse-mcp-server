import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { compile, runtimeNames } from './runtime.mjs';

if (process.argv.length !== 3) throw Error('Usage: node scripts/release/build.mjs NEW_OUTPUT_DIRECTORY');
const dir = path.resolve(process.argv[2]);
fs.mkdirSync(dir);
const sums = [];
for (const name of runtimeNames) {
    const target = path.join(dir, name);
    compile(name, target);
    const files = fs.readdirSync(target, { recursive: true }).sort();
    for (const rel of files) {
        const file = path.join(target, rel);
        if (!fs.statSync(file).isFile()) continue;
        const hash = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
        sums.push(hash + '  ' + name + '/' + rel.split(path.sep).join('/'));
    }
    console.log('Prepared', name);
}
fs.writeFileSync(path.join(dir, 'SHA256SUMS'), sums.sort().join('\n') + '\n');
