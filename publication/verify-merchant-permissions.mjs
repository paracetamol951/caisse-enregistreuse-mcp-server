// Run from the repository root with node --import tsx --test publication/verify-merchant-permissions.mjs
// Only the loopback transport is real. Never forward a request to a shop.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import express from 'express';

const issuer = 'https://issuer.example';
const resource = 'https://merchant.example/mcp';
const exportRights = {
    sales: 'reports.read', sales_lines: 'sales.read', vat: 'reports.read', payments: 'sales.read payments.read',
    purchase_orders: 'purchase_orders.read', expenses: 'expenses.read', catalog: 'catalog.read', customers: 'customers.read',
};

function readInventory() {
    // This frozen audit file uses simple, unquoted, semicolon-separated fields.
    const path = new URL('./CONTROLE-193-OUTILS-2026-12-18.csv', import.meta.url);
    const [header, ...lines] = readFileSync(path, 'utf8').trim().split(/\r?\n/);
    assert.ok(header.startsWith('outil;effet;effet_exterieur_possible;droits_annonces;confirmation_obligatoire;confirmation_conditionnelle;rejeu;'));
    const inventory = new Map();
    for (const line of lines) {
        const [name, effect, outside, rights, required, conditional, retry] = line.split(';');
        const alternatives = rights === 'authentification seule' ? [[]] : rights.split(' | ').map(s => s.split(' + '));
        assert.ok(!inventory.has(name), name);
        inventory.set(name, { effect, outside, alternatives, required: required ? required.split('+') : [],
            conditional: conditional ? conditional.split('+') : [], retry });
    }
    assert.equal(inventory.size, 193);
    // Keep the 193-tool historical audit immutable. The new rights are an independent
    // allow-list, never derived from the runtime catalogue under test.
    for (const [name, right] of Object.entries({
        business_overview: 'reports.read',
        sales_compare: 'reports.read',
        product_performance: 'reports.read',
        sales_patterns: 'reports.read',
        stock_recommendations: 'catalog.read',
    })) {
        assert.ok(!inventory.has(name), name);
        inventory.set(name, { effect: 'lecture', outside: 'non', alternatives: [[right]],
            required: [], conditional: [], retry: '' });
    }
    assert.equal(inventory.size, 198);
    return inventory;
}

const normalize = rights => [...rights].sort().join(' ');
function checkDeclaration(tool, row, mode) {
    const { name, annotations: hints, inputSchema: input } = tool;
    const securitySchemes = mode === 'claude' ? tool._meta.securitySchemes : tool.securitySchemes;
    if (mode === 'claude') assert.equal(tool.securitySchemes, undefined, name);
    assert.deepEqual(securitySchemes.map(s => s.type), row.alternatives.map(() => 'oauth2'), name);
    assert.deepEqual(securitySchemes.map(s => normalize(s.scopes)).sort(), row.alternatives.map(normalize).sort(), name);
    assert.deepEqual(tool._meta.securitySchemes, securitySchemes, name);
    assert.equal(hints.readOnlyHint, row.effect === 'lecture', name);
    assert.equal(hints.destructiveHint, row.effect === 'modification ou action irréversible', name);
    assert.equal(hints.openWorldHint, row.outside === 'oui', name);
    assert.equal(hints.idempotentHint, mode === 'claude' && hints.readOnlyHint ? undefined : true, name);

    const flags = Object.keys(input.properties).filter(k => /^(confirm.*|apply)$/.test(k));
    const required = input.required ?? [];
    assert.deepEqual(flags.filter(k => required.includes(k)).sort(), [...row.required].sort(), name);
    assert.deepEqual(flags.filter(k => !required.includes(k)).sort(), [...row.conditional].sort(), name);
    for (const flag of flags) {
        if (!['confirmation', 'confirmations'].includes(flag)) assert.equal(input.properties[flag].const, true, name + '.' + flag);
    }
    if (hints.readOnlyHint) assert.equal(row.retry, '', name);
    else if (name === 'timeline_create_event') {
        assert.equal(row.retry, 'idempotency_key ou paire externe');
        for (const field of ['idempotency_key', 'integration_id', 'external_id']) assert.ok(input.properties[field], name);
    } else {
        for (const field of row.retry.split(' + ')) assert.ok(required.includes(field), name + '.' + field);
    }
    if (name === 'order_dispatch') assert.ok(required.includes('preview_token'), name);
}

