// Public contract comparison. No token, writes or OAuth requests.
import { once } from 'node:events';
import { isDeepStrictEqual } from 'node:util';
import { readFileSync } from 'node:fs';
import express from 'express';

Object.assign(process.env, {
    MCP_KASH_OAUTH_ISSUER: 'https://issuer.invalid',
    MCP_KASH_OAUTH_RESOURCE: 'https://sandbox.invalid/mcp',
    MCP_KASH_OAUTH_SERVICE_TOKEN: 'x'.repeat(64),
    MCP_KASH_MERCHANT_CATALOG: 'full', MCP_KASH_TRACE_DISCOVERY: '0',
    MCP_LANG: process.env.MCP_LANG || 'fr',
});
const { mountKashOAuthMcp } = await import('../src/support/kashOAuthMcp.ts');
const app = express();
mountKashOAuthMcp(app);
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
async function inspect(url) {
    const protocolVersion = '2025-11-25';
    let id = 0;
    async function send(method, params) {
        const res = await fetch(url, {
            method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
            headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
                'MCP-Protocol-Version': protocolVersion },
            body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
        });
        if (!res.ok) throw Error(method + ' HTTP ' + res.status);
        const rpc = await res.json();
        if (!rpc.result || rpc.id !== id) throw Error(method + ' invalid response');
        return rpc.result;
    }
    const init = await send('initialize', { protocolVersion, capabilities: {},
        clientInfo: { name: 'Kash deployment check', version: '1' } });
    const tools = new Map(), seen = new Set();
    let cursor;
    do {
        if (seen.has(cursor) || seen.size >= 100) throw Error('Invalid pagination');
        seen.add(cursor);
        const result = await send('tools/list', { cursor });
        if (!result.tools.length) throw Error('Empty page');
        for (const tool of result.tools) {
            if (tools.has(tool.name)) throw Error('Duplicate tool name');
            tools.set(tool.name, tool);
        }
        cursor = result.nextCursor;
    } while (cursor);
    console.log(new URL(url).hostname, init.serverInfo.version, tools.size, 'tools, pages', seen.size);
    return { version: init.serverInfo.version, tools };
}
try {
    const local = await inspect('http://127.0.0.1:' + server.address().port + '/mcp');
    const live = await inspect('https://mcp.kash.click/mcp');
    const expected = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version;
    const names = new Set([...local.tools.keys(), ...live.tools.keys()]);
    const differences = [...names].filter(name => !isDeepStrictEqual(local.tools.get(name), live.tools.get(name)));
    const changed = {};
    for (const name of differences) {
        const a = local.tools.get(name), b = live.tools.get(name);
        const fields = a && b ? [...new Set([...Object.keys(a), ...Object.keys(b)])]
            .filter(key => !isDeepStrictEqual(a[key], b[key])) : [a ? 'localOnly' : 'liveOnly'];
        for (const field of fields) changed[field] = (changed[field] || 0) + 1;
    }
    const review = ['shop_get_capabilities', 'product_list', 'inventory_balances', 'sales_summary', 'order_list', 'order_get'];
    console.log({ expected, differences: differences.length, changed,
        reviewDifferences: review.filter(name => differences.includes(name)), sample: differences.slice(0, 10) });
    if (expected !== live.version || differences.length) process.exitCode = 2;
} finally {
    server.close();
}
