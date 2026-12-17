import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

async function setup(t) {
    const key = 'kash_' + 'a'.repeat(64);
    const calls = [];
    let response;
    let status = 200;
    const app = express();
    app.use(express.json());
    app.post('/workers/getPlus.php', express.urlencoded({ extended: false }), (req, res) => {
        assert.equal(req.query.key, undefined);
        calls.push({ ...req.query, key: req.body.key });
        if (req.query.format === 'json') return res.json(response);
        res.send('export');
    });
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

    const names = ['plu_get', 'stock_receive', 'product_list', 'inventory_balances'];
    const legacy = await connect({ APIKEY: '0'.repeat(40) });
    assert.ok((await legacy.listTools()).tools.every(tool => !names.includes(tool.name)));
    const client = await connect({ KASH_PARTNER_API_KEY: key });
    const tools = (await client.listTools()).tools.filter(tool => names.includes(tool.name));
    assert.equal(tools.length, names.length);
    for (const tool of tools) {
        assert.equal(tool.annotations.readOnlyHint, tool.name !== 'stock_receive');
        assert.equal(tool.annotations.idempotentHint, true);
        assert.equal(tool.inputSchema.additionalProperties, false);
    }
    return { legacy, client, calls, key, reply(data, code = 200) { response = data; status = code; } };
}

