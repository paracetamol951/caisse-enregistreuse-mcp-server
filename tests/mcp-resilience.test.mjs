import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { channel } from 'node:diagnostics_channel';
import { gzipSync } from 'node:zlib';
import express from 'express';
import { readText, orderPage, OversizedResponse } from '../build/support/responseBody.js';
import { callPartnerRead, partnerReadPlan } from '../build/support/partnerReadTransport.js';
import { mountKashOAuthMcp } from '../build/support/kashOAuthMcp.js';
import { snapshotPage } from '../build/tools/data.js';
import { workerOutput } from '../build/support/workerOutputs.js';
import { definePartnerTool } from '../build/support/partnerDomainTools.js';

async function listen(t, server) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => { server.closeAllConnections(); server.close(); });
    return 'http://127.0.0.1:' + server.address().port;
}

test('stream budget counts decoded bytes, handles UTF-8 boundaries and expires after headers', async t => {
    const base = await listen(t, createServer((req, res) => {
        if (req.url === '/slow') { res.write('['); return; }
        res.writeHead(200, { 'Content-Encoding': 'gzip' });
        res.end(gzipSync('x'.repeat(4096)));
    }));
    await assert.rejects(readText(await fetch(base), 128), OversizedResponse);
    const bytes = Buffer.from('café');
    const stream = new ReadableStream({ start(c) { c.enqueue(bytes.slice(0, 4)); c.enqueue(bytes.slice(4)); c.close(); } });
    assert.equal(await readText(new Response(stream), 5), 'café');
    const response = await fetch(base + '/slow', { signal: AbortSignal.timeout(3000) });
    await assert.rejects(readText(response), error => ['TimeoutError', 'AbortError'].includes(error.name));
});

test('lists stop on a bounded page and resume at the next opaque cursor', async () => {
    const rows = Array.from({ length: 1001 }, (_, id) => ({ id }));
    const snapshot = snapshotPage(rows);
    assert.equal(snapshot.data.length, 1000);
    assert.deepEqual(snapshotPage(rows, snapshot.nextCursor), [rows[1000]]);
    rows[0].id = 2;
    assert.throws(() => snapshotPage(rows, snapshot.nextCursor));
    const args = new URLSearchParams();
    const seen = [];
    const load = () => callPartnerRead('https://issuer.example', '3', partnerReadPlan('/workers/getClients.php', args), async url => {
        const index = Number(url.searchParams.get('cursor') ?? 0);
        seen.push(index);
        return Response.json({ data: [{ id: index }], pagination: { next_cursor: index < 5 ? String(index + 1) : null } });
    });
    const first = await load();
    assert.equal(first.partial, true);
    assert.equal(first.data.length, 5);
    args.set('cursor', first.nextCursor);
    assert.deepEqual(await load(), [{ id: '5' }]);
    assert.deepEqual(seen, [0,1,2,3,4,5]);
    const cursor = '1760000000~undated~111';
    assert.deepEqual(orderPage([{ id: 111 }], new Headers({ 'X-Kash-Next-Cursor': cursor })),
        { data: [{ id: 111 }], partial: true, nextCursor: cursor });
    assert.throws(() => orderPage([], new Headers({ 'X-Kash-Next-Cursor': 'unexpected' })));
});

test('legacy creation, edit and fiscal outputs reject incomplete success records', () => {
    const ack = { success: true, result: 'OK' };
    for (const name of ['client_add', 'plu_add', 'payment_mode_add']) {
        const schema = workerOutput(name);
        assert.equal(schema.safeParse(ack).success, false);
        assert.equal(schema.safeParse({ ...ack, ID: 0 }).success, false);
        assert.equal(schema.safeParse({ ...ack, ID: '12' }).success, true);
    }
    assert.equal(workerOutput('account_edit').safeParse(ack).success, true);
    assert.equal(workerOutput('account_edit').safeParse({ success: false }).success, false);
    assert.equal(workerOutput('order_create').safeParse({ result: 'ok', orderID: 1 }).success, false);
});

