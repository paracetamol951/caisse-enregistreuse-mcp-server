import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { mountKashOAuthMcp } from '../build/support/kashOAuthMcp.js';

const operationId = 'a'.repeat(32);
const otherId = 'b'.repeat(32);
const confirm = { operationId, previewToken: 'c'.repeat(64), apply: true };
const download = { operationId, operationKind: 'export' };
const bytes = Buffer.from('PRIVATE');
const part = { rows: 1, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
const file = { state: 'succeeded', filename: 'PRIVATE.csv', mediaType: 'text/csv', ...part };
const single = { ...file, contentBase64: bytes.toString('base64') };
const manifest = {
    ...file, rows: 2, size: bytes.length * 2, expiresAt: '2027-01-01T00:00:00Z',
    sha256: createHash('sha256').update(bytes).update(bytes).digest('hex'),
    parts: [1, 2].map(n => ({ ...part, part: n })),
};

async function fixture(t) {
    const fetchLocal = globalThis.fetch;
    const issuer = 'https://issuer.example';
    const resource = 'https://mcp.example/mcp';
    const config = {
        MCP_KASH_OAUTH_ISSUER: issuer, MCP_KASH_OAUTH_RESOURCE: resource,
        MCP_KASH_OAUTH_SERVICE_TOKEN: 'd'.repeat(64),
    };
    const previous = Object.entries(config).map(([key]) => [key, process.env[key]]);
    Object.assign(process.env, config);
    let response, calls = 0;
    globalThis.fetch = async (url, options) => {
        const target = new URL(url);
        assert.equal(target.origin, issuer);
        if (target.pathname === '/oauth/introspect') return Response.json({
            active: true, iss: issuer, aud: resource, token_ref: 'e'.repeat(64), shop_id: '42',
            exp: Math.floor(Date.now() / 1000) + 3600,
            scope: 'settings.write reports.read catalog.read catalog.write customers.read customers.write',
        });
        calls++;
        if (target.pathname === '/workers/editClient.php') {
            assert.equal(options.headers['Idempotency-Key'], 'client-edit-fixture-1');
            assert.deepEqual(Object.fromEntries(options.body), { shopID: '42', id: '12', 'data[name]': 'Demo' });
        }
        if (target.pathname === '/workers/delClient.php') {
            assert.equal(options.headers['Idempotency-Key'], 'client-delete-fixture-1');
            assert.deepEqual(Object.fromEntries(options.body), { shopID: '42', id: '12', confirm: '1' });
        }
        return Response.json(response);
    };
    t.after(() => {
        globalThis.fetch = fetchLocal;
        for (const [key, value] of previous) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });
    const app = express();
    mountKashOAuthMcp(app);
    app.use((_req, res) => { calls++; res.json(response); });
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port;
    const client = new Client({ name: 'result-integrity', version: '1' });
    t.after(async () => { await client.close(); server.closeAllConnections(); server.close(); });
    await client.connect(new StdioClientTransport({
        command: process.execPath, args: ['build/stdio.js'], stderr: 'ignore',
        env: { API_BASE: base, SHOPID: '42', APIKEY: 'example', KASH_PARTNER_API_KEY: 'kash_' + 'f'.repeat(64) },
    }));
    const oauth = async params => {
        const reply = await fetchLocal(base + '/mcp', {
            method: 'POST', headers: {
                'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
                'MCP-Protocol-Version': '2025-11-25', Authorization: 'Bearer mcp2_' + 'a'.repeat(80),
            },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params }),
        });
        return (await reply.json()).result;
    };
    return async (transport, name, args, data) => {
        response = data;
        const before = calls;
        const params = { name, arguments: args };
        const result = transport === 'STDIO' ? await client.callTool(params) : await oauth(params);
        assert.equal(calls - before, 1, transport + ' ' + name + ' must issue exactly one business request');
        return result;
    };
}

