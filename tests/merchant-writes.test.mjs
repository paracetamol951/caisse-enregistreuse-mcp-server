import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import express from 'express';
import { merchantCases as writeCases } from './merchant-writes-fixtures.mjs';

test('Merchant JSON writes over managed STDIO enforce confirmation, exact payloads and private error handling', async t => {
    const key = 'kash_' + 'e'.repeat(64);
    const calls = [];
    let logs = '', status = 200, response;
    const app = express();
    app.use('/api/partner/v1', express.json(), (req, res) => {
        calls.push({ path: req.path, method: req.method, query: { ...req.query }, body: req.body,
            type: req.get('Content-Type'), authorization: req.get('Authorization'), key: req.get('Idempotency-Key') });
        res.status(status).json(response);
    });
    const http = app.listen(0, '127.0.0.1');
    await once(http, 'listening');
    t.after(() => new Promise(resolve => {
        http.close(resolve);
        http.closeAllConnections();
    }));
    async function connect(env) {
        const client = new Client({ name: 'merchant-writes-test', version: '1' });
        const transport = new StdioClientTransport({
            command: process.execPath, args: ['build/cli.js', '--env=tests/nonexistent-merchant.env'],
            env: { API_BASE: 'http://127.0.0.1:' + http.address().port, SHOPID: '42', ...env },
            stderr: 'pipe',
        });
        transport.stderr.on('data', chunk => { logs += chunk; });
        t.after(() => client.close());
        await client.connect(transport);
        return client;
    }
    const legacy = await connect({ APIKEY: '0'.repeat(40) });
    const legacyTools = (await legacy.listTools()).tools;
    assert.ok(legacyTools.some(t => t.name === 'order_create'));
    assert.ok(legacyTools.every(t => !writeCases.some(c => c.name === t.name)));
    assert.ok(legacyTools.some(t => t.name === 'data_list_delivery_men'));
    assert.equal((await legacy.callTool({ name: 'data_list_delivery_men', arguments: {} })).isError, true);
    assert.deepEqual(calls, []);
    await legacy.close();

    const client = await connect({ KASH_PARTNER_API_KEY: key, APIKEY: '0'.repeat(40) });
    const tools = (await client.listTools()).tools;
    const call = (name, args) => client.callTool({ name, arguments: args });
    response = { data: [{ id: 7, nom: 'Martin', prenom: 'Alex', statut: 1, email: 'private@example.test' }] };
    const alias = await call('data_list_delivery_men', {});
    assert.deepEqual(alias.structuredContent, { data: [{ id: '7', nom: 'Martin', prenom: 'Alex', statut: '1' }] });
    assert.deepEqual(calls.shift(), { path: '/couriers', method: 'GET', query: { shop_id: '42' },
        body: {}, type: undefined, authorization: 'Bearer ' + key, key: undefined });
    assert.equal((await call('data_list_delivery_men', { format: 'html' })).isError, true);
    assert.deepEqual(calls, []);
    const base = await connect({ APIKEY: key });
    assert.deepEqual((await base.callTool({ name: 'data_list_delivery_men', arguments: {} })).structuredContent, alias.structuredContent);
    assert.equal(calls.shift().authorization, 'Bearer ' + key);
    await base.close();
    for (const { name, args, body, payload, path, method, key: requestKey, query } of writeCases) {
        const tool = tools.find(t => t.name === name);
        assert.equal(tool.annotations.readOnlyHint, !requestKey, name);
        assert.equal(tool.annotations.idempotentHint, true, name);
        assert.equal(tool.inputSchema.additionalProperties, false, name);
        status = body?.external_id ? 201 : 200;
        response = structuredClone(payload);
        response.private = 'omitted';
        const row = Array.isArray(response.data) ? response.data[0] : response.data;
        if ('address' in row) Object.assign(row, { address: { line1: 'private' }, instructions: 'private' });
        if (name === 'courier_list') row.email = 'private@example.test';
        if (response.data.fields) response.data.fields.pieceID = 'omitted';
        if (response.data.lines) response.data.customer = { email: 'omitted' };
        const result = await call(name, args);
        assert.deepEqual(result.structuredContent, payload, name + ' ' + JSON.stringify(result.content));
        assert.deepEqual(JSON.parse(result.content[0].text), payload);
        const expected = { method, path, query: { shop_id: '42', ...query }, body: body ?? {}, type: body ? 'application/json' : undefined,
            authorization: 'Bearer ' + key, key: requestKey };
        assert.deepEqual(calls.shift(), expected);
        if (requestKey) {
            status = 200;
            response.replayed = true;
            const retry = await call(name, args);
            assert.deepEqual(retry.structuredContent, { ...payload, replayed: true });
            assert.deepEqual(calls.shift(), expected);
        }
    }

    const delivery = writeCases.find(item => item.name === 'delivery_transition');
    for (const [action, state, courier] of [['release', 'available', null], ['complete', 'completed', 7]]) {
        response = { data: { ...delivery.payload.data, action, status: state, courier_id: courier }, replayed: false };
        assert.deepEqual((await call(delivery.name, { ...delivery.args, action })).structuredContent, response);
        const request = calls.shift();
        assert.equal(request.path, '/deliveries/12/transitions/' + action);
        assert.deepEqual(request.body, delivery.body);
    }
    const handoff = writeCases.find(item => item.name === 'order_fulfillment_get');
    const address = { line1: '42 Rue Exemple', line2: '', postal_code: '75000', city: 'Paris', country: 'FR' };
    response = { data: { ...handoff.payload.data, address: { ...address, email: 'private@example.test' }, instructions: 'Deliver upstairs' } };
    const details = await call(handoff.name, { order_id: 12, include_address: true });
    assert.deepEqual(details.structuredContent.data.address, address);
    assert.equal(details.structuredContent.data.instructions, 'Deliver upstairs');
    assert.deepEqual(calls.shift().query, { shop_id: '42', include_address: 'true' });
    const shipment = writeCases.find(item => item.name === 'order_shipment_get');
    const destination = { ...address, name: 'Alex', instructions: 'Ring' };
    response = { data: { ...shipment.payload.data, address: { ...destination, mobile: 'private' } } };
    const parcel = await call(shipment.name, { order_id: 12, include_address: true });
    assert.deepEqual(parcel.structuredContent.data.address, destination);
    assert.deepEqual(calls.shift().query, { shop_id: '42', include_address: 'true' });
    const estimate = writeCases.find(item => item.name === 'delivery_quote');
    const coordinates = { latitude: 48.8566, longitude: 2.3522 };
    const { zone_id, ...price } = estimate.args;
    response = { data: { ...estimate.payload.data, eligible: false, zone_id: null, fee: null, total: null, reasons: ['outside_zone'] } };
    assert.deepEqual((await call(estimate.name, { ...price, address: coordinates })).structuredContent, response);
    assert.deepEqual(calls.shift().body, { ...price, address: coordinates });
    const transition = writeCases.find(item => item.name === 'order_transition');
    for (const [action, preparation_status] of [
        ['send_to_preparation', 'in_preparation'], ['recall', 'pending'], ['complete_preparation', 'sent'],
    ]) {
        const { cash_register_id, confirm_invoice, ...args } = transition.args;
        const { order_id, idempotency_key, action: original, ...body } = args;
        const requestKey = 'prepare-' + action;
        response = { data: { ...transition.payload.data, action, preparation_status, state: 'quote', invoice_number: null }, replayed: false };
        const result = await call(transition.name, { ...args, action, idempotency_key: requestKey });
        assert.deepEqual(result.structuredContent, response, action);
        const request = calls.shift();
        assert.equal(request.path, '/orders/' + order_id + '/transitions/' + action);
        assert.deepEqual(request.body, body);
        assert.equal(request.key, requestKey);
    }

    async function reject(index, ...badInputs) {
        const { name, args } = writeCases[index];
        for (const bad of badInputs) {
            const result = await call(name, { ...args, ...bad });
            assert.equal(result.isError, true, name + ' ' + JSON.stringify(bad));
            assert.deepEqual(calls, [], name);
        }
    }
    for (const [index, { key, args }] of writeCases.entries()) {
        await reject(index, { shop_id: 1 }, { idUser: 8 });
        if (key) await reject(index, { confirm: undefined }, { confirm: false }, { idempotency_key: 'short' },
            { idempotency_key: 'attempt\r\nheader' }, { idempotency_key: undefined });
        if (args.external_id) await reject(index, { external_id: undefined }, { external_id: 'ext 1' });
        if (args.expected_version) await reject(index, { expected_version: undefined }, { expected_version: 'stale' });
    }
    await reject(0, { fields: {} }, { fields: { ville: 'Nantes' } }, { fields: { telephone: 'n/a' } },
        { fields: { nom: '<client>' } }, { fields: { email: 'bad' } }, { fields: { telephone: null } },
        { fields: { emailMarketingaccord: '1' } }, { fields: { codeBarre: 123 } });
    await reject(1, { fields: { email: '' } }, { fields: {} }, { fields: { nom: ' '.repeat(2) } }, { customer_id: 0 });
    await reject(2, { lines: [] }, { lines: [{ item_id: 2, quantity: 0.0001 }] }, { lines: [{ item_id: 2, quantity: 1, price: 1 }] },
        { lines: Array(2).fill({ item_id: 2, quantity: 1 }) }, { expected_total: 12 }, { type: 'validated' }, { payment: 2 });
    await reject(3, { operations: [], customer_id: null }, { operations: undefined, customer_id: undefined },
        { operations: [{ op: 'set_quantity', line_id: 7, quantity: 2 }, { op: 'remove', line_id: 7 }] },
        { operations: [{ op: 'remove', line_id: 7, item_id: 1 }] });
    await reject(4, { confirm: true }, { external_id: 'x' }, { idempotency_key: 'key-1234' });
    for (const index of [4, 5]) {
        const line = { payment_method_id: 1, amount: '1.00' };
        await reject(index, { payments: [] }, { payments: [line, line] }, { cash_register_id: -9 }, { order_id: '../12' },
            { payments: [{ ...line, terminal: 'y' }] }, { payments: Array.from({ length: 11 }, (_, i) => ({ ...line, payment_method_id: i + 1 })) });
        for (const amount of ['0.00000', '1.000001', '02.1', '-1', 42, '1e3']) {
            await reject(index, { payments: [{ ...line, amount }] });
        }
    }
    const rejectOperation = (name, ...args) => reject(writeCases.findIndex(item => item.name === name), ...args);
    await rejectOperation('preparation_station_list', { limit: 1 });
    await rejectOperation('preparation_order_list', { station_id: 0 }, { station_id: 32 }, { step: 20002 },
        { status: 'paid' }, { from: '2031-02-29T08:00:00' }, { from: '2031-02-28T08:00:00Z' },
        { from: '2031-02-28T08:00:00', to: '2031-02-28T08:00:00' }, { limit: 201 });
    await rejectOperation('order_line_preparation_update', { station_id: 0 }, { line_id: -1 }, { confirm_stock: false },
        { confirm_stock: undefined }, { status: 'pending' }, { order_id: '12' });
    await rejectOperation('courier_list', { email: '1' });
    await rejectOperation('delivery_list', { include_address: true }, { zone_id: -1 }, { courier_id: 0 },
        { pickup_point_id: 0 }, { from: '2031-02-28T08:00:00' },
        { from: '2031-02-28T08:00:00+01:00', to: '2031-02-28T09:00:00+02:00' });
    await rejectOperation('order_fulfillment_get', { include_address: 'true' }, { order_id: 0 });
    await rejectOperation('order_fulfillment_update', { scheduled_at: '2031-02-28T08:00:01Z' },
        { delivery_method_id: 7 }, { expected_fee: '1.00001' }, { expected_total: 12 }, { pickup_point_id: 3 });
    await rejectOperation('delivery_transition', { action: 'settle' }, { courier_id: undefined }, { courier_id: 0 }, { paid: true });
    await rejectOperation('webshop_status_get', { include_private: true });
    await rejectOperation('webshop_opening_hours_get', { timezone: 'UTC' });
    await rejectOperation('fulfillment_availability', { confirm: true }, { idempotency_key: 'forbidden' },
        { days: 0 }, { days: 8 }, { from: '2031-02-29' }, { zone_id: -1 }, { delivery_method_id: 0 },
        { pickup_point_id: 3 }, { lines: [] }, { lines: [{ item_id: 2, quantity: 1, pack_id: 2 }] });
    await rejectOperation('delivery_quote', { confirm: true }, { idempotency_key: 'forbidden' },
        { zone_id: undefined }, { address: coordinates }, { zone_id: 2147483648 }, { amount: 12 },
        { amount: '-1' }, { amount: '0.00001' }, { scheduled_at: '2030-03-11T12:15:01Z' },
        { zone_id: undefined, address: { ...coordinates, city: 'Paris' } },
        { zone_id: undefined, address: { latitude: 0, longitude: 0 } },
        { zone_id: undefined, address: { ...coordinates, latitude: 91 } },
        { zone_id: undefined, address: { ...coordinates, longitude: -181 } });
    await rejectOperation('shipment_list', { include_address: true }, { status: 'paid' }, { progress: 'complete' },
        { from: '2031-02-29' }, { from: '2031-02-28', to: '2031-02-28' }, { limit: 201 });
    await rejectOperation('order_shipment_get', { include_address: 'true' }, { order_id: 0 });
    const packed = { line_id: 7, quantity: '1' };
    const box = { weight_kg: '0.500', lines: [packed] };
    await rejectOperation('order_shipment_update', { parcels: [] }, { include_address: true }, { sent: true },
        { parcels: Array(51).fill(box) }, { parcels: [{ ...box, lines: [] }] },
        { parcels: [{ ...box, lines: [packed, packed] }] }, { parcels: [{ ...box, address: coordinates }] },
        { parcels: Array(6).fill({ ...box, lines: Array.from({length: 100}, (_, i) => ({ ...packed, line_id: i + 1 })) }) });
    for (const weight_kg of ['0.0001', '1000.001', '001.0', '1e2', -1]) {
        await rejectOperation('order_shipment_update', { parcels: [{ ...box, weight_kg }] });
    }
    for (const quantity of ['0', '0.000001', '00.1', '1000000000', 2]) {
        await rejectOperation('order_shipment_update', { parcels: [{ ...box, lines: [{ ...packed, quantity }] }] });
    }
    for (const name of ['order_transition', 'order_line_remove', 'order_draft_discard']) {
        await rejectOperation(name, { confirm_stock: false }, { confirm_stock: undefined }, { expected_total: 12 },
            { expected_total: '-12.00' }, { order_id: 0 });
    }
    await rejectOperation('order_transition', { action: 'confirm' }, { confirm_invoice: undefined }, { cash_register_id: 0 },
        { action: 'recall' }, { action: 'complete_preparation', confirm_invoice: undefined },
        { action: 'send_to_preparation', cash_register_id: undefined });
    await rejectOperation('order_line_remove', { line_id: -1 }, { line_id: 1.2 }, { line_id: '../12' });
    await rejectOperation('order_draft_discard', { confirm_invoice: true }, { payment_id: 1 });
    await rejectOperation('payment_get', { payment_id: 0 }, { payment_id: '../../foo' }, { full_reference: true });
    await rejectOperation('order_advance_record', { amount: '0' }, { amount: 1 }, { amount: '0.000001' },
        { payment_method_id: 0 }, { cash_register_id: 0 }, { charge: true });
    await rejectOperation('order_return_list', { order_id: 0 }, { order_id: '12' });
    await rejectOperation('order_return_preview', { confirm: true }, { expected_version: 'a'.repeat(64) }, { idempotency_key: 'forbidden' });
    for (const name of ['order_return_preview', 'order_return_create']) {
        const line = { line_id: 7, quantity: 0.75, restock: true };
        await rejectOperation(name, { lines: [] }, { lines: [line, line] }, { lines: [{ ...line, quantity: 0 }] },
            { lines: [{ ...line, quantity: 0.0001 }] }, { lines: [{ ...line, price: '1' }] },
            { lines: [{ ...line, restock: undefined }] }, { payment_method_id: -1 }, { external_refund: true });
    }
    for (const [name, mismatch] of [
        ['fulfillment_availability', { reserved: true }], ['fulfillment_availability', { delivery_method_id: 4 }],
        ['delivery_quote', { zone_id: 99 }], ['delivery_quote', { fee: null }], ['delivery_quote', { eligible: false }],
        ['order_shipment_get', { order_id: '13' }], ['order_shipment_update', { parcel_count: 2 }],
        ['order_shipment_update', { parcels: [{ number: 1, status: 'pack', weight_kg: '0.500', lines: null }] }],
        ['order_shipment_update', { parcels: [{ ...box, number: 1, status: 'pack', weight_kg: '5.000' }] }],
        ['order_line_preparation_update', { line_id: 8 }], ['order_line_preparation_update', { station_id: 3 }],
        ['order_line_preparation_update', { remaining_lines: 1 }], ['order_fulfillment_get', { order_id: '13' }],
        ['order_fulfillment_update', { delivery_method_id: 0 }], ['order_fulfillment_update', { fee: '4.00' }],
        ['order_fulfillment_update', { total: '17.00' }], ['order_fulfillment_update', { scheduled_at: null }],
        ['delivery_transition', { courier_id: 8 }], ['delivery_transition', { status: 'completed' }],
        ['order_transition', { invoice_number: null }], ['order_transition', { action: 'recall' }],
        ['order_line_remove', { line_id: '8' }], ['order_draft_discard', { state: 'open' }],
        ['order_line_remove', { snapshot_version: null }], ['order_draft_discard', { preparation_status: 'pending' }],
        ['payment_get', { id: 22 }], ['payment_get', { reference: 'sensitive-reference' }],
        ['payment_get', { amount: '2.00' }], ['payment_get', { status: 'recorded' }],
        ['order_return_list', { uncertain: true }], ['order_return_list', { reason: 'sensitive-reference' }],
        ['order_advance_record', { validated: true }], ['order_advance_record', { balance: '0.00' }],
        ['order_advance_record', { amount: '5.00' }], ['order_return_list', { order_id: '13' }],
        ['order_return_preview', { external_refund_initiated: true }],
        ['order_return_create', { version: 'b'.repeat(64) }], ['order_return_create', { id: '12' }],
        ['order_return_create', { external_id: 'wrong-reference' }], ['order_return_create', { payment_method_id: '2' }],
    ]) {
        const { args, payload } = writeCases.find(item => item.name === name);
        response = { ...payload, data: { ...payload.data, ...mismatch } };
        const failed = await call(name, args);
        assert.equal(failed.isError, true, name);
        assert.doesNotMatch(JSON.stringify(failed), /sensitive-reference/);
        assert.equal(calls.shift().path, writeCases.find(item => item.name === name).path);
    }
    const preview = writeCases.find(item => item.name === 'order_return_preview');
    response = structuredClone(preview.payload);
    response.data.lines[0].restock = false;
    assert.equal((await call(preview.name, preview.args)).isError, true);
    assert.equal(calls.shift().path, preview.path);
    status = 409;
    for (const [code, operation] of [
        ['step_blocked', 'order_line_preparation_update'], ['automatic_validation', 'order_line_preparation_update'],
        ['version_conflict', 'order_fulfillment_update'], ['invalid_scheduled_at', 'order_fulfillment_update'],
        ['invalid_transition', 'delivery_transition'], ['delivery_conflict', 'delivery_transition'],
        ['shipment_not_found', 'order_shipment_get'], ['shipment_locked', 'order_shipment_update'],
        ['invalid_parcel', 'order_shipment_update'], ['invalid_shipment_quantity', 'order_shipment_update'],
        ['zone_not_found', 'delivery_quote'], ['unsupported_pricing', 'fulfillment_availability'],
        ...['duplicate_customer', 'idempotency_conflict', 'external_id_conflict', 'version_conflict'].map(code => [code, writeCases[1].name]),
        ['invalid_transition', 'order_transition'], ['quote_required', 'order_advance_record'], ['return_requires_review', 'order_return_preview'],
        ['return_exceeded', 'order_return_create'], ['draft_has_payment', 'order_draft_discard'], ['last_line', 'order_line_remove'],
    ]) {
        const { name, args } = writeCases.find(item => item.name === operation);
        response = { error: { code, message: 'private upstream record' } };
        const failure = await call(name, args);
        assert.equal(failure.isError, true);
        assert.ok(failure.content[0].text.includes('[' + code + ']'));
        assert.ok(!JSON.stringify(failure).includes('private upstream record'));
    }
    const update = writeCases.find(item => item.name === 'order_fulfillment_update');
    response = { error: { code: 'price_changed', fee: '3.50', total: '17.40', currency: 'EUR', message: 'private upstream record' } };
    const revised = await call(update.name, update.args);
    assert.match(revised.content[0].text, /3\.50 EUR.*17\.40 EUR/);
    assert.ok(!JSON.stringify(revised).includes('private upstream record'));
    response.error.fee = 'private upstream record';
    assert.ok(!JSON.stringify(await call(update.name, update.args)).includes('private upstream record'));
    response = { error: { code: 'price_changed', total: '17.40', currency: 'EUR', message: 'private upstream record' } };
    const changed = await call(writeCases[2].name, writeCases[2].args);
    assert.match(changed.content[0].text, /17\.40 EUR/);
    assert.ok(!JSON.stringify(changed).includes('private upstream record'));
    status = 200;
    for (const mismatch of [{ order_id: '13' }, { cash_register_id: '9' }, { version: 'b'.repeat(64) },
        { external_id: 'settled-124' }, { payments: [{ payment_method_id: '1', amount: '3.50', payment_id: '10' }] }]) {
        response = { ...writeCases[5].payload, data: { ...writeCases[5].payload.data, ...mismatch } };
        assert.equal((await call(writeCases[5].name, writeCases[5].args)).isError, true);
    }
    response = writeCases[4].payload;
    const invalid = await call(writeCases[5].name, writeCases[5].args);
    assert.equal(invalid.isError, true);
    assert.match(invalid.content[0].text, /same key and arguments/);
    await client.close();
    for (const secret of [key, 'alex@example.test', 'private upstream record', 'private@example.test', '42 Rue Exemple']) assert.ok(!logs.includes(secret));
});
