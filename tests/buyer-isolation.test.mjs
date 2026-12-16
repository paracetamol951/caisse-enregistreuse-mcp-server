import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { test } from 'node:test';

// Use the actual compiled entry points, without any local credentials or .env file.
const cleanEnv = { SystemRoot: process.env.SystemRoot, DOTENV_CONFIG_PATH: 'tests/nonexistent-buyer.env' };
const buyerPath = '/mcp/buyer';
const protocols = ['2025-11-25', '2026-07-28'];

async function start(t, entry, config) {
    const probe = createServer().listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const port = String(probe.address().port);
    await new Promise(resolve => probe.close(resolve));

    const child = spawn(process.execPath, ['build/' + entry + '.js'], {
        env: { ...cleanEnv, ...config(port) }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    let logs = '';
    child.stderr.on('data', chunk => { logs += chunk; });
    const exited = once(child, 'exit');
    async function stop() {
        if (child.exitCode === null && child.signalCode === null) child.kill();
        await exited;
    }
    t.after(stop);
    await Promise.race([
        once(child.stdout, 'data', { signal: AbortSignal.timeout(60000) }),
        exited.then(() => { throw new Error('Unexpected shutdown of ' + entry + ': ' + logs); }),
    ]);
    return { base: 'http://127.0.0.1:' + port, stop };
}

function rpc(url, version, method, params = {}, headers = {}) {
    const modern = version === '2026-07-28';
    const clientInfo = { name: 'isolation-test', version: '1' };
    if (method === 'initialize') params = { protocolVersion: version, capabilities: {}, clientInfo };
    if (modern) params = { ...params, _meta: {
        'io.modelcontextprotocol/protocolVersion': version,
        'io.modelcontextprotocol/clientInfo': clientInfo,
        'io.modelcontextprotocol/clientCapabilities': {},
    } };
    return fetch(url, {
        method: 'POST', signal: AbortSignal.timeout(10000),
        headers: {
            'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
            'MCP-Protocol-Version': version,
            ...(modern && { 'Mcp-Method': method }),
            ...(modern && method === 'tools/call' && { 'Mcp-Name': params.name }),
            ...headers,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
}

async function list(url, version) {
    const reply = await rpc(url, version, 'tools/list');
    assert.equal(reply.status, 200);
    assert.equal(reply.headers.has('mcp-session-id'), false);
    return (await reply.json()).result.tools;
}

test('buyer and existing merchant/partner processes have disjoint routes and tools', async t => {
    const merchant = await start(t, 'index', port => ({
        PORT: port, MCP_KASH_OAUTH_RESOURCE: 'https://mcp.example/mcp',
        MCP_KASH_OAUTH_ISSUER: 'https://issuer.example', MCP_KASH_OAUTH_SERVICE_TOKEN: 's'.repeat(64),
    }));
    const buyer = await start(t, 'buyer', port => ({ MCP_BUYER_PORT: port, PORT: new URL(merchant.base).port }));
    const url = buyer.base + buyerPath;
    assert.deepEqual(await (await fetch(buyer.base + '/healthz')).json(), { service: 'kash-buyer', status: 'ok' });
    assert.equal((await rpc(merchant.base + buyerPath, protocols[0], 'tools/list')).status, 404);
    for (const path of ['/mcp', '/mcp/partner']) {
        assert.equal((await rpc(buyer.base + path, protocols[0], 'tools/list')).status, 404);
        assert.equal((await fetch(buyer.base + '/.well-known/oauth-protected-resource' + path)).status, 404);
        const metadata = await fetch(merchant.base + '/.well-known/oauth-protected-resource' + path);
        assert.equal((await metadata.json()).resource, 'https://mcp.example' + path);
    }
    assert.equal((await fetch(buyer.base + '/.well-known/oauth-protected-resource' + buyerPath)).status, 404);

    for (const version of protocols) {
        const discovery = await rpc(url, version, version === protocols[0] ? 'initialize' : 'server/discover');
        const { result } = await discovery.json();
        const info = version === protocols[0] ? result.serverInfo : result._meta['io.modelcontextprotocol/serverInfo'];
        assert.equal(info.name, 'kash-buyer');
        const tools = await list(url, version);
        assert.deepEqual(tools.map(tool => tool.name), ['buyer_get_capabilities']);
        assert.deepEqual(tools[0].securitySchemes, [{ type: 'noauth' }]);
        assert.equal(tools[0].annotations.readOnlyHint, true);
        const call = await rpc(url, version, 'tools/call', { name: tools[0].name, arguments: {} });
        assert.deepEqual((await call.json()).result.structuredContent, { service: 'kash-buyer', features: [] });
        for (const [path, name] of [['/mcp', 'order_create'], ['/mcp/partner', 'partner_list_products']]) {
            const names = (await list(merchant.base + path, version)).map(tool => tool.name);
            assert.ok(names.includes(name), name);
            assert.ok(!names.includes(tools[0].name));
            const denied = await rpc(url, version, 'tools/call', { name, arguments: {} });
            const message = await denied.json();
            assert.ok(message.error || message.result?.isError, name);
        }
    }

    await buyer.stop();
    assert.ok((await list(merchant.base + '/mcp', protocols[0])).some(tool => tool.name === 'order_create'));
    assert.ok((await list(merchant.base + '/mcp/partner', protocols[1])).some(tool => tool.name === 'partner_list_products'));
});

test('buyer accepts only public requests and bounds JSON bodies', async t => {
    const buyer = await start(t, 'buyer', port => ({ MCP_BUYER_PORT: port }));
    const url = buyer.base + buyerPath;
    for (const headers of [
        { Authorization: 'Bearer mcp2_' + 'a'.repeat(80) },
        { Authorization: 'Bearer kmp_test_' + 'b'.repeat(80) },
        { 'X-Api-Key': 'example' }, { 'X-Shop-Id': '12' }, { 'X-Kash-Mcp-Token-Ref': 'c'.repeat(64) },
        { Origin: 'https://another.example' },
    ]) {
        const reply = await rpc(url, protocols[0], 'tools/list', {}, headers);
        assert.equal(reply.status, 403);
        assert.equal(reply.headers.has('www-authenticate'), false);
    }
    assert.equal((await rpc(url + '?key=example', protocols[0], 'tools/list')).status, 403);
    assert.equal((await fetch(url)).status, 405);
    for (const [body, status] of [['{"bad"', 400], [JSON.stringify({ data: 'x'.repeat(32768) }), 413]]) {
        const reply = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
        assert.equal(reply.status, status);
        assert.equal(reply.headers.get('cache-control'), 'no-store');
    }
    assert.equal((await rpc(url, protocols[0], 'tools/list', {}, { Origin: 'https://mcp.kash.click' })).status, 200);
});

test('buyer refuses to start with inherited merchant or partner credentials', () => {
    for (const key of ['MCP_KASH_OAUTH_SERVICE_TOKEN', 'KASH_PARTNER_OAUTH_ACCESS_TOKEN']) {
        const child = spawnSync(process.execPath, ['build/buyer.js'], {
            env: { ...cleanEnv, [key]: 'example-private-value' }, encoding: 'utf8', windowsHide: true, timeout: 60000,
        });
        assert.equal(child.status, 1);
        assert.match(child.stderr, /without merchant or partner credentials/);
        assert.doesNotMatch(child.stderr, /example-private-value/);
    }
});