// Minimal inputs let a call reach the authorization check, even for complex shop schemas.
// A Zod error is never accepted as evidence of a permission denial.
function sample(schema) {
    if ('const' in schema) return schema.const;
    if (schema.enum) return schema.enum[0];
    const variants = schema.anyOf ?? schema.oneOf;
    if (variants) return sample(variants[0]);
    if (Array.isArray(schema.type)) return sample({ ...schema, type: schema.type[0] });
    if (schema.type === 'string' && schema.format === 'date' && !schema.pattern) return '2026-03-01';
    switch (schema.type) {
        case 'object': return Object.fromEntries((schema.required ?? []).map(k => [k, sample(schema.properties[k])]));
        case 'array': return Array.from({ length: schema.minItems ?? 1 }, () => sample(schema.items));
        case 'integer':
        case 'number': return Math.max(schema.minimum ?? 1, (schema.exclusiveMinimum ?? 0) + 1);
        case 'boolean': return true;
        case 'null': return null;
        case 'string': {
            const pattern = new RegExp(schema.pattern ?? '');
            return ['1'.repeat(schema.minLength || 1), '2026-03-01', '2026-03-01T10:00:00Z', '2026-03-01T10:00:00', '10:00', 'EUR',
                'a@example.test', 'YWJj', 'a'.repeat(16), 'a'.repeat(32), 'a'.repeat(64), 'upload_' + 'a'.repeat(64),
                'a.' + 'a'.repeat(43)].find(v => pattern.test(v) && v.length >= (schema.minLength ?? 0));
        }
        default: throw Error('Unsupported input type ' + schema.type);
    }
}
function example({ name, inputSchema }) {
    const args = sample(inputSchema);
    switch (name) {
        case 'supplier_import_preview': args.csv = 'name;email'; break;
        case 'customer_create':
        case 'customer_update': args.fields.nom = 'Example'; break;
        case 'product_update': args.fields.name = 'Example'; break;
        case 'purchase_direct_receive': args.lines = [{ destination: 'none', packs: '1', label: 'Example' }]; break;
    }
    return args;
}

// Subsets are deliberate. In each call the merchant has every right for this case except one.
function* conditionalCases() {
    for (const name of ['order_create', 'order_edit']) {
        yield [name, { client: { firstname: 'Example' }, confirmCustomerChange: true }, 'customers.write'];
    }
    for (const name of ['order_create_json', 'order_update', 'agenda_appointment_create', 'calculate_cart']) {
        yield [name, { customer_id: 1 }, 'customers.read'];
    }
    yield ['calculate_cart', { cashbox_id: 1 }, 'settings.read'];
    yield ['calculate_cart', { context: 'delivery', zone_id: 0 }, 'settings.read'];
    yield ['order_get', { include: ['customer', 'documents'] }, 'customers.read invoices.read'];
    yield ['order_list', { customerID: 1, paymentMethodID: 1 }, 'customers.read payments.read'];
    yield ['report_sales_breakdown', { axis: 'seller' }, 'settings.read'];
    for (const name of ['order_fulfillment_get', 'order_shipment_get']) {
        yield [name, { include_address: true }, 'customers.read'];
    }
    yield ['product_list', { fields: ['buying_price'] }, 'purchase_costs.read'];
    yield ['inventory_balances', { includeExpected: true }, 'purchase_orders.read'];
    for (const name of ['product_create', 'product_update']) {
        yield [name, { fields: { name: 'Example', price: '1', department_id: 1, vat_id: 1, buying_price: '0' } },
            'purchase_costs.read purchase_costs.write'];
    }
    yield ['stock_receive', { items: [{ productID: 1, quantity: '1', unitBuyingPriceHT: '0' }] }, 'purchase_costs.write'];
    yield ['confirm_catalog_import', { templateVersion: 2 }, 'catalog.read'];
    yield ['purchase_expense_create', { payment: 'paid', paidOn: '2026-03-01', confirmed: true }, 'expenses.settle'];
    yield ['purchase_material_initialize', { stockValue: '0', currency: 'EUR' }, 'purchase_costs.write'];
    const article = { destination: 'article', productID: 1, packs: '1' };
    const material = { destination: 'material', materialID: 1, packs: '1', stockUnit: 'kg' };
    yield ['purchase_direct_receive', { lines: [article] }, 'catalog.write'];
    yield ['purchase_direct_receive', { lines: [material] }, 'materials.write'];
    yield ['purchase_direct_receive', { lines: [{ ...article, unitBuyingPriceHT: '0' }] }, 'catalog.write purchase_costs.write'];
    yield ['purchase_direct_receive', { lines: [article, { ...material, purchaseCost: '1' }] },
        'catalog.write materials.write purchase_costs.write'];
    const orderLine = { orderLineID: 1, destination: 'material', packs: '1' };
    yield ['purchase_order_receipt_preview', { lines: [orderLine] }, 'materials.read'];
    yield ['purchase_order_receive', { lines: [orderLine] }, 'materials.write'];
    for (const name of ['purchase_order_create_draft', 'purchase_order_replace_draft']) {
        const line = { materialID: 1, quantity: '1', unitPrice: '1' };
        yield [name, { lines: [{ ...line, offerVersion: 'a'.repeat(64) }] }, 'materials.read'];
        yield [name, { lines: [{ ...line, suggestionVersion: 'a'.repeat(64) }] }, 'materials.read purchase_orders.read'];
    }
}

