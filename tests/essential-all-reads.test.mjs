import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import { mountKashEssentialMcp, mountKashOAuthMcp } from '../src/support/kashOAuthMcp.ts';
import { protocols, rpc } from './buyer-http.mjs';

// One fictional bakery. Two loaves at €5.50 on Wednesday, one on Tuesday.
// Date limits differ between summaries (inclusive) and order/timeline searches.
const shopId = '20';
const scopes = ['catalog.read', 'reports.read', 'sales.read'];
const previous = '2026-11-24', today = '2026-11-25', tomorrow = '2026-11-26';
const day = { from: today, to: today };
const span = { from: today, to: tomorrow };
const clock = { currency: 'EUR', timezone: 'Europe/Paris' };
const page = (...data) => ({ data, pagination: { next_cursor: null } });
const name = 'Pain de campagne';
const capabilities = { data: {
    shop_id: shopId, name: 'Boulangerie de test', ...clock, profile: 'merchant_mcp', business_day: today,
    opening_time: '05:00', scopes, limits: { page: 200 }, actions: ['order_create'], siret: null,
    options: { stock: true }, unavailable: {}, purchases: null,
} };
const stock = {
    product_id: 8, name, department_id: 1, unit_id: 53, supplier_id: null, tracked: true,
    quantity: '3.00', stock_threshold: '5.00', stock_status: 'low', alert: true,
    observed_at: today + 'T09:00:00Z', version: 'b'.repeat(64), expected_quantity: '4.00',
};
const order = {
    id: 12, invoice_number: 87, cashbox_id: 1, status: 'validated', completed: true, delivery_method_id: 0,
    created_at: null, validated_at: today + 'T09:12:00+01:00', value_at: null, business_day: today,
    total: '11.00', paid: '11.00', ...clock,
};
const detail = {
    id: '12', archived: true, state: 'validated', preparation_status: 'ready', scheduled_at: null,
    timezone: clock.timezone, version: 'a'.repeat(64), allowed_transitions: [], history: [],
    order: { ...order, id: '12', seller_id: 0 }, snapshot_version: 'c'.repeat(64),
    lines: [{ id: 7, product_id: 8, department_id: 1, label: name, quantity: '2.00',
        unit_price: '5.50', stored_total: '11.00', total: '11.00' }],
    taxes: { total: '0.57', lines: [{ line_id: 7, rate: '5.50', secondary_rate: '0.00' }] },
    customer: { id: 17, email: 'private@example.test' },
};

function report(date) {
    const gross = date === today ? '11.00' : '5.50';
    const amounts = { gross_sales_amount: gross, net_sales_amount: gross, refund_amount: '0.00' };
    const totals = { ...amounts, sale_count: 1, refund_count: 0 };
    const dates = { from: date, to: date };
    const metadata = { ...clock, business_day: { opening_time: '05:00:00', date_field: 'datevaleur' },
        period: { ...dates, start_at: date + 'T05:00:00+01:00',
            end_at_exclusive: (date === today ? tomorrow : today) + 'T05:00:00+01:00' } };
    const summary = { ...metadata, cash_register_id: null, order_count: 1, complete: true, unallocated_order_count: 0 };
    return {
        sales: ['/reports/sales-summary', dates, { ...metadata, totals, by_business_day: [{ date, ...totals }],
            by_cash_register: [{ cash_register_id: 1, ...totals }], by_payment_method: [] }],
        summary,
        groups(axis, filters) {
            const row = { ...amounts, order_count: 1, ...(axis === 'hour'
                ? { key: '09', quantity: null } : { key: '8', quantity: date === today ? '2.00' : '1.00' }) };
            return ['/reports/sales-breakdown', { ...dates, axis, ...filters }, {
                ...page(row), summary: { ...summary, axis, top: filters.top ?? null, totals: amounts, group_count: 1 },
            }];
        },
    };
}

