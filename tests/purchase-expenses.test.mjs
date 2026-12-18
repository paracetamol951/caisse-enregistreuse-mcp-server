import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerOAuthPurchaseTools } from '../src/tools/purchases.ts';

test('Expense OAuth separates settlements and private files and checks conditional confirmations', async t => {
    const client = new Client({ name: 'expense-test', version: '1' });
    const server = new McpServer({ name: 'expense-test', version: '1' });
    const scopes = new Set(['expenses.read', 'expenses.write']);
    const version = 'a'.repeat(64);
    const requests = [];
    let payload;
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        requests.push({ path: url.pathname, query: Object.fromEntries(url.searchParams), method: init.method,
            body: init.body && JSON.parse(init.body), key: init.headers['Idempotency-Key'] });
        return Response.json(payload, { headers: { 'Idempotency-Replayed': 'true' } });
    });
    registerOAuthPurchaseTools(server, {
        grant: { shopId: '23', tokenRef: 'b'.repeat(64), scopes },
        issuer: 'https://local.invalid', serviceToken: 'test', challenge: (_, error) => error,
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    t.after(async () => { await client.close(); await server.close(); });
    const call = (action, args) => client.callTool({ name: 'purchase_expense_' + action, arguments: args });
    const tools = (await client.listTools()).tools.filter(tool=>tool.name.startsWith('purchase_expense_'));
    assert.equal(tools.length, 6);
    for (const tool of tools) {
        assert.equal(tool.inputSchema.additionalProperties, false);
        assert.equal(tool.annotations.idempotentHint, true);
        assert.equal(Boolean(tool.inputSchema.required?.includes('idempotencyKey')), !tool.annotations.readOnlyHint);
    }
    const bill = { supplierName: 'Garage', label: 'Service', amount: '20.001', category: 'maintenance',
        documentDate: '2025-03-29', idempotencyKey: 'entry' };
    const write = { expenseID: '42', expectedVersion: version, idempotencyKey: 'write' };
    const paid = { ...write, paidOn: '2025-04-04', paymentMethod: 'cash', confirmed: true };
    const file = { ...write, confirmed: true, fileRef: 'upload_' + '1'.repeat(64) };
    for (const [action, args] of [
        ['create', { ...bill, payment: 'paid', paidOn: paid.paidOn }],
        ['create', { ...bill, payment: 'paid', paidOn: paid.paidOn, confirmed: true }],
        ['create', { ...bill, payment: 'paid', confirmed: true }],
        ['create', { ...bill, paymentMethod: 'cash' }],
        ['create', { ...bill, allowDuplicate: true }],
        ['create', { ...bill, amount: '0' }],
        ['create', { ...bill, amount: '0.000001' }],
        ['list', { from: '2025-03-29', to: '2025-03-29' }],
        ['mark_paid', paid],
        ['attachment_add', file],
        ['attachment_get', { expenseID: '42' }],
    ]) assert.equal((await call(action, args)).isError, true, action);
    scopes.add('expenses.settle');
    scopes.add('expense_files.write');
    scopes.add('expense_files.read');
    for (const [action, args] of [
        ['mark_paid', { ...write, paidOn: paid.paidOn }],
        ['attachment_add', { ...file, fileRef: 'file:///local.pdf' }],
        ['attachment_add', { ...file, fileRef: 'https://local.invalid/document' }],
        ['attachment_add', { ...file, fileRef: 'download_1234567890_' + 'a'.repeat(64) }],
    ]) assert.equal((await call(action, args)).isError, true, action);
    assert.deepEqual(requests, []);
    payload = { data: { id: '42', version } };
    assert.equal((await call('create', bill)).structuredContent.replayed, true);
    assert.deepEqual(requests.shift(), {
        path: '/api/partner/v1/purchase-expenses', method: 'POST', query: { shop_id: '23' }, key: 'entry',
        body: { supplier_name: 'Garage', label: 'Service', category: 'maintenance', document_date: '2025-03-29', amount: '20.001' },
    });
    assert.equal((await call('mark_paid', paid)).structuredContent.replayed, true);
    assert.deepEqual(requests.shift().body, { paid_on: paid.paidOn, payment_method: 'cash', expected_version: version });
    assert.equal((await call('attachment_add', file)).structuredContent.replayed, true);
    assert.deepEqual(requests.shift().body, { expected_version: version, file_ref: file.fileRef });

    const metadata = { name: 'receipt.pdf', mime: 'application/pdf', size: 23 };
    payload = { data: { ...metadata, file_ref: 'download_1900000000_' + 'b'.repeat(64), expires_at: 1900000000,
        bytes: 'private-test-data', url: 'https://local.invalid/document' } };
    const legacy = await call('attachment_get', { expenseID: '42' });
    assert.equal(legacy.isError, true);
    assert.doesNotMatch(JSON.stringify(legacy), /private-test-data|local.invalid|file_ref|download_/);
    assert.deepEqual(requests.shift().query, { shop_id: '23', delivery: 'browser' });
    const link = { kind: 'expense', id: '42', open_url: 'https://local.invalid/oauth/merchant-file?ref=' + 'f'.repeat(160),
        expires_at: new Date(Date.now() + 300000).toISOString() };
    payload.data = { ...payload.data, ...link };
    const reference = await call('attachment_get', { expenseID: '42' });
    assert.deepEqual(reference.structuredContent.data, link);
    assert.doesNotMatch(JSON.stringify(reference), /private-test-data|receipt.pdf|file_ref|download_/);
    assert.deepEqual(requests.shift().query, { shop_id: '23', delivery: 'browser' });
    const expense = { id: '42', version, status: 'paid', supplier_name: 'Garage', label: 'Service', category: 'maintenance',
        reference: '', document_date: '2025-03-29', amount: '20.001', currency: 'EUR', due_on: null, paid_on: paid.paidOn,
        payment_method: 'cash', has_attachment: true };
    payload = { data: { ...expense, attachment: metadata } };
    const detail = await call('get', { expenseID: '42' });
    assert.deepEqual(detail.structuredContent.data, { ...expense, attachment: { mime: metadata.mime, size: metadata.size } });
    assert.doesNotMatch(JSON.stringify(detail), /receipt.pdf/);
    assert.equal(requests.shift().path, '/api/partner/v1/purchase-expenses/42');
    payload = { data: [expense], pagination: { next_cursor: null }, today: '2025-04-04', totals: [] };
    assert.equal((await call('list', { status: 'paid', supplierName: 'Garage' })).structuredContent.data.length, 1);
    assert.deepEqual(requests.shift().query, { shop_id: '23', supplier_name: 'Garage', status: 'paid' });
});
