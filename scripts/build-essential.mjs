import path from 'node:path';
import { compile } from './release/runtime.mjs';

if (process.argv.length !== 3) throw Error('Usage: node scripts/build-essential.mjs NEW_OUTPUT_DIRECTORY');
compile('essential', path.resolve(process.argv[2]));
console.log('Kash Essentiel runtime prepared. Install the locked runtime dependencies with npm ci --omit=dev --ignore-scripts.');