test('STDIO validates product lookups and sends direct receipts with a managed shop key', async t => {
    const { client, calls, key, reply } = await setup(t);
    const lookup = args => client.callTool({ name: 'plu_get', arguments: args });
    const receive = args => client.callTool({ name: 'stock_receive', arguments: args });
    for (const args of [{}, { id: 1, barcode: '0123' }, { barcode: ' ' }, { barcode: 123 }, { barcode: 'a'.repeat(256) },
        { id: '00' }, { id: -1 }, { id: '9999999999999999999' }, { id: 42, shop_id: 7 },
        { internalReference: ' ' }, { internalReference: 'A\x1f42' }, { internalReference: 42 }, { internalReference: 'abc', barcode: 'abc' },
        { internalReference: 'abc', id: 1 }]) {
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
    for (const unitBuyingPriceHT of [null, 0, 3.25, '', '-1', '03', '1e3', '1,5', ' 1', '0.00001', '1000000000']) {
        assert.equal((await receive({ idempotencyKey, items: [{ ...lines[0], unitBuyingPriceHT }] })).isError, true);
    }
    for (const updateProductBuyingPrice of [true, 'false', 0]) {
        assert.equal((await receive({ idempotencyKey, items: [{ ...lines[0], updateProductBuyingPrice }] })).isError, true);
    }
    assert.deepEqual(calls, []);
    const product = { id: '1', title: 'Milk', price: '1.00', barcode: '00+123', stock: '-1.00', unitID: '1', internalID: '00#A+1' };
    reply({ data: { ...product, extraPrivateField: key } });
    for (const [args, query] of [[{ id: 1 }, { id: '1' }], [{ barcode: product.barcode }, { barcode: product.barcode }],
        [{ internalReference: product.internalID }, { internal_reference: product.internalID }]]) {
        assert.deepEqual((await lookup(args)).structuredContent, { data: product });
        assert.deepEqual(calls.shift(), {
            method: 'GET', path: '/product-lookup', query: { shop_id: '42', ...query },
            body: undefined, authorization: 'Bearer ' + key, idempotencyKey: undefined,
        });
    }

    for (const [code, args] of [['ambiguous_barcode', { barcode: product.barcode }],
        ['ambiguous_internal_reference', { internalReference: product.internalID }]]) {
        for (const product_ids of [['1', '92'], ['1', key]]) {
            reply({ error: { code, product_ids, truncated: true, message: key } }, 409);
            const result = await lookup(args);
            assert.equal(result.isError, true);
            assert.ok(result.content[0].text.includes(code));
            assert.equal(result.content[0].text.includes('{"product_ids":["1","92"],"truncated":true}'), product_ids[1] === '92');
            assert.ok(!JSON.stringify(result).includes(key));
            assert.equal(calls.shift().path, '/product-lookup');
        }
    }

    const items = [
        { productID: '1', previousStock: '-1.00', added: '0.00250', newStock: '0.00250' },
        { productID: '2', previousStock: '4', added: '24', newStock: '28' },
    ];
    for (const replayed of [false, true]) {
        const response = { data: { receiptID: '101', items }, replayed };
        reply(response);
        assert.deepEqual((await receive(input)).structuredContent, response);
        assert.deepEqual(calls.shift(), {
            method: 'POST', path: '/stock-receipts', query: { shop_id: '42' }, body, authorization: 'Bearer ' + key, idempotencyKey,
        });
    }
    const priced = [
        { ...lines[0], unitBuyingPriceHT: '0' },
        { ...lines[1], unitBuyingPriceHT: '999999999.9999', updateProductBuyingPrice: true },
    ];
    for (const replayed of [false, true]) {
        const response = { data: { receiptID: '103', items }, replayed };
        reply({ ...response, data: { ...response.data, items: items.map(item => ({ ...item, unitBuyingPriceHT: '9' })) } });
        const result = await receive({ idempotencyKey: 'valued-1', items: priced });
        assert.deepEqual(result.structuredContent, response);
        assert.deepEqual(calls.shift(), {
            method: 'POST', path: '/stock-receipts', query: { shop_id: '42' }, body: { items: priced },
            authorization: 'Bearer ' + key, idempotencyKey: 'valued-1',
        });
    }
    const fullDelivery = Array.from({ length: 500 }, (_, i) => ({
        productID: i + 1, quantity: '0.00001', unitBuyingPriceHT: '0.7500', updateProductBuyingPrice: true,
    }));
    reply({
        data: { receiptID: '102', items: fullDelivery.map(line => ({
            productID: String(line.productID), previousStock: '0', added: line.quantity, newStock: line.quantity,
        })) },
        replayed: false,
    });
    const full = await receive({ idempotencyKey: 'full', items: fullDelivery });
    assert.equal(full.structuredContent.data.items.length, 500);
    assert.deepEqual(calls.shift().body.items, fullDelivery);
    for (const [httpStatus, code] of [[404, 'product_not_found'], [409, 'idempotency_conflict'], [403, 'stock_disabled'],
        [403, 'direct_receipt_disabled'], [422, 'invalid_receipt']]) {
        reply({ error: { code, message: key } }, httpStatus);
        const result = await receive(input);
        assert.equal(result.isError, true);
        assert.equal(result.structuredContent, undefined);
        assert.ok(result.content[0].text.includes(code));
        assert.ok(!JSON.stringify(result).includes(key));
        assert.equal(calls.shift().idempotencyKey, idempotencyKey);
    }
    reply({ error: { code: 'unavailable', message: key } }, 503);
    const unavailable = await receive(input);
    assert.equal(unavailable.isError, true);
    assert.match(unavailable.content[0].text, /same idempotencyKey/);
    assert.ok(!JSON.stringify(unavailable).includes(key));
});

test('STDIO validates catalogue projections, stock filters and current balances', async t => {
    const { legacy, client, calls, key, reply } = await setup(t);
    const exportRow = { id: '21', nomlong: 'Café', idrayon: '0', alerteqte: '0', deptID: '0', deptName: null,
        stockAlert: null, stockThreshold: '5.00', stockThresholdSource: 'default' };
    reply([exportRow]);
    for (const format of ['json', 'csv', 'html']) {
        const result = await legacy.callTool({ name: 'data_list_products', arguments: format === 'json' ? {} : { format } });
        assert.deepEqual(calls.shift(), { idboutique: '42', key: '0'.repeat(40), format,
            ...(format === 'json' ? { includeStockDetails: '1' } : {}) });
        assert.deepEqual(result.structuredContent.data, format === 'json' ? [exportRow] : 'export');
    }
    const call = (name, args) => client.callTool({ name, arguments: args });
    for (const [name, cases] of Object.entries({
        product_list: [{ fields: [] }, { fields: ['name', 'name'] }, { fields: ['*'] }, { productID: 0 }, { productID: '01' }, { atOrBelowThreshold: 'true' },
            { q: 'a'.repeat(121) }, { q: 'a\nb' }, { internalReference: 'a'.repeat(256) }, { barcode: 123 }, { barcode: 'AB\x00' },
            { expiryFrom: '2026-02-29' }, { expiryFrom: '2026-03-03', expiryTo: '2026-03-03' }, { limit: 201 }],
        inventory_balances: [{ includeExpected: 'true' }, { atOrBelowThreshold: 1 }, { supplierID: 0 }, { departmentID: -1 }, { shop_id: 7 }, { stockStatus: 'all' }],
    })) {
        for (const args of cases) assert.equal((await call(name, args)).isError, true, name + ' ' + JSON.stringify(args));
    }
    assert.deepEqual(calls, []);
    const cursor = 'next.' + 'x'.repeat(43);
    const page = (...data) => ({ data, pagination: { next_cursor: cursor } });
    async function check(name, args, path, query, payload, expected = payload) {
        reply(payload);
        const result = await call(name, args);
        assert.deepEqual(result.structuredContent, expected, JSON.stringify(result.content));
        assert.deepEqual(JSON.parse(result.content[0].text), expected);
        assert.deepEqual(calls.shift(), {
            method: 'GET', path, query: { shop_id: '42', ...query },
            body: undefined, authorization: 'Bearer ' + key, idempotencyKey: undefined,
        });
    }

    const basic = {
        id: 21, department_id: 0, vat_id: 3, unit_id: 53, name: 'Café', short_name: 'CF', barcode: '00+124',
        price: '2.40', stock_quantity: '4.00000', currency: 'EUR', unavailable: false, shop_hidden: true,
    };
    const extra = {
        internal_reference: '00+7', supplier_id: 13, stock_status: 'low', stock_threshold: '5.00',
        department_name: null, stock_threshold_source: 'default', stock_threshold_override: null,
        expiry_date: '2026-02-03', buying_price: '1.50',
    };
    const product = { ...basic, ...extra, private: key };
    await check('product_list', {}, '/products', { fields: Object.keys(basic).join(',') }, page(product), page(basic));
    const search = { productID: '21', supplierID: 13, departmentID: 0, stockStatus: 'low', atOrBelowThreshold: true, limit: 200, cursor };
    const query = { department_id: '0', supplier_id: '13', stock_status: 'low', at_or_below_threshold: 'true', limit: '200', cursor };
    await check('product_list', {
        ...search, internalReference: '00+7', q: 'Caf', barcode: '00+124', fields: Object.keys(extra),
        expiryFrom: '2026-02-01', expiryTo: '2026-03-01',
    }, '/products', {
        ...query, id: '21', internal_reference: '00+7', q: 'Caf', barcode: '00+124', fields: Object.keys(extra).join(','),
        expiry_from: '2026-02-01', expiry_to: '2026-03-01',
    }, page(product), page({ id: 21, ...extra }));
    await check('product_list', { fields: ['id'] }, '/products', { fields: 'id' }, page(product), page({ id: 21 }));
    await check('product_list', { fields: ['buying_price'] }, '/products', { fields: 'buying_price' },
        page(product, { id: 22 }), page({ id: 21, buying_price: '1.50' }, { id: 22 }));
    reply(page({ id: 21, buying_price: 'invalid' }));
    assert.equal((await call('product_list', { fields: ['buying_price'] })).isError, true);
    assert.equal(calls.shift().path, '/products');

    const balance = {
        product_id: 21, department_id: 0, supplier_id: 13, unit_id: 53, name: 'Café', tracked: true, quantity: '4.00000',
        stock_threshold: '5', stock_status: 'low', alert: true, observed_at: '2026-02-01T04:20:00Z', version: 'a'.repeat(64),
    };
    const expected = { ...balance, expected_quantity: '2', stock_version: null };
    const atLimit = { ...balance, department_id: 7, department_name: 'Boissons', stock_threshold_source: 'product',
        stock_threshold_override: '5', stock_status: 'ok', quantity: '5', alert: false };
    await check('inventory_balances', { atOrBelowThreshold: true }, '/inventory/balances',
        { at_or_below_threshold: 'true' }, page({ ...atLimit, private: key }), page(atLimit));
    await check('product_list', { atOrBelowThreshold: false, fields: ['department_name'] }, '/products',
        { at_or_below_threshold: 'false', fields: 'department_name' }, page(product), page({ id: 21, department_name: null }));
    await check('inventory_balances', { ...search, includeExpected: true }, '/inventory/balances',
        { ...query, product_id: '21', include_expected: 'true' }, page(expected));
    await check('inventory_balances', { includeExpected: false }, '/inventory/balances',
        { include_expected: 'false' }, page(expected), page({ ...balance, stock_version: null }));
});
