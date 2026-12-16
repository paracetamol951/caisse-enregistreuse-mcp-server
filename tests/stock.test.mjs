import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('STDIO validates product lookups and sends direct receipts with a managed shop key', async t => {
    const key = 'kash_' + 'a'.repeat(64);
    const calls = [];
    let response;
    let status = 200;
    const app = express();
    app.use(express.json());
    app.use('/api/partner/v1', (req, res) => {
        calls.push({
            method: req.method, path: req.path, query: { ...req.query }, body: req.is('application/json') ? req.body : undefined,
            authorization: req.get('Authorization'), idempotencyKey: req.get('Idempotency-Key'),
        });
        res.status(status).json(response);
    });
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => {
        server.close(resolve);
        server.closeAllConnections();
    }));

    async function connect(env) {
        const client = new Client({ name: 'stock-test', version: '1' });
        t.after(() => client.close());
        await client.connect(new StdioClientTransport({
            command: process.execPath,
            args: ['build/cli.js', '--env=tests/nonexistent-stock.env'],
            env: { API_BASE: 'http://127.0.0.1:' + server.address().port, SHOPID: '42', ...env },
            stderr: 'pipe',
        }));
        return client;
    }

    const legacy = await connect({ APIKEY: '0'.repeat(40) });
    assert.ok((await legacy.listTools()).tools.every(tool => !['plu_get', 'stock_receive'].includes(tool.name)));
    await legacy.close();
    const client = await connect({ KASH_PARTNER_API_KEY: key });
    const tools = (await client.listTools()).tools.filter(tool => ['plu_get', 'stock_receive'].includes(tool.name));
    assert.equal(tools.length, 2);
    for (const tool of tools) {
        assert.equal(tool.annotations.readOnlyHint, tool.name === 'plu_get');
        assert.equal(tool.annotations.idempotentHint, true);
        assert.equal(tool.inputSchema.additionalProperties, false);
    }
    const lookup = args => client.callTool({ name: 'plu_get', arguments: args });
    const receive = args => client.callTool({ name: 'stock_receive', arguments: args });
    for (const args of [{}, { id: 1, barcode: '0123' }, { barcode: ' ' }, { barcode: 123 }, { barcode: 'a'.repeat(256) },
        { id: '00' }, { id: -1 }, { id: '9999999999999999999' }, { id: 42, shop_id: 7 }]) {
        assert.equal((await lookup(args)).isError, true);
    }
    const idempotencyKey = 'ord_2.delivery~1';
    const lines = [{ productID: 1, quantity: '0.00250' }, { productID: '2', quantity: 24 }];
    const body = { supplier: 'Fournisseur', items: lines };
    const input = { ...body, idempotencyKey };
    for (const args of [body, { ...input, idempotencyKey: 'key with spaces' }, { ...input, supplier: 'é'.repeat(161) },
        { ...input, order_id: 1 }, { ...input, items: [] }, { ...input, items: [...lines, { productID: '1', quantity: 2 }] },
        { ...input, items: [{ productID: 1, quantity: 1, price: '1' }] },
        { ...input, items: Array.from({ length: 501 }, (_, i) => ({ productID: i + 1, quantity: 2 })) }]) {
        assert.equal((await receive(args)).isError, true);
    }
    for (const quantity of [0, '0.00000', -1, 0.000001, '1.000001', '1e3', '1000000000', 999999999.1]) {
        assert.equal((await receive({ idempotencyKey, items: [{ productID: 1, quantity }] })).isError, true, String(quantity));
    }
    assert.deepEqual(calls, []);
    const product = { id: '1', title: 'Milk', price: '1.00', barcode: '00+123', stock: '-1.00', unitID: '1', internalID: '' };
    response = { data: { ...product, extraPrivateField: key } };
    for (const args of [{ id: 1 }, { barcode: product.barcode }]) {
        assert.deepEqual((await lookup(args)).structuredContent, { data: product });
        assert.deepEqual(calls.shift(), {
            method: 'GET', path: '/product-lookup', query: { shop_id: '42', ...(args.id ? { id: '1' } : args) },
            body: undefined, authorization: 'Bearer ' + key, idempotencyKey: undefined,
        });
    }

    const items = [
        { productID: '1', previousStock: '-1.00', added: '0.00250', newStock: '0.00250' },
        { productID: '2', previousStock: '4', added: '24', newStock: '28' },
    ];
    for (const replayed of [false, true]) {
        response = { data: { receiptID: '101', items }, replayed };
        assert.deepEqual((await receive(input)).structuredContent, response);
        assert.deepEqual(calls.shift(), {
            method: 'POST', path: '/stock-receipts', query: { shop_id: '42' }, body, authorization: 'Bearer ' + key, idempotencyKey,
        });
    }
    const fullDelivery = Array.from({ length: 500 }, (_, i) => ({ productID: i + 1, quantity: '0.00001' }));
    response = {
        data: { receiptID: '102', items: fullDelivery.map(line => ({
            productID: String(line.productID), previousStock: '0', added: line.quantity, newStock: line.quantity,
        })) },
        replayed: false,
    };
    const full = await receive({ idempotencyKey: 'full', items: fullDelivery });
    assert.equal(full.structuredContent.data.items.length, 500);
    assert.deepEqual(calls.shift().body.items, fullDelivery);
    for (const [httpStatus, code] of [[404, 'product_not_found'], [409, 'idempotency_conflict'], [403, 'stock_disabled'],
        [403, 'direct_receipt_disabled'], [422, 'invalid_receipt']]) {
        status = httpStatus;
        response = { error: { code, message: key } };
        const result = await receive(input);
        assert.equal(result.isError, true);
        assert.equal(result.structuredContent, undefined);
        assert.ok(result.content[0].text.includes(code));
        assert.ok(!JSON.stringify(result).includes(key));
        assert.equal(calls.shift().idempotencyKey, idempotencyKey);
    }
    status = 503;
    response = { error: { code: 'unavailable', message: key } };
    const unavailable = await receive(input);
    assert.equal(unavailable.isError, true);
    assert.match(unavailable.content[0].text, /same idempotencyKey/);
    assert.ok(!JSON.stringify(unavailable).includes(key));
});
