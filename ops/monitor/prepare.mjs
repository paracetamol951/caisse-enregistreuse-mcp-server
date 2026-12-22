// Produce a standalone local package. No discovery, network, package install or service activation.
import { constants } from 'node:fs';
import { copyFile, mkdir, writeFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const [kashRoot, output, ...rest] = process.argv.slice(2);
if (!kashRoot || !output || rest.length) throw Error('Usage: node ops/monitor/prepare.mjs KASH_PHP_ROOT NEW_DIRECTORY');
const here = dirname(fileURLToPath(import.meta.url));
const dest = resolve(output);
const files = [
    'README.md', 'check.mjs', 'oauth.mjs', 'kash-mcp-watch@.service', 'kash-mcp-watch@availability.timer',
    'kash-mcp-watch@catalogues.timer', 'kash-mcp-ip.service', 'kash-mcp-ip.timer',
    'kash-mcp-oauth.service', 'kash-mcp-oauth.timer',
];
const php = ['scripts/mcp_oauth_openai_addresses.mjs', 'includes/mcpOAuthOpenAIAddresses.php'];
const sums = [];
await mkdir(dest);
for (const name of [...files, ...php]) {
    const source = join(php.includes(name) ? resolve(kashRoot) : here, name);
    const target = join(dest, name);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(source, target, constants.COPYFILE_EXCL);
    sums.push(createHash('sha256').update(await readFile(target)).digest('hex') + '  ' + name);
}
await writeFile(join(dest, 'SHA256SUMS'), sums.sort().join('\n') + '\n', { flag: 'wx' });
console.log('Prepared ' + sums.length + ' monitoring files. No services installed.');
