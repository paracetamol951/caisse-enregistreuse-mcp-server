// Run after npm run build. A local file sync never publishes a registry entry.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { aiCatalog, cards } from '../build/support/mcpDiscovery.js';

const { values } = parseArgs({ options: {
    write: { type: 'boolean' },
    'site-dir': { type: 'string' },
} });

function sync(file, contents) {
    const json = JSON.stringify(contents, null, 2) + '\n';
    if (values.write) writeFileSync(file, json);
    else if (readFileSync(file, 'utf8').replaceAll('\r\n', '\n') !== json) {
        throw new Error('Outdated MCP discovery file: ' + file);
    }
}

for (const [role, card] of Object.entries(cards)) {
    const file = role === 'merchant' ? 'server.json' : 'server.' + role + '.json';
    sync(new URL('../' + file, import.meta.url), {
        ...card, $schema: 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json',
    });
}
if (values['site-dir']) sync(join(values['site-dir'], 'ai-catalog.json'), aiCatalog);
console.log('MCP registry files' + (values['site-dir'] ? ' and site AI catalog' : '') + (values.write ? ' written.' : ' verified.'));
