import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerOAuthPurchaseTools } from '../src/tools/purchases.ts';

test('Dispatch tools bind reviewed recipients and do not retry an uncertain handoff', async t => {
    const client = new Client({ name: 'dispatch-test', version: '1' });
    const server = new McpServer({ name: 'dispatch-test', version: '1' });
    const scopes = new Set(['purchase_orders.read', 'suppliers.read', 'purchase_orders.write', 'purchase_costs.read']);
    const calls = [];
    const confirmation = 'a'.repeat(64);
    const expectedVersion = 'b'.repeat(64);
    const target = { orderID: 8, channel: 'email' };
    const send = { ...target, expectedVersion, confirmation, idempotencyKey: 'send-8', confirmed: true };
    const reminders = { confirmations: [confirmation], idempotencyKey: 'remind-8', confirmed: true };
    const result = {
        id: '18', operation: 'order', created_at: 1700000000, recipients: [{
            id: '5', supplier_id: '13', reference: 'f'.repeat(32), channel: 'email',
            order_ids: ['8'], status: 'unknown', reason: 'unconfirmed', simulated: false, updated_at: 1700000000,
        }],
    };
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        calls.push({ path: url.pathname, method: init.method, query: Object.fromEntries(url.searchParams),
            body: init.body && JSON.parse(init.body), key: init.headers['Idempotency-Key'] });
        const response = url.pathname.endsWith('/preview') ? { groups: [], excluded: [{ order_id: '8', reason: 'unavailable' }] }
            : url.pathname.endsWith('/send') ? { ...result, operation: 'reminder' } : result;
        return Response.json({ data: response }, { headers: { 'Idempotency-Replayed': 'true' } });
    });
    registerOAuthPurchaseTools(server, {
        grant: { shopId: '23', tokenRef: 'b'.repeat(64), scopes },
        issuer: 'https://local.invalid', serviceToken: 'test', challenge: (_, error) => error,
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    t.after(async () => { await client.close(); await server.close(); });
    const call = (name, args) => client.callTool({ name, arguments: args });
    const tools = (await client.listTools()).tools.filter(tool => /dispatch|reminder/.test(tool.name));
    assert.equal(tools.length, 6);
    for (const tool of tools) {
        const sends = ['purchase_order_dispatch', 'purchase_reminder_send'].includes(tool.name);
        assert.equal(tool.annotations.openWorldHint, sends);
        assert.equal(tool.annotations.destructiveHint, sends);
        assert.equal(tool.annotations.readOnlyHint, !sends);
        assert.equal(tool.annotations.idempotentHint, true);
        assert.equal(tool.inputSchema.additionalProperties, false);
        assert.equal(tool.inputSchema.required.includes('confirmed'), sends);
        assert.equal(tool.inputSchema.required.includes('idempotencyKey'), sends);
    }
    for (const [name,args] of [
        ['purchase_order_dispatch', send], ['purchase_reminder_send', reminders],
        ['purchase_dispatch_get', { dispatchID: 0 }],
        ['purchase_order_reminder_list', { orderID: '9223372036854775808' }],
        ['purchase_reminder_preview', { orderIDs: [] }],
        ['purchase_reminder_preview', { orderIDs: [8, '8'] }],
        ['purchase_reminder_preview', { orderIDs: Array.from({ length: 101 }, (_, i) => i+1) }],
        ['purchase_order_dispatch_preview', { ...target, channel: 'sms' }],
        ['purchase_order_dispatch_preview', { ...target, recipient: 'nobody@example.test' }],
    ]) assert.equal((await call(name, args)).isError, true, name);
    scopes.add('purchase_orders.send');
    for (const args of [
        { ...send, confirmed: false }, { ...send, expectedVersion: 'invalid' }, { ...send, confirmation: 'invalid' },
        { ...send, idempotencyKey: '' }, { ...send, message: 'changed' }, { ...send, shop_id: 24 },
    ]) assert.equal((await call('purchase_order_dispatch', args)).isError, true);
    for (const args of [
        { ...reminders, confirmed: false }, { ...reminders, confirmations: [confirmation,confirmation] },
        { ...reminders, recipient: 'nobody@example.test' }, { ...reminders, confirmations: ['bad'] },
    ]) assert.equal((await call('purchase_reminder_send', args)).isError, true);
    assert.deepEqual(calls, []);

    const sent = await call('purchase_order_dispatch', send);
    assert.deepEqual(sent.structuredContent, { data: result, replayed: true });
    assert.deepEqual(calls.shift(), {
        path: '/api/partner/v1/purchase-orders/8/dispatch', method: 'POST', query: { shop_id: '23' },
        body: { merchant_review: true, expected_version: expectedVersion, confirmation, channel: 'email' }, key: 'send-8',
    });
    assert.deepEqual((await call('purchase_dispatch_get', { dispatchID: 18 })).structuredContent.data, result);
    assert.equal(calls.shift().path, '/api/partner/v1/purchase-dispatches/18');
    const review = await call('purchase_reminder_preview', { orderIDs: [8, '12'] });
    assert.equal(review.structuredContent.data.excluded[0].order_id, '8');
    assert.deepEqual(calls.shift().body, { order_ids: ['8', '12'] });
    const grouped = await call('purchase_reminder_send', reminders);
    assert.equal(grouped.structuredContent.data.operation, 'reminder');
    assert.deepEqual(calls.shift(), {
        path: '/api/partner/v1/purchase-reminders/send', method: 'POST', query: { shop_id: '23' },
        body: { merchant_review: true, confirmations: [confirmation] }, key: 'remind-8',
    });
    assert.deepEqual(calls, []);
});
