import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const version = 'a'.repeat(64);
const cursor = 'eyJhIjoxfQ.' + 'x'.repeat(43);
const page = data => ({ data: [data], pagination: { next_cursor: cursor } });
const order = {
    id: '18', supplier_id: '13', supplier: 'Café', status: 'Commande', remaining_lines: 1, ordered_on: '2026-01-03',
    sent_on: '2026-01-04', expected_on: '2026-01-11', lead_days: 7, late: false, remindable: false, currency: 'EUR',
};
const orderDetails = {
    data: {
        ...order, version, actions: ['purchase_order_receive'], lines: [{
            id: '51', product_id: '8', material_id: null, label: 'Beans', barcode: '0012', unit_id: '53',
            unit: 'piece', pack_size: '1', ordered: '10', received: '0', received_in_stock: '0',
            received_outside_stock: '0', abandoned: '0', remaining: '10',
        }],
    },
};
const receipt = {
    id: '63', order_id: '18', supplier_id: '13', supplier: 'Café', origin: 'order',
    received_at: '2026-01-08', closed_order: false, status: 'active', version: '0',
};
const receiptDetails = {
    data: {
        ...receipt, lines: [{
            id: '72', order_line_id: '51', destination: 'article', stock_id: '8', label: 'Beans', stock_unit: 'piece',
            pack_name: 'bag', packs: '2', pack_size: '3', quantity: '6', order_quantity: '6',
        }], revisions: [], closure: null,
    },
};
const delivery = {
    id: '63', order_id: '18', version, status: 'PartiellementRecue', remainder: [],
    lines: [{ order_line_id: '51', product_id: '8', previous_stock: '3', added: '6', new_stock: '9', remaining: '4' }],
};
const supplier = {
    id: '13', version, name: 'Café', address1: '4 place de la mairie', address2: '', city: 'Paris', postal_code: '75001',
    country: 'FR', email: 'supplier@example.test', phone: '', vat_number: '', registration_number: '', lead_days: 7, archived: false,
};
const product = {
    id: '8', name: 'Beans', barcode: '0012', unit_id: '53', stock: '3', threshold: '12', via_department: true,
};
const suggestion = {
    ...product, mode: 'threshold', supplier_id: '13', lead_days: 7, month: '2025-12', sales: '7', expected: '1',
    later: '0', draft_order_ids: [], target: '12', suggested: '8', as_of: '2026-01-07',
};