const now = report(today), before = report(previous);
const vat = { net_amount: '10.43', vat_amount: '0.57', gross_amount: '11.00' };
const shop = ['/capabilities', {}, capabilities];
const labels = ['/products', { id: 8, fields: 'id,name,short_name', limit: 1 }, page({ id: 8, name, short_name: '' })];
const balance = query => ['/inventory/balances', query, page(stock)];

// Each case pins tool arguments, the complete list of upstream reads, and representative output values.
// Use a separate group to identify regressions affecting the original 12-tool catalogue.
const core = {
    shop_get_capabilities: [{}, [shop], { data: { shop_id: shopId, business_day: today, scopes } }],
    sales_summary: [day, [now.sales], { totals: { sale_count: 1, net_sales_amount: '11.00' } }],
    report_vat: [day, [['/reports/vat', day, {
        data: [{ kind: 'standard', rate: '5.50', taxable_amount: '10.43', order_count: 1, ...vat }],
        summary: { ...now.summary, totals: vat, rounding_adjustment: '0.00' },
    }]], { summary: { totals: vat, complete: true } }],
    report_sales_breakdown: [{ ...day, axis: 'product', top: 5 }, [now.groups('product', { top: 5 }), labels],
        { data: [{ key: '8', product_name: name, net_sales_amount: '11.00' }] }],
    order_list: [{ ...span, status: 'validated' }, [['/orders', { ...span, status: 'validated' }, page(order)]],
        { data: [{ id: 12, invoice_number: 87, total: '11.00' }] }],
    order_get: [{ orderID: 12, include: ['lines', 'taxes'] }, [['/orders/12', { include: 'lines,taxes' }, { data: detail }]],
        { data: { id: '12', archived: true, lines: [{ quantity: '2.00', unit_price: '5.50' }], taxes: { total: '0.57' } } }],
    product_list: [{ fields: ['name', 'stock_quantity'] }, [['/products', { fields: 'name,stock_quantity' },
        page({ id: 8, name, stock_quantity: '3.00', buying_price: '1.50' })]],
        { data: [{ id: 8, name, stock_state: 'in_stock' }] }],
    inventory_balances: [{ productID: 8 }, [balance({ product_id: 8 })],
        { data: [{ product_id: 8, quantity: '3.00', stock_status: 'low', alert: true }] }],
    plu_get: [{ barcode: '0008' }, [['/product-lookup', { barcode: '0008' }, { data: {
        id: '8', title: name, price: '5.50', barcode: '0008', stock: '3.00', unitID: '53', internalID: '', buyingPrice: '1.50',
    } }]], { data: { id: '8', title: name, barcode: '0008', stock_state: 'in_stock' } }],
    data_list_pending_orders: [{ format: 'json' }, [['/orders/pending', {}, {
        data: [{ id: 13, prixfinal: '5.50', note: 'private', idcompteclient: '17' }],
    }]], { data: [{ id: '13', prixfinal: '5.50' }] }],
    timeline_sales: [span, [['/timeline/sales', span, {
        ...span, cashbox_id: null, currency: 'EUR', granularity: 'day', covered_days: 1,
        data: [{ ...span, days: 1, covered_days: 1, net_sales: '11.00000' }],
    }]], { data: [{ ...span, net_sales: '11.00000', covered_days: 1 }] }],
    timeline_get_range: [{}, [['/timeline/range', {}, {
        history_from: previous, history_to: tomorrow, today, cashbox_id: null,
    }]], { today, history_from: previous, history_to: tomorrow }],
};
const analytics = {
    business_overview: [{}, [shop, now.sales], { current: { ...day, includes_open_day: true },
        totals: { net_sales_amount: '11.00', average_gross_ticket: '11.00' } }],
    sales_compare: [day, [shop, now.sales, before.sales],
        { previous: { from: previous, to: previous }, changes: { net_sales_amount: { delta: '5.50', change_percent: '100.00' } } }],
    product_performance: [day, [shop, now.groups('product', { limit: 200 }), before.groups('product', { limit: 200 }), labels],
        { complete: true, data: [{ product_name: name, quantity: { delta: '1.00' }, net_sales_amount: { delta: '5.50' } }] }],
    stock_recommendations: [{ alerts_only: true }, [balance({ limit: 50, at_or_below_threshold: true })],
        { data: [{ product_id: 8, reason: 'low', gap_to_threshold: '2.00' }] }],
    sales_patterns: [day, [shop, now.sales, now.groups('hour', { limit: 24 })], { totals_match: true,
        weekdays: { best_by_average_net_sales: ['wednesday'] }, hours: { busiest_by_order_count: ['09'] } }],
};

