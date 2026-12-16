import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerOAuthPartnerTools } from '../src/support/partnerDomainTools.ts';
import { purchaseProductionTools } from '../src/tools/purchaseProduction.ts';

test('Production OAuth enforces scopes, stock precision, confirmations, versions and complete replacements', async t => {
    const client = new Client({ name: 'production-test', version: '1' });
    const server = new McpServer({ name: 'production-test', version: '1' });
    const scopes = new Set(['production.read', 'production.write', 'materials.read', 'materials.write']);
    const version = 'a'.repeat(64);
    const requests = [];
    const recipe = { recipeID: 8, recipeVersion: version };
    const plan = {
        materials: [{ materialID: 6, stockUnit: 'kg', quantity: '0.000001' }],
        products: [{ productID: '7', unitID: 0, quantity: '0.00001' }],
    };
    const api = {
        materials: [{ material_id: '6', stock_unit: 'kg', quantity: '0.000001' }],
        products: [{ product_id: '7', unit_id: 0, quantity: '0.00001' }],
    };
    const preview = {
        can_produce: true,
        materials: [{ ...api.materials[0], label: 'Flour', before_stock: '1', after_stock: '0.999999', shortage: '0' }],
        products: [{ ...api.products[0], label: 'Bread', before_stock: '3', after_stock: '3.00001' }],
    };
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        requests.push({ path: url.pathname, query: Object.fromEntries(url.searchParams), method: init.method,
            body: init.body && JSON.parse(init.body), key: init.headers['Idempotency-Key'] });
        if (url.pathname.endsWith('/preview')) return Response.json({ data: preview });
        if (init.method === 'GET') return Response.json({ data: [], pagination: { next_cursor: null } });
        return Response.json({ data: { id: '8', version } }, { headers: { 'Idempotency-Replayed': 'true' } });
    });
    registerOAuthPartnerTools(server, purchaseProductionTools, {
        grant: { shopId: '23', tokenRef: 'b'.repeat(64), scopes },
        issuer: 'https://local.invalid', serviceToken: 'test', challenge: (_, error) => error,
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    t.after(async () => { await client.close(); await server.close(); });
    const call = (name, args) => client.callTool({ name, arguments: args });
    const tools = (await client.listTools()).tools;
    assert.equal(tools.length, 10);
    for (const tool of tools) {
        const mutation = /_(create|replace|correct|cancel)$/.test(tool.name);
        assert.equal(tool.inputSchema.additionalProperties, false);
        assert.equal(tool.annotations.readOnlyHint, !mutation);
        assert.equal(tool.annotations.idempotentHint, true);
        assert.equal(Boolean(tool.inputSchema.required?.includes('idempotencyKey')), mutation);
        assert.equal(Boolean(tool.inputSchema.required?.includes('confirmed')), mutation && tool.name !== 'production_recipe_create');
    }
    const write = { idempotencyKey: 'production', confirmed: true };
    const correction = { batchID: 19, expectedVersion: version, ...write };
    for (const [name, args] of [
        ['production_batch_preview', plan], ['production_batch_create', { ...recipe, ...write }],
        ['production_batch_correct', { ...correction, ...plan }], ['production_batch_cancel', correction],
    ]) {
        const result = await call(name, args);
        assert.deepEqual(result._meta['mcp/www_authenticate'], ['insufficient_scope']);
    }
    scopes.add('catalog.read');
    scopes.add('catalog.write');
    for (const [name, args] of [
        ['production_recipe_get', { recipeID: '9223372036854775808' }],
        ['production_recipe_list', { shop_id: 123 }],
        ['production_recipe_create', { name: 'Bread', ...plan, products: [...plan.products, ...plan.products], idempotencyKey: 'key' }],
        ['production_recipe_replace', { recipeID: 8, ...write, ...plan, name: 'Bread' }],
        ['production_batch_list', { from: '2026-03-02', to: '2026-03-01' }],
        ['production_batch_preview', {}], ['production_batch_preview', { recipeID: 8 }],
        ['production_batch_preview', { ...recipe, materials: plan.materials }],
        ['production_batch_preview', { ...plan, products: [{ ...plan.products[0], quantity: '0.000001' }] }],
        ['production_batch_preview', { ...plan, materials: [{ ...plan.materials[0], quantity: '0.0000001' }] }],
        ['production_batch_preview', { ...plan, products: [{ ...plan.products[0], extra: 1 }] }],
        ['production_batch_preview', { ...plan, materials: Array(499).fill(plan.materials[0]), products: [...plan.products, ...plan.products] }],
        ['production_batch_create', { ...recipe, ...write, confirmed: false }],
        ['production_batch_correct', { ...correction, ...recipe }],
        ['production_batch_cancel', { ...correction, confirmed: false }],
    ]) assert.equal((await call(name, args)).isError, true, name);
    assert.deepEqual(requests, []);
    const simulated = await call('production_batch_preview', { ...plan, ...recipe });
    assert.deepEqual(simulated.structuredContent.data, preview);
    assert.deepEqual(requests.shift(), {
        path: '/api/partner/v1/production-batches/preview', query: { shop_id: '23' }, method: 'POST', key: undefined,
        body: { recipe_id: '8', recipe_version: version, ...api },
    });
    const replaced = await call('production_recipe_replace', { recipeID: 8, expectedVersion: version, ...write, ...plan, name: 'Bread' });
    assert.equal(replaced.structuredContent.replayed, true);
    assert.deepEqual(requests.shift(), {
        path: '/api/partner/v1/production-recipes/8', query: { shop_id: '23' }, method: 'PUT', key: 'production',
        body: { name: 'Bread', expected_version: version, ...api },
    });
    await call('production_batch_create', { ...recipe, ...write });
    assert.deepEqual(requests.shift().body, { recipe_id: '8', recipe_version: version });
    await call('production_batch_correct', { ...plan, ...correction });
    assert.deepEqual(requests.shift().body, { expected_version: version, ...api });
    await call('production_batch_cancel', correction);
    assert.deepEqual(requests.shift().body, { expected_version: version });
    await call('production_batch_list', { from: '2026-01-01', to: '2026-03-01', status: 'active', productID: 7, limit: 1 });
    assert.deepEqual(requests.shift().query, { from: '2026-01-01', to: '2026-03-01', status: 'active', product_id: '7', shop_id: '23', limit: '1' });
});
