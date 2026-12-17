import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';

// Use the actual compiled entry points, without any local credentials or .env file.
export const cleanEnv = { SystemRoot: process.env.SystemRoot, DOTENV_CONFIG_PATH: 'tests/nonexistent-buyer.env' };
export const buyerPath = '/mcp/buyer';
export const protocols = ['2025-11-25', '2026-07-28'];

export async function start(t, entry, config) {
    const probe = createServer().listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const port = String(probe.address().port);
    await new Promise(resolve => probe.close(resolve));

    const child = spawn(process.execPath, ['build/' + entry + '.js'], {
        cwd: new URL('../', import.meta.url),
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

export function rpc(url, version, method, params = {}, headers = {}) {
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
            ...(modern && method === 'resources/read' && { 'Mcp-Name': params.uri }),
            ...headers,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
}

export async function assertBuyerGuide(url, version, tools, pilot) {
    const read = async (method, params) => {
        const response = await rpc(url, version, method, params);
        assert.equal(response.status, 200);
        const message = await response.json();
        assert.ok(message.result, JSON.stringify(message.error));
        return message.result;
    };
    const discovery = await read(version === protocols[0] ? 'initialize' : 'server/discover');
    assert.ok(discovery.capabilities.resources);
    assert.match(discovery.instructions, /kash:\/\/guide\/start/);
    assert.match(discovery.instructions, /buyer_get_capabilities/);
    assert.equal(discovery.instructions.includes('buyer_get_connection'), pilot);
    const { resources } = await read('resources/list');
    const ids = ['start', 'shops', 'catalog'];
    if (pilot) ids.push('connection', 'orders', 'cart', 'checkout');
    assert.deepEqual(resources.map(r => r.uri), ids.map(id => 'kash://guide/' + id));
    assert.deepEqual((await read('resources/templates/list')).resourceTemplates, []);
    const names = [];
    for (const { uri, mimeType } of resources) {
        assert.equal(mimeType, 'text/markdown');
        const { contents } = await read('resources/read', { uri });
        assert.equal(contents.length, 1);
        const [page] = contents;
        assert.equal(page.uri, uri);
        assert.equal(page.mimeType, mimeType);
        assert.doesNotMatch(page.text, /shop_get_capabilities|partner_list_products|order_create|kash:\/\/spec/);
        if (!pilot) assert.doesNotMatch(page.text, /buyer_get_connection|buyer\.(cart|orders)|list_my_orders|prepare_cart|get_checkout_link/);
        if (uri === 'kash://guide/start') {
            assert.match(page.text, /\/mcp_buyer\//);
            assert.deepEqual([...page.text.matchAll(/\((kash:\/\/guide\/[^)]+)\)/g)].map(m => m[1]), resources.slice(1).map(r => r.uri));
        } else {
            const topic = [...page.text.matchAll(/\x60([a-z0-9_]+)\x60/g)].map(m => m[1]);
            assert.ok(topic.length, uri);
            names.push(...topic);
        }
    }
    assert.deepEqual(names.sort(), tools.map(t => t.name).sort());
    for (const id of ['shop', 'application', 'start?shop_id=123', ...(pilot ? [] : ['orders', 'cart'])]) {
        const response = await rpc(url, version, 'resources/read', { uri: 'kash://guide/' + id });
        const message = await response.json();
        assert.ok(message.error && !message.result, id);
    }
    return discovery;
}