test('worker acknowledgements and operation identity across both transports', async t => {
    const call = await fixture(t);
    for (const transport of ['STDIO', 'OAuth']) {
        await t.test(transport + ' requires proof of creation and accepts ID-less edits and deletes', async () => {
            const ack = { success: true, result: 'OK' };
            const add = data => transport === 'STDIO'
                ? call(transport, 'payment_mode_add', { title: 'Cash' }, data)
                : call(transport, 'client_add', { name: 'Demo', idempotencyKey: 'client-add-fixture-1' }, data);
            for (const data of [null, {}, ack, { ...ack, result: 'pending', ID: 12 }, { ...ack, ID: 0 }, { ...ack, ID: '' }, { ID: 12, success: true }]) {
                const result = await add(data === null ? null : { ...data, note: 'PRIVATE' });
                assert.equal(result.isError, true);
                assert.equal(result.structuredContent, undefined);
                assert.match(result.content[0].text, /check.*before retrying/i);
                assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
            }
            for (const ID of [12, '12']) {
                const result = await add({ ...ack, ID, note: 'PRIVATE' });
                assert.deepEqual(result.structuredContent, { ...ack, ID });
                assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
            }
            const changes = transport === 'STDIO'
                ? [['account_edit', { shopName: 'Demo' }], ['payment_mode_delete', { id: 12 }], ['client_edit', { id: 12, name: 'Demo' }], ['client_delete', { id: 12 }]]
                : [['client_edit', { id: 12, name: 'Demo', confirm: true, idempotencyKey: 'client-edit-fixture-1' }], ['client_delete', { id: 12, confirm: true, idempotencyKey: 'client-delete-fixture-1' }]];
            for (const [name, args] of changes) {
                assert.equal((await call(transport, name, args, {})).isError, true);
                assert.deepEqual((await call(transport, name, args, ack)).structuredContent, ack);
            }
        });
        if (transport === 'STDIO') {
            await t.test('Local product, department and VAT management remains available with a classic API key', async () => {
                const ack = { success: true, result: 'OK' };
                for (const [name, args, data] of [
                    ['vat_add', { title: 'VAT', rate: 20 }, { ...ack, ID: 12 }],
                    ['plu_add', { title: 'Demo', stock: 12 }, { ...ack, ID: 12 }],
                    ['plu_edit', { id: 12, stock: 0 }, ack],
                    ['plu_delete', { id: 12 }, ack],
                    ['dept_add', { title: 'Demo' }, { ...ack, ID: 12 }],
                    ['dept_edit', { id: 12, title: 'Demo' }, ack],
                    ['dept_delete', { id: 12 }, ack],
                    ['vat_edit', { id: 12, rate: 10 }, ack],
                    ['vat_delete', { id: 12 }, ack],
                ]) {
                    assert.deepEqual((await call(transport, name, args, data)).structuredContent, data);
                }
            });
        }
        await t.test(transport + ' rejects another operation before exposing status, rows, links or bytes', async () => {
            for (const [name, args, data] of [
                ['get_async_operation', download, { state: 'queued', summary: 'PRIVATE' }],
                ['get_async_operation_result', { operationId, operationKind: 'import' },
                    { state: 'partial', summary: {}, rows: [{ error: 'PRIVATE' }], nextAfter: null }],
                ['get_async_operation_result', download, single],
                ['get_async_operation_result', download, manifest],
                ['get_async_operation_result', { ...download, part: 1 }, { ...single, part: 1 }],
                ['confirm_catalog_import', confirm, { state: 'queued' }],
                ['confirm_customer_import', confirm, { state: 'queued' }],
            ]) {
                const wrong = await call(transport, name, args, { data: { ...data, id: otherId } });
                assert.equal(wrong.isError, true, name);
                assert.equal(wrong.structuredContent, undefined);
                assert.deepEqual(wrong.content.map(item => item.type), ['text']);
                for (const marker of [otherId, 'PRIVATE', single.contentBase64, single.sha256]) {
                    assert.ok(!JSON.stringify(wrong).includes(marker), name);
                }
                const matching = await call(transport, name, args, { data: { ...data, id: operationId } });
                assert.equal(matching.structuredContent?.id, operationId, name);
            }
        });
    }
});