test('Managed STDIO validates supplier, stock and order contracts including mixed deliveries', async t => {
    const key = 'kash_' + 'b'.repeat(64);
    const requests = [];
    let payload, status = 200, replayed = false;
    const app = express();
    app.use(express.json());
    app.use('/api/partner/v1', (req, res) => {
        requests.push({
            method: req.method, path: req.path, query: { ...req.query }, body: req.is('application/json') ? req.body : undefined,
            bearer: req.get('Authorization'), key: req.get('Idempotency-Key'),
        });
        res.set('Idempotency-Replayed', String(replayed)).status(status).json(payload);
    });
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => {
        server.close(resolve);
        server.closeAllConnections();
    }));
    const connect = async env => {
        const client = new Client({ name: 'purchases-test', version: '1' });
        t.after(() => client.close());
        await client.connect(new StdioClientTransport({
            command: process.execPath, args: ['build/cli.js', '--env=tests/nonexistent-purchase.env'],
            env: { API_BASE: 'http://127.0.0.1:' + server.address().port, SHOPID: '42', ...env },
            stderr: 'pipe',
        }));
        return client;
    };
    const legacy = await connect({ APIKEY: '0'.repeat(40) });
    const old = (await legacy.listTools()).tools.map(t => t.name);
    await legacy.close();
    const client = await connect({ KASH_PARTNER_API_KEY: key });
    const tools = Object.fromEntries((await client.listTools()).tools.map(t => [t.name, t]));
    const tested = new Set();
    const call = (name, args) => client.callTool({ name, arguments: args });
    async function check(name, method, path, args, data, { query = {}, body } = {}) {
        const write = method !== 'GET' && name !== 'purchase_order_receipt_preview';
        const idempotencyKey = write ? 'test-' + name : undefined;
        payload = data;
        const result = await call(name, write ? { ...args, idempotencyKey } : args);
        assert.equal(result.isError, undefined, name + ': ' + JSON.stringify(result.content));
        assert.deepEqual(result.structuredContent, write ? { ...data, replayed } : data);
        assert.deepEqual(requests.shift(), { method, path, query: { ...query, shop_id: '42' }, body, key: idempotencyKey, bearer: 'Bearer ' + key });
        assert.equal(old.includes(name), false);
        assert.equal(tools[name].inputSchema.additionalProperties, false);
        assert.equal(tools[name].annotations.readOnlyHint, !write);
        assert.equal(tools[name].annotations.idempotentHint, true);
        assert.equal(tools[name].annotations.openWorldHint, false);
        assert.equal(Boolean(tools[name].inputSchema.required?.includes('idempotencyKey')), write);
        if (args.confirmed) {
            assert.equal(tools[name].annotations.destructiveHint, true);
            assert.ok(tools[name].inputSchema.required.includes('confirmed'));
        }
        tested.add(name);
    }
    const confirmation = { confirmed: true, expectedVersion: version };
    const expected = { expected_version: version };
    const products = [{ productID: 8, quantity: 10, unitPrice: '1.500' }];
    const productLines = [{ product_id: '8', quantity: '10', unit_price: '1.500' }];
    await check('purchase_capabilities', 'GET', '/purchase-capabilities', {}, {
        data: { shop_id: '42', currency: 'EUR', costs: true, article_stock: true, direct_receipts: true,
            cost_write: true, material_tracking: true, expense_entry: true, destinations: ['article', 'material', 'none'],
            actions: ['supplier_list'], unavailable: { supplier_update: 'forbidden' }, limits: { lines: 500, page: 200 } },
    });
    await check('purchase_order_list', 'GET', '/purchase-orders',
        { orderID: 18, supplierID: '13', productID: '8', status: 'Commande', late: false, remindable: true, from: '2026-01-01', limit: 3, cursor },
        page(order), { query: { id: '18', supplier_id: '13', product_id: '8', status: 'Commande', late: '0', remindable: '1', from: '2026-01-01', limit: '3', cursor } });
    await check('purchase_order_get', 'GET', '/purchase-orders/18', { orderID: 18 }, orderDetails);
    await check('purchase_order_list', 'GET', '/purchase-orders', { materialID: 8 }, page(order), { query: { material_id: '8' } });
    const mixed = [...products, { materialID: 8, offerVersion: version, quantity: 3, unitPrice: '5.10' }];
    const mixedBody = [...productLines, { material_id: '8', offer_version: version, quantity: '3', unit_price: '5.10' }];
    await check('purchase_order_create_draft', 'POST', '/purchase-orders', { supplierID: 13, leadDays: 7, lines: mixed },
        orderDetails, { body: { supplier_id: '13', lead_days: 7, lines: mixedBody } });
    await check('purchase_order_replace_draft', 'PUT', '/purchase-orders/18/draft', {
        orderID: 18, ...confirmation, lines: [{ materialID: 8, suggestionVersion: version, quantity: 2, unitPrice: 3 }],
    }, orderDetails, { body: { ...expected, lines: [{ material_id: '8', suggestion_version: version, quantity: '2', unit_price: '3' }] } });
    await check('purchase_order_create_draft', 'POST', '/purchase-orders', { supplierID: 13, leadDays: 7, lines: products },
        orderDetails, { body: { supplier_id: '13', lead_days: 7, lines: productLines } });
    await check('purchase_order_replace_draft', 'PUT', '/purchase-orders/18/draft', { orderID: 18, ...confirmation, lines: products },
        orderDetails, { body: { ...expected, lines: productLines } });
    await check('purchase_order_pdf', 'GET', '/purchase-orders/18/pdf', { orderID: '18' },
        { data: { filename: 'order.pdf', content_type: 'application/pdf', base64: 'JVBERi0=' } });
    for (const action of ['mark-sent', 'cancel']) {
        await check('purchase_order_' + action.replace('-', '_'), 'POST', '/purchase-orders/18/' + action,
            { orderID: '18', ...confirmation }, orderDetails, { body: expected });
    }
    const receive = { orderID: 18, expectedVersion: version, lines: [{ orderLineID: 51, packs: 2, packSize: '3' }] };
    const received = { ...expected, lines: [{ order_line_id: '51', packs: '2', pack_size: '3' }] };
    await check('purchase_order_receipt_preview', 'POST', '/purchase-orders/18/receipt-preview',
        receive, { data: { ...delivery, id: null } }, { body: received });
    for (replayed of [false, true]) {
        await check('purchase_order_receive', 'POST', '/purchase-orders/18/receipts', receive, { data: delivery }, { body: received });
    }
    replayed = false;
    await check('purchase_order_receive', 'POST', '/purchase-orders/18/receipts', {
        ...receive, lines: [{ orderLineID: 53, destination: 'material', packs: '1.2', packName: 'Bag' }],
    }, { data: { ...delivery, lines: [{
        order_line_id: '53', destination: 'material', product_id: null, material_id: '8',
        previous_stock: null, added: '6.00', new_stock: null, remaining: '4.00',
    }] } }, { body: { ...expected, lines: [{ order_line_id: '53', destination: 'material', packs: '1.2', pack_name: 'Bag' }] } });
    const direct = { confirmed: true, supplier: 'Café', lines: [
        { destination: 'article', productID: 8, packs: 1 },
        { destination: 'material', materialID: 8, stockUnit: 'kg', packs: 2, packSize: '5', packName: 'Bag', purchaseCost: '14.50' },
        { destination: 'none', label: 'Delivery', packs: 1 },
    ] };
    await check('purchase_direct_receive', 'POST', '/stock-receipts', direct,
        { data: { ...receipt, order_id: null, supplier_id: null, origin: 'direct' } }, { body: { supplier: 'Café', lines: [
            { destination: 'article', product_id: '8', packs: '1' },
            { destination: 'material', material_id: '8', stock_unit: 'kg', packs: '2', pack_size: '5', pack_name: 'Bag', purchase_cost: '14.50' },
            { destination: 'none', label: 'Delivery', packs: '1' },
        ] } });
    const directResult = { data: { ...receipt, order_id: null, supplier_id: null, origin: 'direct' } };
    const articles = [
        { ...direct.lines[0], packs: '2', packSize: 6, unitBuyingPriceHT: '1.2500', updateProductBuyingPrice: true },
        { destination: 'article', productID: 9, packs: 1, unitBuyingPriceHT: '0' },
        { destination: 'article', productID: 10, packs: 1, updateProductBuyingPrice: false },
    ];
    await check('purchase_direct_receive', 'POST', '/stock-receipts', { ...direct, lines: articles }, directResult,
        { body: { supplier: 'Café', lines: [
            { destination: 'article', product_id: '8', packs: '2', pack_size: '6', unit_buying_price_ht: '1.2500', update_product_buying_price: true },
            { destination: 'article', product_id: '9', packs: '1', unit_buying_price_ht: '0' },
            { destination: 'article', product_id: '10', packs: '1', update_product_buying_price: false },
        ] } });
    const largeDelivery = Array.from({ length: 500 }, (_, i) => ({
        ...articles[0], productID: i + 1, packName: 'é'.repeat(40),
    }));
    const tooLarge = await call('purchase_direct_receive', { confirmed: true, lines: largeDelivery, idempotencyKey: 'oversized' });
    assert.equal(tooLarge.isError, true);
    assert.match(tooLarge.content[0].text, /65536 bytes/);
    assert.deepEqual(requests, []);
    await check('purchase_order_close_remainder', 'POST', '/purchase-orders/18/close-remainder',
        { orderID: 18, ...confirmation, reason: 'Out of stock' },
        { data: { ...delivery, status: 'ReliquatClos', lines: [], remainder: [{ order_line_id: '51', quantity: '4' }] } },
        { body: { ...expected, reason: 'Out of stock' } });
    await check('purchase_order_reopen_remainder', 'POST', '/purchase-orders/18/reopen-remainder',
        { orderID: 18, ...confirmation }, { data: { ...delivery, id: null, lines: [] } }, { body: expected });
    await check('stock_receipt_list', 'GET', '/stock-receipts',
        { supplier: 'Café', orderID: 18, origin: 'order', status: 'active', to: '2026-01-10', limit: 100 },
        page(receipt), { query: { supplier: 'Café', order_id: '18', origin: 'order', status: 'active', to: '2026-01-10', limit: '100' } });
    await check('stock_receipt_get', 'GET', '/stock-receipts/63', { receiptID: 63 }, receiptDetails);
    const valued = { ...receiptDetails.data.lines[0], order_line_id: null, unit_buying_price_ht: '1.25', purchase_cost: '7.50', cost_currency: 'EUR' };
    const corrected = { ...valued, quantity: '3', packs: '1', purchase_cost: '3.75' };
    await check('stock_receipt_get', 'GET', '/stock-receipts/63', { receiptID: 63 }, {
        data: { ...directResult.data, closure: null, lines: [corrected], revisions: [{
            id: '98', action: 'correct', recorded_at: '2026-01-09', reason: 'One pack', order_reopened: false,
            changes: [{ before: valued, after: corrected }],
        }] },
    });
    const revise = { receiptID: '63', confirmed: true, expectedVersion: '0', reason: 'Error' };
    const reviseBody = { expected_version: '0', reason: 'Error' };
    await check('stock_receipt_correct', 'POST', '/stock-receipts/63/corrections',
        { ...revise, lines: [{ lineID: 72, packs: '1' }] },
        { data: { ...receipt, status: 'corrected', version: '1' } }, { body: { ...reviseBody, lines: [{ line_id: '72', packs: '1' }] } });
    await check('stock_receipt_cancel', 'POST', '/stock-receipts/63/cancel', revise,
        { data: { ...receipt, status: 'cancelled', version: '1' } }, { body: reviseBody });
    await check('supplier_list', 'GET', '/suppliers', { search: 'Café', archived: 'all', cursor },
        page(supplier), { query: { search: 'Café', archived: 'all', cursor } });
    await check('supplier_get', 'GET', '/suppliers/13', { supplierID: '13' }, { data: supplier });
    await check('supplier_create', 'POST', '/suppliers',
        { name: 'Café', postalCode: '01000', vatNumber: 'VAT', leadDays: 0, allowDuplicate: false }, { data: supplier },
        { body: { name: 'Café', postal_code: '01000', vat_number: 'VAT', lead_days: 0, allow_duplicate: false } });
    await check('supplier_update', 'PATCH', '/suppliers/13',
        { supplierID: '13', expectedVersion: version, registrationNumber: '0012', phone: '' }, { data: supplier },
        { body: { ...expected, registration_number: '0012', phone: '' } });
    await check('supplier_archive', 'POST', '/suppliers/13/archive',
        { supplierID: '13', ...confirmation }, { data: { ...supplier, archived: true } }, { body: expected });
    assert.equal(tools.supplier_restore.annotations.destructiveHint, true,
        'Reactivation changes an existing supplier record');
    await check('supplier_restore', 'POST', '/suppliers/13/restore',
        { supplierID: '13', expectedVersion: version }, { data: supplier }, { body: expected });
    await check('supplier_product_list', 'GET', '/suppliers/13/products',
        { supplierID: 13, productID: 8, search: 'Bea' }, page(product), { query: { product_id: '8', search: 'Bea' } });
    await check('product_reorder_suggest', 'GET', '/product-reorder-suggestions',
        { supplierID: 13, productID: 8, leadDays: 7 }, page(suggestion),
        { query: { supplier_id: '13', product_id: '8', lead_days: '7' } });
    const selection = { supplierID: 13, productID: 8, orderID: 18 };
    const filters = { query: { supplier_id: '13', product_id: '8', order_id: '18' } };
    const stock = { product_id: '8', name: 'Beans', unit_id: '53', discrepancy: '0', currency: 'EUR' };
    await check('purchase_stock_lot_list', 'GET', '/purchase-stock-lots', selection,
        page({ ...stock, stock: '3', unallocated: '3', lots: [] }), filters);
    const totals = { currency: 'EUR', cost: null, selling_value: '6.00' };
    await check('purchase_stock_valuation', 'GET', '/purchase-stock-valuation', selection,
        { ...page({ ...stock, quantity: '3', ...totals }), totals }, filters);
    assert.equal(tested.size, 27);

    const draft = { supplierID: '13', leadDays: 7, lines: products, idempotencyKey: 'draft' };
    for (const [name, args] of [
        ['purchase_capabilities', { shop_id: 7 }],
        ['purchase_order_list', { from: '2026-02-31' }],
        ['purchase_order_list', { cursor: 'invalid' }],
        ['purchase_order_get', { orderID: '18/../7' }],
        ['purchase_order_get', { orderID: '9223372036854775808' }],
        ['purchase_order_create_draft', { ...draft, leadDays: 0 }],
        ['purchase_order_create_draft', { ...draft, lines: [...products, { ...products[0], productID: '8' }] }],
        ['purchase_order_create_draft', { ...draft, lines: [{ ...products[0], quantity: '0' }] }],
        ['purchase_order_create_draft', { ...draft, lines: [{ ...products[0], unitPrice: '0.000001' }] }],
        ['purchase_order_create_draft', { ...draft, lines: [{ ...products[0], materialID: 11 }] }],
        ['purchase_order_create_draft', { ...draft, lines: [{ ...mixed[1], suggestionVersion: version }] }],
        ['purchase_order_create_draft', { ...draft, lines: [{ ...mixed[1], offerVersion: undefined }] }],
        ['purchase_direct_receive', { ...direct, idempotencyKey: 'key', confirmed: false }],
        ['purchase_direct_receive', { ...direct, idempotencyKey: 'key', lines: [direct.lines[0], direct.lines[0]] }],
        ['purchase_direct_receive', { ...direct, idempotencyKey: 'key', lines: [{ ...direct.lines[1], stockUnit: '' }] }],
        ['purchase_direct_receive', { ...direct, idempotencyKey: 'key', lines: [{ ...direct.lines[2], productID: 2 }] }],
        ['purchase_direct_receive', { ...direct, idempotencyKey: 'key', items: [] }],
        ['purchase_order_create_draft', { ...draft, lines: Array(501).fill(products[0]) }],
        ['purchase_order_create_draft', { ...draft, updatePrices: true }],
        ['purchase_order_replace_draft', { orderID: 18, expectedVersion: version, idempotencyKey: 'key', lines: products }],
        ['purchase_order_cancel', { orderID: 18, ...confirmation, confirmed: false, idempotencyKey: 'key' }],
        ['purchase_order_receipt_preview', { ...receive, idempotencyKey: 'receipt' }],
        ['purchase_order_receive', receive],
        ['purchase_order_receive', { ...receive, idempotencyKey: 'receipt', lines: [{ ...receive.lines[0], unitBuyingPriceHT: '2' }] }],
        ['purchase_order_receipt_preview', { ...receive, lines: [{ ...receive.lines[0], updateProductBuyingPrice: true }] }],
        ...[
            { ...direct.lines[0], unitBuyingPriceHT: 1 },
            { ...direct.lines[0], unitBuyingPriceHT: '1.12345' },
            { ...direct.lines[0], updateProductBuyingPrice: true },
            { ...direct.lines[1], unitBuyingPriceHT: '2' },
            { ...direct.lines[2], unitBuyingPriceHT: '0' },
            { ...direct.lines[1], updateProductBuyingPrice: false },
        ].map(line => ['purchase_direct_receive', { ...direct, idempotencyKey: 'bad-pricing', lines: [line] }]),
        ['purchase_order_receive', { ...receive, idempotencyKey: 'receipt', lines: [{ productID: '8', packs: '3' }] }],
        ['purchase_order_receive', { ...receive, idempotencyKey: 'receipt', lines: [{ orderLineID: '51', packs: '0' }] }],
        ['purchase_order_receive', { ...receive, idempotencyKey: 'receipt', lines: [...receive.lines, { orderLineID: '51', packs: 1 }] }],
        ['stock_receipt_correct', { ...revise, idempotencyKey: 'correct', lines: [{ lineID: 72, packs: 0 }] }],
        ['supplier_update', { supplierID: 13, expectedVersion: version, idempotencyKey: 'update' }],
        ['supplier_create', { name: ' ', idempotencyKey: 'create' }],
        ['supplier_list', { archived: 'deleted' }],
        ['supplier_list', { limit: 201 }],
        ['product_reorder_suggest', { leadDays: 10 }],
    ]) {
        assert.equal((await call(name, args)).isError, true, name);
    }
    assert.deepEqual(requests, []);
    status = 409;
    payload = { error: { code: 'version_conflict', message: key } };
    const stale = await call('purchase_order_receive', { ...receive, idempotencyKey: 'delivery' });
    assert.equal(stale.isError, true);
    assert.match(stale.content[0].text, /version_conflict/);
    assert.ok(!JSON.stringify(stale).includes(key));
    assert.equal(requests.length, 1);
});
