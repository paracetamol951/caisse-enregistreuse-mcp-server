import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import express from 'express';

const version = 'a'.repeat(64);
const currency = 'EUR';
const period = { from: '2026-03-01', to: '2026-04-01' };
const cursor = 'aBc-d_' + '.' + 'b'.repeat(43);
const contact = {
    id: 8, datecreation: '', nom: 'Durand', prenom: 'Sam', email: 'sam+store@example.test', telephone: '+33 612345678',
    adresseligne1: '', adresseligne2: '', commentaireadresse: '', codepostal: '', ville: '', pays: '', numtva: '',
    rcs: '00123456789012', blacklist: '', lat: '', lng: '', codeBarre: '0001234',
    smsaccord: '0', smsmarketingaccord: '0', emailaccord: '0', emailMarketingaccord: '0', idgroupeclient: '3', Position: '',
};
const customer = {
    id: 8, version, fields: { email: contact.email, telephone: null }, billing_address: { ville: 'Paris' },
    delivery_address: { ville: 'Paris' }, delivery_same_as_billing: true, masked_fields: ['telephone2', 'pieceID'],
};
const shop = {
    shop_id: '42', siret: null, name: 'Test', profile: 'managed_key', currency, timezone: '+01:00',
    business_day: '2026-03-15', opening_time: '05:00:00', options: { stock: true }, limits: { page: 200 },
    scopes: ['customers.read'], actions: ['customer_list'], unavailable: { order_list: 'missing_scope' }, purchases: null,
};
const order = {
    id: 12, invoice_number: 87, cashbox_id: -9, status: 'validated', completed: true, delivery_method_id: 0,
    created_at: null, validated_at: '2026-03-11T12:36:00+01:00', value_at: null,
    business_day: '2026-03-11', timezone: '+01:00', total: '12.00', paid: '5.00', currency,
};
const detail = {
    id: '12', archived: true, state: 'validated', preparation_status: 'ready', scheduled_at: null,
    timezone: order.timezone, version, allowed_transitions: [], history: [],
};
const expanded = {
    ...detail, order: { ...order, id: '12', seller_id: 0 }, snapshot_version: 'c'.repeat(64),
    customer: { id: 8, first_name: 'Sam', last_name: 'Durand', email: contact.email, phone: contact.telephone },
    lines: [{ id: 7, product_id: 2, department_id: 1, label: 'Article', quantity: '1.00',
        unit_price: '12.00', stored_total: '12.00', total: '12.00' }],
    discounts: { total: '0.00', lines: [{ line_id: 7, rate: '0.00', amount: '0.00' }] },
    taxes: { total: '2.00', lines: [{ line_id: 7, rate: '20.00', secondary_rate: '0.00' }] },
    documents: [{ id: '12', type: 'invoice', reference: 'FAC87', issued_at: order.validated_at,
        documents_path: '/api/partner/v1/invoices/12/documents?shop_id=42' }],
    balance: { total: order.total, paid: order.paid, remaining: '7.00', settlement: 'partial' },
};
const payment = {
    id: 21, order_id: 12, invoice_number: 87, customer_id: 8, cashbox_id: -9, payment_method_id: 5, payment_type_id: 1,
    paid_at: order.validated_at, kind: 'payment', amount: '5.00', tendered_amount: '6.00', change_amount: '1.00',
    tip_amount: '0.00', parent_payment_id: null, reference: '****1234', original_payment_id: null, reversed_by_payment_id: null, currency,
};
const receivable = {
    order_id: 12, invoice_number: 87, customer_id: 8, issue_date: order.business_day, due_date: '2026-03-24',
    due_basis: 'current_shop_terms', overdue: false, days_overdue: 0, total: '12.00', paid: '5.00',
    allocated_payments: '5.00', applied_store_credit: '0.00', remaining_due: '7.00', currency,
};
const entry = {
    date: order.business_day, kind: 'payment', order_id: 12, invoice_number: 87, payment_id: 21, payment_method_id: 5,
    amount: '5.00', balance_effect: '-5.00', currency,
};
const summary = {
    customer_id: 8, ...period, currency, opening_balance: '0.00', invoices: '12.00', credit_notes: '0.00',
    payments: '5.00', advances: '0.00', applied_store_credit: '0.00', deposit_offsets: '0.00', closing_balance: '7.00',
    store_credit_now: null, undated_count: 0, unreconciled_order_count: 0, complete: true,
};
const page = (...data) => ({ data, pagination: { next_cursor: cursor } });
const include = ['lines', 'taxes', 'discounts', 'customer', 'balance', 'documents'];
const customerSearch = {
    q: 'Durand', email: contact.email, phone: contact.telephone, siret: '001 234 567 89012',
    barcode: contact.codeBarre, groupID: 3, limit: 1, cursor,
};

