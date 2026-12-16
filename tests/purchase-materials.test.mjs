import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerOAuthPurchaseTools } from '../src/tools/purchases.ts';

test('Materials OAuth checks scope, confirmations, units and exact decimal fields before submitting changes', async t => {
    const client = new Client({ name: 'materials-test', version: '1' });
    const server = new McpServer({ name: 'materials-test', version: '1' });
    const scopes = new Set(['materials.read', 'materials.write']);
    const version = 'a'.repeat(64);
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        requests.push({ path: url.pathname, query: Object.fromEntries(url.searchParams), method: init.method,
            body: init.body && JSON.parse(init.body), key: init.headers['Idempotency-Key'] });
        if (init.method === 'GET') return Response.json({ data: [], pagination: { next_cursor: null } });
        return Response.json({ data: { id: '18', version } }, { headers: { 'Idempotency-Replayed': 'true' } });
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
    const list = (await client.listTools()).tools.filter(tool=>tool.name.startsWith('purchase_material_') || tool.name==='material_reorder_suggest');
    assert.equal(list.length, 7);
    for (const tool of list) {
        assert.equal(tool.inputSchema.additionalProperties, false);
        assert.equal(tool.annotations.idempotentHint, true);
        assert.equal(Boolean(tool.inputSchema.required?.includes('idempotencyKey')), !tool.annotations.readOnlyHint);
    }
    const write = { materialID: 18, expectedVersion: version, idempotencyKey: 'material' };
    const opening = { ...write, unit: 'kg', quantity: '0.000001', confirmed: true };
    const valued = { ...opening, currency: 'EUR', unitPurchaseCost: '3.500001' };
    for (const [name, args] of [
        ['purchase_material_get', { materialID: '9223372036854775808' }],
        ['purchase_material_list', { shop_id: '99' }],
        ['purchase_material_create', { name: 'Milk', unit: 'L', quantity: '8', idempotencyKey: 'new' }],
        ['purchase_material_update', write],
        ['purchase_material_update', { ...write, reorderThreshold: 8, reorderTarget: 1 }],
        ['purchase_material_update', { ...write, reorderThreshold: null }],
        ['purchase_material_initialize', { ...opening, confirmed: false }],
        ['purchase_material_initialize', { ...opening, stockValue: 9 }],
        ['purchase_material_initialize', { ...opening, stockValue: 9, currency: 'EUR' }],
        ['purchase_material_initialize', { ...opening, quantity: '1.0000001' }],
        ['purchase_material_initialize', { ...opening, quantity: 0 }],
        ['purchase_material_value', valued],
        ['material_reorder_suggest', {}],
    ]) assert.equal((await call(name, args)).isError, true, name);
    assert.deepEqual(requests, []);
    scopes.add('purchase_costs.write');
    scopes.add('purchase_orders.read');
    const priced = await call('purchase_material_value', valued);
    assert.equal(priced.structuredContent.replayed, true);
    assert.deepEqual(requests.shift(), {
        path: '/api/partner/v1/purchase-materials/18/valuation', query: { shop_id: '23' }, method: 'POST', key: 'material',
        body: { expected_version: version, unit: 'kg', quantity: '0.000001', currency: 'EUR', unit_purchase_cost: '3.500001' },
    });
    await call('purchase_material_update', { ...write, supplierID: null, reorderThreshold: null, reorderTarget: null });
    assert.deepEqual(requests.shift().body, { expected_version: version, supplier_id: null, reorder_threshold: null, reorder_target: null });
    await call('material_reorder_suggest', { needsReorder: false, supplierID: 4, limit: 3 });
    assert.deepEqual(requests.shift().query, { supplier_id: '4', needs_reorder: '0', limit: '3', shop_id: '23' });
});