test('conflicts distinguish ongoing work, stale state and key reuse without replay', async t => {
    let code, calls = 0, handler;
    const base = await listen(t, createServer((_req, res) => {
        calls++;
        res.writeHead(409);
        res.end(JSON.stringify({ error: { code } }));
    }));
    definePartnerTool('test', 'test', 'test', [], {}, {}, () => ({
        path: '/test', method: 'POST', body: {}, idempotencyKey: 'same-key',
    }), { mutation: true }).register({ registerTool(_name, _config, fn) { handler = fn; return {}; } },
        () => ({ shopId: '1', base, headers: {} }), false, 'unavailable');
    for (const [value, pattern] of [['idempotency_conflict', /different request/],
        ['version_conflict', /current state/], ['operation_in_progress', /same key/], ['other', /current state/]]) {
        code = value;
        const result = await handler({});
        assert.equal(result.isError, true);
        assert.match(result.content[0].text, pattern);
    }
    assert.equal(calls, 4);
});

test('hosted discovery publishes the package version, contracts and write recovery coverage', async t => {
    const pkg = JSON.parse(await readFile('package.json', 'utf8'));
    assert.equal(JSON.parse(await readFile('server.json', 'utf8')).version, pkg.version);
    const recovery = await readFile('doc/mcp-recovery.md', 'utf8');
    const app = express();
    process.env.MCP_KASH_OAUTH_SERVICE_TOKEN = 'x'.repeat(64);
    mountKashOAuthMcp(app);
    const base = await listen(t, createServer(app));
    for (const path of ['/mcp','/mcp/partner']) {
        const init = await rpc(base + path, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
        assert.equal((await init.json()).result.serverInfo.version, pkg.version);
        const listed = await rpc(base + path, 'tools/list', {});
        const payload = await listed.json();
        assert.ok(payload.result, JSON.stringify(payload.error));
        const tools = payload.result.tools;
        assert.ok(tools.length > 0);
        for (const tool of tools) {
            assert.equal(tool.outputSchema?.type, 'object', tool.name);
            if (!tool.annotations.readOnlyHint) assert.ok(recovery.includes('| ' + tool.name + ' |'), tool.name);
        }
    }
});

const nativeFetch = globalThis.fetch;
function rpc(url, method, params, token) {
    return nativeFetch(url, { method: 'POST', headers: {
        'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': '2025-11-25', ...(token ? { Authorization: 'Bearer ' + token } : {}),
    }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
}

test('saturation leaves discovery and reserved reads available and emits no credentials', async t => {
    const app = express();
    process.env.MCP_KASH_OAUTH_SERVICE_TOKEN = 'x'.repeat(64);
    mountKashOAuthMcp(app, { discovery: 1, read: 1, business: 1 });
    const url = await listen(t, createServer(app)) + '/mcp';
    const events = [], observe = value => events.push(value);
    const metrics = channel('kash.mcp.http');
    metrics.subscribe(observe);
    const entered = Promise.withResolvers(), release = Promise.withResolvers();
    t.after(() => { release.resolve(); metrics.unsubscribe(observe); globalThis.fetch = nativeFetch; });
    globalThis.fetch = async () => {
        entered.resolve();
        await release.promise;
        return Response.json({ active: false });
    };
    const token = 'mcp2_' + 'a'.repeat(80);
    const pending = rpc(url, 'tools/call', { name: 'client_add' }, token);
    await entered.promise;
    const busy = await rpc(url, 'tools/call', { name: 'client_add' }, token);
    assert.equal(busy.status, 429);
    assert.equal(busy.headers.get('Retry-After'), '1');
    assert.equal((await rpc(url, 'tools/list', {})).status, 200);
    assert.equal((await rpc(url, 'tools/call', { name: 'order_detail' })).status, 401);
    release.resolve();
    assert.equal((await pending).status, 401);
    assert.equal((await rpc(url, 'tools/call', { name: 'client_add' })).status, 401);
    assert.ok(events.some(e => e.introspectionMs >= 0));
    assert.ok(!JSON.stringify(events).includes(token));
});
