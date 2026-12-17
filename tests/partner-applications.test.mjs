import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import express from 'express';

const prefix = '/api/partner/v1';
const token = 'kptest_' + 'a'.repeat(80);
const checkpoint = 'checkpoint.' + 'b'.repeat(43);
const subscriptionId = 'c'.repeat(32);
const signingSecret = 'd'.repeat(64);
const externalReference = 'order/Été?x=1';
const subscription = {
    id: subscriptionId, url: 'https://publisher.example/webhooks/kash', environment: 'test',
    events: ['order.validated', 'order.cancelled', 'order.ready', 'order.paid'],
    active: true, last_delivery_status: 'simulated', failed_deliveries: 0,
};

test('Partner STDIO exposes the ten HTTP operations with the application token and scoped shop', async (t) => {
    const app = express();
    app.use(express.json());
    const requests = [];
    const queue = [];
    app.use((req, res) => {
        requests.push({
            method: req.method, path: req.path, query: { ...req.query },
            body: req.is('application/json') ? req.body : undefined,
            auth: req.get('Authorization'), key: req.get('Idempotency-Key'),
            tokenRef: req.get('X-Kash-Mcp-Token-Ref'),
        });
        const reply = queue.shift();
        if (!reply) return res.sendStatus(500);
        res.status(reply.status).set(reply.headers).json(reply.payload);
    });
    const upstream = app.listen(0, '127.0.0.1');
    await once(upstream, 'listening');
    t.after(() => new Promise((resolve) => {
        upstream.close(resolve);
        upstream.closeAllConnections();
    }));

    const rejectApiKeyStartup = `
        import { registerHooks } from 'node:module';
        registerHooks({ load(url, context, nextLoad) {
            if (url.endsWith('/build/stdioApiKey.js') || url.endsWith('/build/context.js')) {
                throw new Error('Partner STDIO loaded API-key dependencies.');
            }
            return nextLoad(url, context);
        } });
    `;
    const client = new Client({ name: 'partner-application-test', version: '1.0.0' });
    const transport = new StdioClientTransport({
        command: process.execPath,
        args: ['--import', 'data:text/javascript,' + encodeURIComponent(rejectApiKeyStartup),
            'build/cli.js', '--env=tests/no-dotenv-for-partner-test'],
        env: {
            KASH_PARTNER_OAUTH_ACCESS_TOKEN: token,
            KASH_PARTNER_OAUTH_SHOP_ID: '41',
            KASH_PARTNER_OAUTH_ISSUER: 'http://127.0.0.1:' + upstream.address().port,
            API_BASE: 'http://127.0.0.1:1',
            SHOPID: '99',
        },
        stderr: 'pipe',
    });
    let startupErrors = '';
    transport.stderr?.on('data', (chunk) => { startupErrors = (startupErrors + chunk).slice(-4096); });
    t.after(() => client.close());
    try {
        await client.connect(transport);
        assert.equal(client.getServerVersion().version, (await import('../package.json', { with: { type: 'json' } })).default.version);
    } catch (error) {
        throw new Error(`Partner STDIO failed to initialize.${startupErrors ? '\n' + startupErrors.trimEnd() : ''}`, { cause: error });
    }

    const expectedScopes = {
        partner_list_products: 'catalog.read',
        partner_get_sales_summary: 'sales.summary.read',
        partner_create_draft_order: 'orders.drafts.create',
        partner_list_draft_orders: 'orders.drafts.read',
        partner_get_draft_order: 'orders.drafts.read',
        partner_find_draft_order: 'orders.drafts.read',
        partner_list_draft_order_changes: 'orders.drafts.read',
        partner_list_order_webhook_subscriptions: 'orders.drafts.events.subscribe',
        partner_subscribe_order_webhooks: 'orders.drafts.events.subscribe',
        partner_unsubscribe_order_webhooks: 'orders.drafts.events.subscribe',
    };
    const { tools } = await client.listTools();
    assert.deepEqual(Object.fromEntries(tools.map((tool) => [
        tool.name, tool._meta.securitySchemes[0].scopes[0],
    ])), expectedScopes);
    assert.equal(tools.find(({ name }) => name === 'partner_list_draft_order_changes').annotations.readOnlyHint, true);
    assert.equal(tools.find(({ name }) => name === 'partner_unsubscribe_order_webhooks').annotations.destructiveHint, true);

    const call = (name, args) => client.callTool({ name: 'partner_' + name, arguments: args });
    async function check({
        tool, args = {}, method = 'GET', path, query = {}, body, key, status = 200, headers = {}, payload, expected = payload,
    }) {
        queue.push({ status, headers, payload });
        const result = await call(tool, args);
        assert.ok(!result.isError, JSON.stringify(result));
        assert.deepEqual(result.structuredContent, expected);
        assert.deepEqual(requests.at(-1), {
            method, path: prefix + path, query: { shop_id: '41', ...query }, body, key,
            auth: 'Bearer ' + token, tokenRef: undefined,
        });
        assert.equal(queue.length, 0);
        return result;
    }
    const money = {
        gross_sales_amount: '23.42', refund_amount: '0.00', net_sales_amount: '23.42', sale_count: 1, refund_count: 0,
    };
    await check({
        tool: 'list_products', args: { id: '4', department_id: 0, limit: 1 }, path: '/products',
        query: { id: '4', department_id: '0', limit: '1' },
        payload: { data: [{
            id: 4, department_id: 0, vat_id: 1, unit_id: 0, name: 'Coffee', short_name: 'Coffee',
            barcode: '', price: '23.42', stock_quantity: '4.00', currency: 'EUR', unavailable: false, shop_hidden: false,
        }], pagination: { next_cursor: null } },
    });
    await check({
        tool: 'get_sales_summary', path: '/reports/sales-summary',
        payload: { data: {
            currency: 'EUR', timezone: 'Europe/Paris',
            period: { from: '2026-12-01', to: '2026-12-02', start_at: '2026-12-01T01:00:00+01:00',
                end_at_exclusive: '2026-12-03T01:00:00+01:00' },
            business_day: { opening_time: '01:00:00', date_field: 'datevaleur' }, totals: money,
            measured_at: '2026-12-03T08:00:00+00:00', environment: 'test',
        } },
    });
    await check({
        tool: 'list_draft_order_changes', path: '/orders/drafts/changes',
        payload: { data: [], pagination: { next_cursor: checkpoint, has_more: false } },
    });
    await check({
        tool: 'list_draft_orders', path: '/orders/drafts', args: { state: 'cancelled', cursor: checkpoint, limit: 50 },
        query: { state: 'cancelled', cursor: checkpoint, limit: '50' },
        payload: { data: [], pagination: { next_cursor: checkpoint } },
    });
    await check({
        tool: 'list_draft_order_changes', path: '/orders/drafts/changes', args: { cursor: checkpoint, limit: 200 },
        query: { cursor: checkpoint, limit: '200' },
        payload: { data: [{
            id: 'e'.repeat(64), type: 'order.ready', sequence: '9007199254740993',
            occurred_at: '2026-12-05T13:00:00+00:00', data: { id: '123', external_id: externalReference, preparation_status: 'ready' },
        }], pagination: { next_cursor: checkpoint, has_more: true } },
    });
    const order = { id: '123', external_id: externalReference, state: 'open' };
    const body = { external_id: externalReference, items: [{ product_id: '4', quantity: '0.123' }] };
    for (const replayed of [false, true]) {
        await check({
            tool: 'create_draft_order', path: '/orders/drafts', method: 'POST', key: 'test-draft-key',
            args: { ...body, idempotency_key: 'test-draft-key' }, body,
            status: replayed ? 200 : 201, headers: replayed ? { 'Idempotency-Replayed': 'true' } : {},
            payload: { data: order }, expected: { data: order, replayed },
        });
    }
    await check({
        tool: 'get_draft_order', path: '/orders/drafts/123', args: { id: '123' }, payload: { data: order },
    });
    await check({
        tool: 'find_draft_order', path: '/orders/drafts/by-external-reference', args: { external_id: externalReference },
        query: { external_id: externalReference },
        payload: { data: { id: null, external_id: externalReference, state: 'unconfirmed' } },
    });
    const url = subscription.url;
    const subscribed = await check({
        tool: 'subscribe_order_webhooks', path: '/webhook-subscriptions', method: 'POST',
        args: { url, confirm: true }, body: { url }, payload: { data: { ...subscription, signing_secret: signingSecret } },
        expected: { data: subscription },
    });
    assert.ok(!JSON.stringify(subscribed).includes(signingSecret));
    await check({
        tool: 'list_order_webhook_subscriptions', path: '/webhook-subscriptions', payload: { data: [subscription] },
    });
    await check({
        tool: 'unsubscribe_order_webhooks', path: '/webhook-subscriptions/' + subscriptionId, method: 'DELETE',
        args: { id: subscriptionId, confirm: true }, payload: { data: { id: subscriptionId, active: false } },
    });

    for (const [tool, args, status, code] of [
        ['list_draft_order_changes', { cursor: checkpoint }, 410, 'cursor_expired'],
        ['get_sales_summary', {}, 410, 'sales_share_expired'],
        ['create_draft_order', { ...body, idempotency_key: 'test-draft-key' }, 409, 'draft_outcome_unknown'],
        ['subscribe_order_webhooks', { url, confirm: true }, 409, 'webhook_already_subscribed'],
        ['list_order_webhook_subscriptions', {}, 403, 'insufficient_scope'],
        ['list_draft_orders', {}, 401, 'invalid_credentials'],
    ]) {
        queue.push({ status, headers: {}, payload: { error: { code, message: 'untrusted upstream message' } } });
        const failure = await call(tool, args);
        assert.equal(failure.isError, true);
        assert.equal(failure._meta['kash.click/error'].code, code);
        assert.ok(!JSON.stringify(failure).includes('untrusted upstream message'));
    }

    const before = requests.length;
    for (const [tool, args] of [
        ['list_draft_orders', { limit: 51 }],
        ['list_draft_orders', { shop_id: '42' }],
        ['get_sales_summary', { from: '2026-12-01' }],
        ['get_draft_order', { id: '../changes' }],
        ['subscribe_order_webhooks', { url }],
        ['subscribe_order_webhooks', { url: url + '?token=secret', confirm: true }],
        ['unsubscribe_order_webhooks', { id: subscriptionId, confirm: false }],
    ]) {
        await call(tool, args).then(
            (result) => assert.equal(result.isError, true),
            (error) => assert.equal(error.code, -32602),
        );
    }
    assert.equal(requests.length, before);
    assert.equal(queue.length, 0);
});