function* missingApprovals() {
    const email = 'merchant@example.test';
    yield ['client_add', { email }, /welcome email/i];
    for (const name of ['order_create', 'order_edit']) {
        yield [name, { client: { firstname: 'Example' } }, /confirm.*customer/i];
        yield [name, { client: { email }, confirmCustomerChange: true }, /welcome email/i];
    }
    yield ['order_transition', { action: 'validate', cash_register_id: 1 }, /confirm.*invoice/i];
    yield ['timeline_update_event', { register_ids: [] }, /confirm.*establishment/i];
    yield ['purchase_expense_create', { payment: 'paid', paidOn: '2026-03-01' }, /explicit user confirmation/i];
    yield ['purchase_expense_create', { allowDuplicate: true }, /explicit user confirmation/i];
    yield ['timeline_create_event', {}, /idempotency_key/];
}

async function verify(t, version, mode) {
    const inventory = readInventory();
    const app = express();
    const env = process.env;
    try {
        process.env = { ...env, MCP_KASH_IMPORT_TRIAL: '', MCP_KASH_MERCHANT_CATALOG: mode, MCP_LANG: 'en',
            MCP_KASH_OAUTH_ISSUER: issuer, MCP_KASH_OAUTH_RESOURCE: resource, MCP_KASH_TRACE_DISCOVERY: '0',
            MCP_KASH_OAUTH_SERVICE_TOKEN: 'x'.repeat(64) };
        const { mountKashOAuthMcp } = await import('../src/support/kashOAuthMcp.ts');
        mountKashOAuthMcp(app);
    } finally { process.env = env; }

    const server = app.listen(0, '127.0.0.1');
    t.after(() => server.close());
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port;
    const send = globalThis.fetch;
    const totals = { inactive: 0, missingScope: 0, conditionalScope: 0, invalidControl: 0, conditionalControl: 0, missingRetry: 0 };
    let grant, upstream = 0, introspections = 0;
    t.mock.method(globalThis, 'fetch', async url => {
        if (String(url) !== issuer + '/oauth/introspect') {
            upstream++;
            throw Error('Unexpected business request');
        }
        introspections++;
        return Response.json(grant === null ? { active: false } : {
            active: true, iss: issuer, aud: resource, token_ref: 'e'.repeat(64), shop_id: '42',
            scope: grant.join(' '), exp: Math.floor(Date.now() / 1000) + 3600,
        });
    });

    async function request(name, args, rights) {
        grant = rights;
        const method = name ? 'tools/call' : 'tools/list';
        const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
            'MCP-Protocol-Version': version };
        if (name) headers.Authorization = 'Bearer mcp2_' + 'a'.repeat(80);
        const before = introspections;
        const params = name ? { name, arguments: args } : {};
        if (version === '2026-07-28') {
            headers['Mcp-Method'] = method;
            if (name) headers['Mcp-Name'] = name;
            params._meta = { 'io.modelcontextprotocol/protocolVersion': version,
                'io.modelcontextprotocol/clientInfo': { name: 'local-review', version: '1' },
                'io.modelcontextprotocol/clientCapabilities': {} };
        }
        const response = await send(base + '/mcp', {
            method: 'POST', redirect: 'error', headers,
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        });
        const body = await response.json();
        assert.equal(upstream, 0, name + ' attempted a business request');
        assert.equal(introspections - before, name ? 1 : 0, name);
        assert.equal(response.status, rights === null ? 401 : 200, name);
        return body;
    }

    const { result } = await request();
    assert.equal(result.nextCursor, undefined);
    assert.deepEqual(result.tools.map(tool => tool.name).sort(), [...inventory.keys()].sort());
    const inputs = new Map();
    for (const tool of result.tools) {
        checkDeclaration(tool, inventory.get(tool.name), mode);
        inputs.set(tool.name, example(tool));
    }
    const meta = await send(base + '/.well-known/oauth-protected-resource/mcp', { redirect: 'error' });
    const { scopes_supported: supported } = await meta.json();
    assert.equal(new Set(supported).size, supported.length);
    const used = new Set();

    async function deny(name, fields, required, omit, counter) {
        for (const scope of required) {
            assert.ok(supported.includes(scope), name + ' requires unknown permission ' + scope);
            used.add(scope);
        }
        for (const scope of omit) {
            const rights = required.filter(s => s !== scope);
            const reply = await request(name, { ...inputs.get(name), ...fields }, rights);
            const label = name + ' without ' + scope + ' / ' + (reply.result?.content?.[0]?.text ?? reply.error?.message);
            assert.equal(reply.result?.isError, true, label);
            const challenge = reply.result._meta?.['mcp/www_authenticate']?.[0] ?? '';
            assert.match(challenge, /error="insufficient_scope"/, label);
            assert.equal(normalize(challenge.match(/scope="([^"]+)"/)?.[1]?.split(' ') ?? []), normalize(required), label);
            totals[counter]++;
        }
    }

    for (const [name, { alternatives }] of inventory) {
        const [required] = alternatives;
        for (const right of alternatives.flat()) {
            assert.ok(supported.includes(right), name);
            used.add(right);
        }
        if (!required.length) {
            assert.ok(['shop_get_capabilities', 'purchase_capabilities'].includes(name));
            const reply = await request(name, inputs.get(name), null);
            assert.equal(reply.error, 'invalid_token', name);
            totals.inactive++;
        } else if (['export_data_async', 'get_async_operation', 'get_async_operation_result'].includes(name)) {
            for (const [type, rights] of Object.entries(exportRights)) {
                const args = name === 'export_data_async' ? { type } : { operationKind: 'export', operationType: type };
                const scopes = rights.split(' ');
                assert.ok(alternatives.some(set => normalize(set) === normalize(scopes)), name);
                await deny(name, args, scopes, scopes, 'missingScope');
                if (name !== 'export_data_async' && ['customers', 'catalog'].includes(type)) {
                    await deny(name, { operationKind: 'import', operationType: type }, scopes, scopes, 'missingScope');
                }
            }
        } else {
            await deny(name, {}, required, required, 'missingScope');
        }
    }
    for (const [name, fields, extra] of conditionalCases()) {
        const more = extra.split(' ');
        await deny(name, fields, [...inventory.get(name).alternatives[0], ...more], more, 'conditionalScope');
    }

    async function invalidField(name, field, value) {
        const reply = await request(name, { ...inputs.get(name), [field]: value }, supported);
        const msg = reply.error?.message ?? reply.result?.content?.[0]?.text ?? '';
        assert.ok(reply.error?.code === -32602 || reply.result?.isError, name + '.' + field);
        assert.ok(msg.includes(field), name + '.' + field + ' / ' + msg);
    }

    for (const [name, row] of inventory) {
        // For imports previewToken is checked below. A timeline may use a pair of source IDs instead.
        if (row.retry && name !== 'timeline_create_event') {
            await invalidField(name, row.retry.split(' + ')[0], undefined);
            totals.missingRetry++;
        }
        const fields = [...row.required];
        if (name === 'order_dispatch') fields.push('preview_token');
        if (name === 'confirm_catalog_import' || name === 'confirm_customer_import') fields.push('previewToken');
        for (const field of fields) {
            for (const value of [undefined, false]) {
                await invalidField(name, field, value);
                totals.invalidControl++;
            }
        }
    }
    for (const [name, fields, reason] of missingApprovals()) {
        const reply = await request(name, { ...inputs.get(name), ...fields }, supported);
        assert.equal(reply.result?.isError, true, name);
        assert.match(reply.result.content[0].text, reason, name);
        if (name === 'timeline_create_event') totals.missingRetry++;
        else totals.conditionalControl++;
    }
    assert.equal(upstream, 0);
    // PHP enriches the invoice listing only when this optional grant was already given.
    const optionalOutput = supported.filter(right => !used.has(right));
    assert.deepEqual(optionalOutput, ['accounting_transmissions.read']);
    assert.equal(totals.missingRetry, 77);
    t.diagnostic(JSON.stringify({ ...totals, introspections, upstream, supported: supported.length, optionalOutput }));
}

for (const version of ['2025-11-25', '2026-07-28']) {
    for (const mode of ['full', 'claude']) {
        test('Hosted merchant permissions and confirmations for 198 tools / ' + version + ' / ' + mode,
            t => verify(t, version, mode));
    }
}