test('Managed STDIO exposes eight strict merchant reads, preserves results and sends only the selected filters', async t => {
    const key = 'kash_' + 'e'.repeat(64);
    let response, logs = '', status = 200;
    const calls = [];
    const app = express();
    app.use('/api/partner/v1', (req, res) => {
        calls.push({ path: req.path, method: req.method, query: { ...req.query }, authorization: req.get('Authorization') });
        res.status(status).json(response);
    });
    const http = app.listen(0, '127.0.0.1');
    await once(http, 'listening');
    t.after(() => new Promise(resolve => {
        http.close(resolve);
        http.closeAllConnections();
    }));
    async function connect(env) {
        const client = new Client({ name: 'merchant-reads-test', version: '1' });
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
    const cases = [
        ['shop_get_capabilities', {}, '/capabilities', {}, { data: shop }],
        ['customer_list', customerSearch, '/customers',
            { q: 'Durand', email: contact.email, phone: contact.telephone, siret: customerSearch.siret,
                barcode: '0001234', group_id: '3', limit: '1', cursor }, page(contact)],
        ['customer_get', { customerID: '8' }, '/customers/8', {}, { data: customer }],
        ['order_list', { ...period, orderID: 12, invoiceNumber: 87, customerID: '8', productID: 2, sellerID: 0,
            cashboxID: -9, deliveryMethodID: 0, paymentMethodID: 5, settlement: 'partial', status: 'validated', dateBasis: 'planned' },
            '/orders', { ...period, id: '12', invoice_number: '87', customer_id: '8', product_id: '2', seller_id: '0',
                cashbox_id: '-9', delivery_method_id: '0', payment_method_id: '5', settlement: 'partial',
                status: 'validated', date_basis: 'planned' }, page(order)],
        ['order_get', { orderID: 12, include }, '/orders/12', { include: include.join(',') }, { data: expanded }],
        ['order_get', { orderID: '18446744073709551615' }, '/orders/18446744073709551615', {},
            { data: { ...detail, id: '18446744073709551615' } }],
        ['payment_list', { ...period, orderID: 12, customerID: 8, cashboxID: -9, paymentMethodID: 5, limit: 200 },
            '/payments', { ...period, order_id: '12', customer_id: '8', cashbox_id: '-9', payment_method_id: '5', limit: '200' }, page(payment)],
        ['receivable_list', { customerID: 8, dueFrom: period.from, dueTo: period.to, overdue: false },
            '/receivables', { customer_id: '8', due_from: period.from, due_to: period.to, overdue: 'false' }, page(receivable)],
        ['customer_statement', { ...period, customerID: 8, cursor }, '/customers/8/statement',
            { ...period, cursor }, { ...page(entry), summary }],
    ];
    const legacy = await connect({ APIKEY: '0'.repeat(40) });
    const legacyTools = (await legacy.listTools()).tools;
    assert.ok(legacyTools.every(tool => !tool.name.startsWith('agenda_')));
    assert.ok(legacyTools.every(tool => !cases.some(([name]) => name === tool.name)));
    await legacy.close();

    const client = await connect({ KASH_PARTNER_API_KEY: key });
    const tools = (await client.listTools()).tools;
    assert.equal(tools.length, legacyTools.length + 155);
    assert.equal(tools.filter(tool => tool.name.startsWith('agenda_')).length, 8);
    const call = (name, args) => client.callTool({ name, arguments: args });
    for (const [name, args, path, query, payload] of cases) {
        const tool = tools.find(item => item.name === name);
        assert.equal(tool.annotations.readOnlyHint, true, name);
        assert.equal(tool.annotations.destructiveHint, false, name);
        assert.equal(tool.inputSchema.additionalProperties, false, name);
        response = name === 'customer_list' ? page({ ...contact, pieceID: 'private-id' }) : payload;
        if (name === 'customer_get') {
            response = { data: { ...customer, fields: { ...customer.fields, pieceID: 'private-id', privateNote: 'secret' } } };
        }
        const result = await call(name, args);
        assert.deepEqual(result.structuredContent, payload, name + ' ' + JSON.stringify(result.content));
        assert.deepEqual(JSON.parse(result.content[0].text), payload);
        assert.deepEqual(calls.shift(), {
            method: 'GET', path, query: { ...query, shop_id: '42' }, authorization: 'Bearer ' + key,
        });
    }
    for (const [name, args] of [
        ['shop_get_capabilities', { shop_id: 99 }],
        ['customer_list', { barcode: 1234 }], ['customer_list', { siret: '123' }],
        ['customer_list', { email: 'wrong' }], ['customer_list', { phone: '+123abc' }],
        ['customer_list', { groupID: 0 }], ['customer_list', { q: '  ' }], ['customer_list', { email: contact.email, limit: 201 }],
        ['customer_get', { customerID: '1/statement' }], ['customer_get', { customerID: 0 }],
        ['order_list', { status: 'draft' }], ['order_list', { paymentMethodID: 0 }],
        ['order_list', { from: period.from, to: period.from }], ['order_list', { dateBasis: 'paid' }],
        ['order_get', { orderID: '18446744073709551616' }], ['order_get', { orderID: 12, include: ['lines', 'lines'] }],
        ['order_get', { orderID: 12, include: ['private'] }], ['order_get', { orderID: 12, include: [] }],
        ['payment_list', { cursor: 'bad' }], ['payment_list', { from: '2026-02-29' }],
        ['receivable_list', { dueFrom: period.to, dueTo: period.from }], ['receivable_list', { overdue: 'false' }],
        ['customer_statement', { customerID: 8, from: period.from }],
        ['customer_statement', { customerID: 8, from: period.to, to: period.from }],
    ]) assert.equal((await call(name, args)).isError, true, name);
    assert.deepEqual(calls, []);

    const secret = 'raw private response';
    response = page({ ...payment, reference: secret });
    const invalid = await call('payment_list', {});
    assert.equal(invalid.isError, true);
    assert.ok(!JSON.stringify(invalid).includes(secret));
    assert.equal(calls.shift().path, '/payments');
    for (const code of [200, 400, 403, 404, 500]) {
        status = code;
        response = { error: { code: 'invalid_cursor', message: secret + key + contact.email } };
        const result = await call('customer_list', customerSearch);
        assert.equal(result.isError, true);
        assert.equal(calls.shift().path, '/customers');
        for (const value of [secret, key, contact.email, contact.telephone]) assert.ok(!JSON.stringify(result).includes(value));
    }
    await client.close();
    for (const value of [secret, key, contact.email, contact.telephone, customerSearch.siret, contact.codeBarre]) {
        assert.ok(!logs.includes(value));
    }
});