// Normalize only parameter order. Extra reads, omitted filters and duplicate values must fail,
// even if an optional read is swallowed by a fallback in the tool handler.
function route(url) {
    url.searchParams.sort();
    return url.pathname + url.search;
}

for (const protocol of protocols) for (const full of [false, true]) {
    test((full ? 'Full merchant' : 'Kash Essentiel') + ' reads over MCP ' + protocol, async t => {
        const issuer = 'https://issuer.example';
        const service = randomBytes(32).toString('base64url');
        const token = 'mcp2_' + randomBytes(40).toString('hex');
        const tokenRef = randomBytes(32).toString('hex');
        const saved = process.env;
        t.after(() => { process.env = saved; });
        process.env = { MCP_LANG: 'fr', MCP_KASH_ESSENTIAL_SERVICE_TOKEN: service };
        const app = express();
        if (full) {
            process.env = { MCP_LANG:'fr', MCP_KASH_OAUTH_ISSUER:issuer, MCP_KASH_OAUTH_SERVICE_TOKEN:service };
            mountKashOAuthMcp(app);
        } else mountKashEssentialMcp(app, undefined, issuer);
        const http = app.listen(0, '127.0.0.1');
        t.after(() => { http.close(); http.closeAllConnections(); });
        await once(http, 'listening');
        const url = 'http://127.0.0.1:' + http.address().port + '/mcp';
        const localFetch = globalThis.fetch;
        const calls = [];
        const replies = new Map();
        let allowed = scopes;
        t.mock.method(globalThis, 'fetch', async (input, init) => {
            if (input === url) return localFetch(input, { ...init, redirect: 'error' });
            const upstream = new URL(input);
            const path = route(upstream);
            calls.push(path);
            const headers = new Headers(init.headers);
            if (upstream.origin !== issuer || headers.get('authorization') !== 'Bearer ' + service ||
                init.redirect !== 'error') return new Response(null, { status: 403 });
            if (path === '/oauth/introspect' && init.method === 'POST' && init.body.get('token') === token) {
                return Response.json({ active: true, client_id: 'https://chatgpt.com/oauth/Pc1EgopNpJWQ/client.json',
                    scope: allowed.join(' '), aud: full ? 'https://mcp.kash.click/mcp' : 'https://mcp-essentiel.kash.click/mcp', iss: issuer, shop_id: shopId,
                    token_ref: tokenRef, exp: Math.floor(Date.now() / 1000) + 600 });
            }
            if (init.method !== 'GET' || headers.get('X-Kash-Mcp-Token-Ref') !== tokenRef || !replies.has(path)) {
                return new Response(null, { status: 403 });
            }
            return Response.json(replies.get(path));
        });
        const discovery = await rpc(url, protocol, 'tools/list');
        assert.equal(discovery.status, 200);
        const { result: { tools } } = await discovery.json();
        assert.deepEqual(calls, []);
        const shared = [...Object.keys(core), ...Object.keys(analytics)].sort();
        assert.equal(tools.length, full ? 198 : 17);
        assert.deepEqual(tools.map(tool => tool.name).filter(name=>shared.includes(name)).sort(), shared);
        const simulate = async (name, args) => {
            calls.length = 0;
            const response = await rpc(url, protocol, 'tools/call', { name, arguments: args },
                { Authorization: 'Bearer ' + token });
            assert.equal(response.status, 200);
            return (await response.json()).result;
        };
        if (full) {
            await t.test('Each analytical read needs its declared scope before a business request', async () => {
                allowed = ['sales.read'];
                for (const [name, [args]] of Object.entries(analytics)) {
                    const denied = await simulate(name, args);
                    assert.equal(denied.isError, true, name);
                    assert.deepEqual(calls, ['/oauth/introspect'], name);
                }
                allowed = scopes;
            });
            await t.test('Reports without catalog access keep product IDs and do not look up names', async () => {
                allowed = ['reports.read'];
                const [path, query, payload] = now.groups('product', { top: 5 });
                const target = new URL('/api/partner/v1' + path, issuer);
                target.search = new URLSearchParams({ ...query, shop_id: shopId }).toString();
                replies.set(route(target), payload);
                const value = await simulate('report_sales_breakdown', core.report_sales_breakdown[0]);
                assert.equal(value.structuredContent.data[0].key, '8');
                assert.equal(value.structuredContent.data[0].product_name, null);
                assert.deepEqual(calls, ['/oauth/introspect', route(target)]);
                replies.clear();
                allowed = scopes;
            });
            await t.test('Register aliases agree on the upstream query and conflicting values stop early', async () => {
                for (const [name, legacy] of Object.entries({ order_list: 'cashboxID', report_vat: 'cashRegisterID',
                    report_sales_breakdown: 'cashRegisterID', timeline_sales: 'cashbox_id' })) {
                    const args = core[name][0];
                    await simulate(name, { ...args, [legacy]: 2 });
                    const native = [...calls];
                    assert.equal(native.length, 2, name);
                    assert.match(native[1], /(?:cash_register_id|cashbox_id)=2/);
                    await simulate(name, { ...args, cash_register_id: 2 });
                    assert.deepEqual(calls, native, name);
                    const result = await simulate(name, { ...args, [legacy]: 1, cash_register_id: 2 });
                    assert.ok(result.isError, name);
                    assert.deepEqual(calls, ['/oauth/introspect'], name);
                }
            });
        }
        for (const [label, cases] of [['12 core reads', core], ['5 analytical reads', analytics]]) {
            await t.test(label, async group => {
                for (const [tool, [args, reads, expected]] of Object.entries(cases)) {
                    await group.test(tool, async () => {
                        calls.length = 0;
                        replies.clear();
                        for (const [path, query, payload] of reads) {
                            const api = new URL('/api/partner/v1' + path, issuer);
                            api.search = new URLSearchParams({ ...query, shop_id: shopId }).toString();
                            replies.set(route(api), payload);
                        }
                        const response = await rpc(url, protocol, 'tools/call', { name: tool, arguments: args },
                            { Authorization: 'Bearer ' + token });
                        assert.equal(response.status, 200);
                        const { result, error } = await response.json();
                        assert.equal(error, undefined);
                        assert.equal(calls[0], '/oauth/introspect');
                        assert.deepEqual(calls.slice(1).sort(), [...replies.keys()].sort());
                        assert.ok(result?.structuredContent && !result.isError);
                        assert.doesNotMatch(JSON.stringify(result), /token_ref/);
                        if (!full || tool in analytics) assert.doesNotMatch(JSON.stringify(result),
                            /private|idcompteclient|buyingPrice|buying_price|expected_quantity|order_create/);
                        if (full && tool === 'product_list') assert.equal(result.structuredContent.data[0].buying_price,undefined);
                        assert.partialDeepStrictEqual(result.structuredContent, expected);
                        const table = tool === 'data_list_pending_orders';
                        assert.deepEqual(JSON.parse(result.content[0].text),
                            table ? result.structuredContent.data : result.structuredContent);
                    });
                }
            });
        }
    });
}
