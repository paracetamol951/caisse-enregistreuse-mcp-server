import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';
import { mountKashOAuthMcp } from '../src/support/kashOAuthMcp.ts';
import { discoveryPage } from '../src/support/toolDiscovery.ts';

async function fixture(t, mode, trace = false) {
    const app = express();
    const before = process.env;
    try {
        process.env = { ...before, MCP_KASH_TRACE_DISCOVERY: trace ? '1' : '0', MCP_KASH_OAUTH_ISSUER: 'https://issuer.example',
            MCP_KASH_OAUTH_RESOURCE: 'https://mcp.example/mcp', MCP_KASH_OAUTH_SERVICE_TOKEN: 'x'.repeat(64) };
        if (mode === undefined) delete process.env.MCP_KASH_MERCHANT_CATALOG;
        else process.env.MCP_KASH_MERCHANT_CATALOG = mode;
        mountKashOAuthMcp(app);
    } finally { process.env = before; }
    const server = app.listen(0, '127.0.0.1');
    t.after(() => server.close());
    await once(server, 'listening');
    return 'http://127.0.0.1:' + server.address().port;
}

for (const version of ['2025-11-25', '2026-07-28']) {
    test('Merchant import variants preserve tool definitions and partner isolation ' + version, async t => {
        const full = await fixture(t);
        const paged = await fixture(t, 'paged', true);
        const logs = [];
        t.mock.method(console, 'info', (label, record) => {
            if (label === 'Kash MCP discovery') logs.push(JSON.parse(record));
        });
        const compact = await fixture(t, 'read-only');
        const send = fetch;
        async function post(base, cursor, path = '/mcp', call) {
            const method = call ? 'tools/call' : 'tools/list';
            const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
                'MCP-Protocol-Version': version };
            const params = call ? { name: call, arguments: {} } : { cursor };
            if (call) headers.Authorization = 'Bearer mcp2_' + 'a'.repeat(80);
            if (version === '2026-07-28') {
                headers['Mcp-Method'] = method;
                if (call) headers['Mcp-Name'] = call;
                params._meta = { 'io.modelcontextprotocol/protocolVersion': version,
                    'io.modelcontextprotocol/clientInfo': { name: 'review', version: '1' },
                    'io.modelcontextprotocol/clientCapabilities': {} };
            }
            const res = await send(base + path, { method: 'POST', headers,
                body: JSON.stringify({ jsonrpc: '2.0', method, id: 1, params }) });
            return res.json();
        }
        const original = (await post(full)).result;
        assert.ok(original.tools.length > 200);
        assert.equal(original.nextCursor, undefined);
        const combined = [];
        const sizes = [];
        let cursor;
        do {
            const page = await post(paged, cursor);
            sizes.push(Buffer.byteLength(JSON.stringify(page)));
            assert.ok(sizes.at(-1) < 82 * 1024);
            assert.ok(page.result.tools.length);
            combined.push(...page.result.tools);
            cursor = page.result.nextCursor;
            assert.ok(combined.length <= original.tools.length);
        } while (cursor);
        assert.deepEqual(combined, original.tools);
        const subset = (await post(compact)).result;
        const names = ['inventory_balances', 'order_get', 'order_list', 'product_list', 'sales_summary', 'shop_get_capabilities'];
        assert.deepEqual(subset.tools.map(t => t.name).sort(), names);
        for (const tool of subset.tools) {
            assert.equal(tool.annotations.readOnlyHint, true);
            assert.deepEqual(tool, original.tools.find(t => t.name === tool.name));
        }
        t.diagnostic(JSON.stringify({ count: original.tools.length, full: Buffer.byteLength(JSON.stringify(original)), sizes,
            compact: Buffer.byteLength(JSON.stringify(subset)) }));
        const metadata = await (await send(compact + '/.well-known/oauth-protected-resource/mcp')).json();
        assert.deepEqual(metadata.scopes_supported, ['catalog.read', 'sales.read', 'reports.read']);
        for (const base of [paged, compact]) {
            assert.deepEqual(await post(base, undefined, '/mcp/partner'), await post(full, undefined, '/mcp/partner'));
        }
        assert.ok((await post(paged, 'expired')).error);
        assert.equal(logs.length, sizes.length + 1);
        assert.equal(logs[0].continuation, false);
        assert.equal(logs[0].more, true);
        assert.equal(logs.at(-2).more, false);
        assert.equal(logs.slice(0, -1).reduce((sum, item) => sum + item.count, 0), combined.length);
        assert.ok(!JSON.stringify(logs).includes('expired'));
        const calls = [];
        t.mock.method(globalThis, 'fetch', async url => {
            calls.push(new URL(url).pathname);
            return Response.json({ active: true, iss: 'https://issuer.example', aud: 'https://mcp.example/mcp',
                scope: 'sales.write sales.read', exp: Math.floor(Date.now()/1000) + 600,
                token_ref: 'a'.repeat(64), shop_id: '123' });
        });
        const blocked = await post(compact, undefined, '/mcp', 'order_create');
        assert.ok(blocked.error || blocked.result?.isError);
        assert.match(JSON.stringify(blocked), /not found|unknown tool|not registered/i);
        assert.deepEqual(calls, ['/oauth/introspect']);
    });
}

test('Reject unrecognised modes and obsolete page cursors', async t => {
    await assert.rejects(fixture(t, 'typo'), /MCP_KASH_MERCHANT_CATALOG/);
    const tools = ['a', 'b'].map(name => ({ name, description: 'é'.repeat(24000) }));
    const first = discoveryPage({ tools });
    assert.ok(first.nextCursor);
    assert.throws(() => discoveryPage({ tools: tools.reverse() }, first.nextCursor), { code: -32602 });
});
