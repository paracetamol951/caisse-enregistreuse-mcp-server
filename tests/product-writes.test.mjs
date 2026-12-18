import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerOAuthPartnerTools, registerStdioPartnerTools } from '../src/support/partnerDomainTools.ts';
import { productWriteAdditionalScopes, productWriteTools } from '../src/tools/productWrites.ts';

const version = 'a'.repeat(64);
const id = 25;
const fields = { name: 'Thé', price: '4.30', vat_id: 1, department_id: 2, barcode: '0012' };
const confirmed = { confirm: true, idempotency_key: 'product-test-01' };
const product = { product_id: id };
const existing = { ...product, ...confirmed, expected_version: version };
const saved = { id, version, fields, changed_fields: ['price'] };
const cases = [
    ['product_unit_list', {}, 'GET', '/product-units', [{ id: 53, name: 'Piece', symbol: 'U', precision: 0, fractional: false, context: 'product_inventory' }]],
    ['product_options', product, 'GET', '/products/25/options', { id, version, enabled: true, groups: [] }],
    ['product_dependencies', product, 'GET', '/products/25/dependencies', { id, version, can_archive: true, blockers: [] }],
    ['product_create', { ...confirmed, fields }, 'POST', '/products', saved],
    ['product_update', { ...existing, fields: { price: '4.30' } }, 'PATCH', '/products/25', saved],
    ['product_archive', existing, 'POST', '/products/25/archive', { id, archived: true }],
];

for (const oauth of [true, false]) test('Product tools over ' + (oauth ? 'OAuth' : 'managed STDIO'), async t => {
    const server = new McpServer({ name: 'product-test', version: '1' });
    const base = 'http://127.0.0.1:8080';
    const scopes = new Set(['catalog.read', 'catalog.write']);
    if (oauth) {
        registerOAuthPartnerTools(server, productWriteTools, {
            issuer: base, serviceToken: 'test', grant: { tokenRef: 'ref', shopId: '42', scopes },
            challenge: requested => requested.join(' '), operationScopes: productWriteAdditionalScopes,
        });
    } else {
        const previous = { ...process.env };
        t.after(() => { process.env = previous; });
        Object.assign(process.env, { API_BASE: base, KASH_PARTNER_API_KEY: 'kash_' + 'e'.repeat(64), SHOPID: '42' });
        assert.equal(registerStdioPartnerTools(server, productWriteTools).length, cases.length);
    }
    const client = new Client({ name: 'product-client', version: '1' });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    await client.connect(clientSide);
    t.after(async () => { await client.close(); await server.close(); });
    const tools = (await client.listTools()).tools;
    for (const name of ['product_create', 'product_update']) {
        const fields = tools.find(t => t.name === name).inputSchema.properties.fields.properties;
        for (const field of ['name', 'barcode', 'internal_reference']) {
            const pattern = fields[field].pattern;
            assert(!pattern.includes('\\p{'));
            // JSON Schema readers need to work even without the JS Unicode flag.
            const re = new RegExp(pattern);
            assert(re.test('Café pêche 🍑 0012'));
            for (let cp = 0; cp <= 255; cp++) {
                const s = 'x' + String.fromCodePoint(cp) + 'y';
                assert.equal(re.test(s), !/\p{Cc}/u.test(s));
            }
        }
    }
    const call = (name, args) => client.callTool({ name, arguments: args });
    let payload;
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(payload));
    for (const [name, args, method, path, data] of cases) {
        const tool = tools.find(item => item.name === name);
        assert.equal(tool.annotations.readOnlyHint, method === 'GET');
        payload = { data, ...(method === 'GET' ? {} : { replayed: false }) };
        const result = await call(name, args);
        assert.deepEqual(result.structuredContent, payload, JSON.stringify(result.content));
        const [url, options] = fetch.mock.calls.at(-1).arguments;
        assert.equal(String(url), base + '/api/partner/v1' + path + '?shop_id=42');
        assert.equal(options.method, method);
        const { idempotency_key, product_id, ...body } = args;
        assert.equal(options.headers['Idempotency-Key'], idempotency_key);
        if (method !== 'GET') assert.deepEqual(JSON.parse(options.body), body);
    }
    for (const invalid of [{ fields: {} }, { fields: { stock_quantity: '5' } }, { fields: { price: 4.3 } },
        { fields: { price: '4.30' }, confirm: false }, { fields: { price: '4.30' }, expected_version: 'stale' }]) {
        assert.equal((await call('product_update', { ...existing, ...invalid })).isError, true);
    }
    for (const [name, args] of [['product_create', confirmed], ['product_update', existing]]) {
        assert.equal((await call(name, { ...args, confirm: false, fields })).isError, true);
        assert.equal((await call(name, { ...args, idempotency_key: '', fields })).isError, true);
        for (const extra of [{ shop_hidden: 'false' }, { stock: 7 }, { identificationID: 'excluded' }]) {
            assert.equal((await call(name, { ...args, fields: { ...fields, ...extra } })).isError, true);
        }
    }
    assert.equal((await call('product_update', { ...confirmed, product_id: id, fields })).isError, true);
    assert.equal(fetch.mock.callCount(), cases.length);
    const cost = { ...existing, fields: { buying_price: '2.1234' } };
    if (oauth) {
        const rejected = await call('product_update', cost);
        assert.equal(rejected.isError, true);
        assert.match(rejected._meta['mcp/www_authenticate'][0], /purchase_costs.read purchase_costs.write/);
        scopes.add('purchase_costs.read').add('purchase_costs.write');
    }
    assert.equal(fetch.mock.callCount(), cases.length);
    payload = { data: { ...saved, fields: { name: 'Thé', buying_price: 'private' } }, replayed: true };
    const accepted = await call('product_update', cost);
    assert.deepEqual(accepted.structuredContent.data.fields, { name: 'Thé' });
    payload.data.id = 26;
    assert.equal((await call('product_update', cost)).isError, true);
    for (const [name, args, changes] of [
        ['product_create', confirmed, { ...fields, shop_hidden: true }],
        ['product_update', existing, { shop_hidden: false }],
    ]) {
        payload = { data: { ...saved, fields: { name: fields.name, ...changes }, changed_fields: ['shop_hidden'] }, replayed: false };
        const result = await call(name, { ...args, idempotency_key: 'visibility-' + name, fields: changes });
        assert.equal(result.structuredContent.data.fields.shop_hidden, changes.shop_hidden);
        assert.deepEqual(JSON.parse(fetch.mock.calls.at(-1).arguments[1].body).fields, changes);
    }
});
