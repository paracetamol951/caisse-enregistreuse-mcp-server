// Public discovery only. No account or tool calls.
import assert from 'node:assert/strict';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { Client as Legacy } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport as LegacyHTTP } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

import { once } from 'node:events';
const required = ['shop_get_capabilities', 'product_list', 'inventory_balances',
    'sales_summary', 'order_list', 'order_get'];

async function check(endpoint, label, ClientClass, Transport) {
    const client = new ClientClass({ name: 'Kash-discovery-review', version: '1.0' });
    try {
        await client.connect(new Transport(endpoint));
        const tools = [];
        const cursors = new Set();
        let cursor;
        do {
            assert(!cursors.has(cursor), 'Repeated discovery cursor');
            cursors.add(cursor);
            const page = await client.listTools(cursor ? { cursor } : {});
            tools.push(...page.tools);
            cursor = page.nextCursor;
        } while (cursor);
        const names = tools.map(t => t.name).sort();
        assert.equal(new Set(names).size, names.length, 'Duplicate tool names');
        const subset = required.map(name => {
            const tool = tools.find(t => t.name === name);
            assert(tool, 'Missing ' + name);
            assert.equal(tool.annotations?.readOnlyHint, true, name);
            return tool;
        });
        const size = items => Buffer.byteLength(JSON.stringify({ tools: items }));
        console.log(label, { listToolsCalls: cursors.size, count: names.length,
            catalogBytes: size(tools), reviewBytes: size(subset) });
        return names;
    } finally {
        await client.close();
    }
}

async function compare(endpoint) {
    const legacyNames = await check(endpoint, 'sdk', Legacy, LegacyHTTP);
    const modernNames = await check(endpoint, 'client', Client, StreamableHTTPClientTransport);
    assert.deepEqual(modernNames, legacyNames);
    return legacyNames;
}

if (process.argv.includes('--local')) {
    const { default: express } = await import('express');
    const { mountKashOAuthMcp } = await import('../src/support/kashOAuthMcp.ts');
    Object.assign(process.env, { MCP_KASH_OAUTH_ISSUER: 'https://issuer.example',
        MCP_KASH_OAUTH_RESOURCE: 'https://mcp.example/mcp', MCP_KASH_OAUTH_SERVICE_TOKEN: 'x'.repeat(64) });
    let full;
    for (const mode of ['full', 'paged', 'read-only']) {
        console.log(mode);
        process.env.MCP_KASH_MERCHANT_CATALOG = mode;
        const app = express();
        mountKashOAuthMcp(app);
        const server = app.listen(0, '127.0.0.1');
        try {
            await once(server, 'listening');
            const names = await compare(new URL('http://127.0.0.1:' + server.address().port + '/mcp'));
            if (mode === 'full') full = names;
            else assert.deepEqual(names, mode === 'paged' ? full : [...required].sort());
        } finally { server.close(); }
    }
} else {
    await compare(new URL('https://mcp.kash.click/mcp'));
}
