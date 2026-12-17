import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import express from 'express';
import { mountBuyerOAuth } from '../build/buyer/oauth.js';
import { assertBuyerGuide, buyerPath, protocols, start, rpc } from './buyer-http.mjs';

const issuer = 'https://kash.click/oauth/buyer';
const resource = 'https://mcp.kash.click/mcp/buyer';
const metadata = '/.well-known/oauth-protected-resource/mcp/buyer';
const connection = 'buyer_get_connection';
const list = 'list_my_orders', detail = 'get_my_order';
const read = 'buyer.orders.read', cart = 'buyer.cart.prepare';
const secret = prefix => prefix + randomBytes(32).toString('hex');
const service = secret('kbsvc_'), bearer = secret('kba_');
const headers = { Authorization: 'Bearer ' + bearer };
const call = (url, version, args = {}, credentials = headers) =>
    rpc(url, version, 'tools/call', { name: connection, arguments: args }, credentials);

async function fixture(t) {
    const trace = { checks: [], public: [], redirected: 0 };
    const now = Math.floor(Date.now() / 1000);
    trace.claims = { active: true, aud: resource, iss: issuer, client_id: 'https://chatgpt.com/oauth/client.json', scope: read, exp: now + 500 };
    trace.shop = { shop_id: '123', shop_name: 'Bistrot', city: 'Lyon', authorization_expires_at: now + 86400 };
    const mock = createServer(async (req, res) => {
        let payload = '';
        for await (const chunk of req) payload += chunk;
        res.setHeader('content-type', 'application/json');
        if (req.url === '/shop-directory-feed.php') {
            trace.public.push({ auth: !!req.headers.authorization, cookie: !!req.headers.cookie, payload });
            return res.end(JSON.stringify({ version: 1, partial: false, valid_for_ms: 15000, shops: [] }));
        }
        if (!['/oauth/buyer/introspect', '/api/buyer/orders', '/api/buyer/cart'].includes(req.url)) { trace.redirected++; res.writeHead(404); return res.end(); }
        const form = Object.fromEntries(new URLSearchParams(payload));
        trace.checks.push({ method: req.method, service: req.headers.authorization === 'Bearer ' + service,
            cookie: !!req.headers.cookie, fields: Object.keys(form).sort(), resource: form.resource, token: form.token === bearer });
        if (trace.reply) return trace.reply(res, req.url, form);
        const data = form.operation === connection ? { ...trace.claims, ...trace.shop } : trace.claims;
        res.end(JSON.stringify(data));
    });
    mock.listen(0, '127.0.0.1');
    await once(mock, 'listening');
    t.after(() => { mock.closeAllConnections(); mock.close(); });
    const origin = 'http://127.0.0.1:' + mock.address().port;
    const buyer = await start(t, 'buyer', port => ({
        NODE_ENV: 'test', MCP_BUYER_PORT: port, MCP_BUYER_DIRECTORY_ORIGIN: origin,
        MCP_BUYER_OAUTH_ENABLED: '1', MCP_BUYER_OAUTH_SERVICE_TOKEN: service, MCP_BUYER_OAUTH_TEST_ORIGIN: origin,
    }));
    return { trace, ...buyer, url: buyer.base + buyerPath };
}

test('buyer discovery, public tools and directory remain anonymous while the connection requires OAuth', async t => {
    const { trace, base, url } = await fixture(t);
    const document = await fetch(base + metadata);
    assert.equal(document.status, 200);
    const descriptor = await document.json();
    assert.equal(descriptor.resource, resource);
    assert.deepEqual(descriptor.authorization_servers, [issuer]);
    assert.deepEqual(descriptor.scopes_supported, [read, cart]);
    assert.deepEqual(descriptor.bearer_methods_supported, ['header']);
    for (const route of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp',
        '/.well-known/oauth-protected-resource/mcp/partner', '/oauth/buyer/introspect', '/mcp']) {
        assert.equal((await fetch(base + route)).status, 404);
    }
    for (const version of protocols) {
        const tools = (await (await rpc(url, version, 'tools/list')).json()).result.tools;
        assert.equal(tools.length, 13);
        await assertBuyerGuide(url, version, tools, true);
        const invalidGuide = await rpc(url, version, 'resources/read', { uri: 'kash://guide/start' }, { Authorization: 'Bearer invalid' });
        assert.equal(invalidGuide.status, 401);
        for (const tool of tools) {
            const expected = tool.name === connection ? [{ type: 'oauth2', scopes: [] }]
                : tool.name === 'reorder_to_cart' ? [{ type: 'oauth2', scopes: [read, cart] }]
                : ['prepare_cart', 'get_cart', 'update_cart', 'get_checkout_link'].includes(tool.name) ? [{ type: 'oauth2', scopes: [cart] }]
                : [list, detail].includes(tool.name) ? [{ type: 'oauth2', scopes: [read] }] : [{ type: 'noauth' }];
            assert.deepEqual(tool.securitySchemes, expected);
            assert.deepEqual(tool._meta.securitySchemes, expected);
        }
        const discovery = await rpc(url, version, 'tools/call', { name: 'buyer_get_capabilities', arguments: {} });
        const features = (await discovery.json()).result.structuredContent.features;
        assert.ok([connection, list, detail, 'prepare_cart', 'get_cart', 'update_cart', 'reorder_to_cart', 'get_checkout_link'].every(tool => features.includes(tool)));
        const lookup = await rpc(url, version, 'tools/call', { name: 'search_shops', arguments: {} });
        assert.equal((await lookup.json()).result.structuredContent.total, 0);
        const missing = await call(url, version, { for_action: 'prepare_cart' }, {});
        assert.equal(missing.status, 401);
        const challenge = missing.headers.get('www-authenticate');
        assert.ok(challenge.includes('resource_metadata="https://mcp.kash.click' + metadata + '"'));
        assert.ok(challenge.includes('scope="' + cart + '"') && !challenge.includes(read));
        assert.match(challenge, /error_description=/);
        const result = (await missing.json()).result;
        assert.equal(result.isError, true);
        assert.deepEqual(result._meta['mcp/www_authenticate'], [challenge]);
        for (const prefix of ['mcp2_', 'kmp_test_', 'kbc_', 'kbr_', 'kbsvc_']) {
            const wrong = await call(url, version, {}, { Authorization: 'Bearer ' + secret(prefix) });
            assert.equal(wrong.status, 401);
        }
        assert.equal((await call(url, version, { customer_id: '4' })).status, 400);
        assert.equal((await call(url, version, { for_action: 'sales.read' })).status, 400);
        assert.equal((await call(url + '?shop_id=123', version)).status, 403);
        assert.equal((await call(url, version, {}, { ...headers, 'x-shop-id': '42' })).status, 403);
    }
    assert.equal(trace.checks.length, 0);
    assert.deepEqual(trace.public, [{ auth: false, cookie: false, payload: '' }]);
});

test('order tools require the read scope, use one private POST and reject unexpected fields', async t => {
    const { trace, url } = await fixture(t);
    const version = protocols[0];
    const run = (name, args, auth = headers) => rpc(url, version, 'tools/call', { name, arguments: args }, auth);
    const order_ref = 'wo_' + 'X'.repeat(65);
    const order = { order_ref, order_number: '5', created_at_local: '2026-03-05T13:15:00',
        status: 'pending', delivery_method: 'takeaway', total: '12.30' };
    const page = { shop_name: 'Bistrot', city: 'Lyon', currency: 'EUR', next_cursor: null };
    const valid = { ...trace.claims, shop_id: '123', data: { ...page, orders: [order] } };
    for (const [name, args] of [[list, {}], [detail, { order_ref }]]) {
        const denied = await run(name, args, {});
        assert.equal(denied.status, 401);
        assert.match(denied.headers.get('www-authenticate'), /scope="buyer.orders.read"/);
        assert.deepEqual((await denied.json()).result._meta['mcp/www_authenticate'], [denied.headers.get('www-authenticate')]);
    }
    for (const [name, args] of [[list, { customer_id: '12' }], [list, { limit: 21 }], [list, { cursor: '123' }],
        [list, { order_ref }], [detail, { order_ref: '5' }], [detail, { order_ref, id: 5 }]]) {
        assert.equal((await run(name, args)).status, 400);
    }
    assert.equal(trace.checks.length, 0);
    let path, operation;
    trace.reply = (res, route, form) => {
        path = route;
        operation = form.operation;
        res.end(JSON.stringify(valid));
    };
    const ok = await run(list, { shop_id: '123', limit: 1 }, { ...headers, cookie: 'ignored=1' });
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get('cache-control'), /no-store/);
    assert.deepEqual((await ok.json()).result.structuredContent, { shop_id: '123', ...valid.data });
    assert.equal(path, '/api/buyer/orders');
    assert.equal(operation, list);
    assert.deepEqual(trace.checks, [{ method: 'POST', service: true, cookie: false, token: true, resource,
        fields: ['limit', 'operation', 'resource', 'shop_id', 'token'] }]);
    assert.equal((await run(list, { shop_id: '124' })).status, 403);
    for (const [status, patch] of [[401, { exp: 1 }], [403, { scope: cart }], [503, { aud: issuer }],
        [503, { data: { ...valid.data, email: 'private' } }],
        [503, { data: { ...page, orders: [{ ...order, note: 'private' }] } }]]) {
        trace.reply = res => res.end(JSON.stringify({ ...valid, ...patch }));
        const response = await run(list, {});
        assert.equal(response.status, status);
        assert.doesNotMatch(await response.text(), /private|Bistrot/);
    }
    const data = { ...page, order, items: [], other_lines_omitted: false };
    trace.reply = res => res.end(JSON.stringify({ ...valid, data }));
    assert.deepEqual((await (await run(detail, { order_ref })).json()).result.structuredContent, { shop_id: '123', ...data });
    assert.equal((await run(detail, { order_ref: order_ref + 'x' })).status, 503);
    for (const [code, error] of [[404, 'order_unavailable'], [400, 'invalid_cursor']]) {
        trace.reply = res => { res.writeHead(code); res.end(JSON.stringify({ error })); };
        const reply = (await (await run(detail, { order_ref })).json()).result;
        assert.equal(reply.isError, true);
        assert.equal(reply.structuredContent, undefined);
    }
    assert.equal(trace.public.length, 0);
});

test('only a valid and authorized MCP call can prepare a private cart and responses fail closed', async t => {
    const { trace, url } = await fixture(t);
    const version = protocols[0];
    const run = (name, args, auth = headers) => rpc(url, version, 'tools/call', { name, arguments: args }, auth);
    const item = { product_id: '14', quantity: 2, option_ids: ['51'] };
    const prepare = { shop_id: '123', lines: [item], request_id: 'prepare-0001' };
    const cart_ref = 'bc_' + 'e'.repeat(32);
    const repeat = { request_id: 'reorder-0001', order_ref: 'wo_' + 'Y'.repeat(70) };
    const missing = await run('reorder_to_cart', repeat, {});
    assert.equal(missing.status, 401);
    assert.ok(missing.headers.get('www-authenticate').includes('scope="' + read + ' ' + cart + '"'));
    for (const bad of [{ lines: [] }, { price: 4 }, { customer_id: '1' }, { request_id: '' }, { context: 'delivery' },
        { lines: [{ ...item, quantity: -1 }] }, { lines: [{ ...item, option_ids: ['1', '1'] }] },
        { lines: [{ ...item, unit_price: '1.00' }] }]) {
        assert.equal((await run('prepare_cart', { ...prepare, ...bad })).status, 400);
    }
    assert.equal((await run('update_cart', { cart_ref, lines: [] })).status, 400);
    assert.equal(trace.checks.length, 0);
    assert.equal((await run('prepare_cart', prepare)).status, 403);
    trace.claims.scope = cart;
    assert.equal((await run('reorder_to_cart', repeat)).status, 403);
    assert.ok(trace.checks.every(c => c.fields.length === 2));
    const data = { shop_name: 'Bistrot', city: 'Lyon', context: 'takeaway', open_now: true, currency: 'EUR',
        cart_ref, version: 1, expires_at: trace.claims.exp, estimated_total: '18.50', status: 'ready',
        issues: [], total_changed: null, replayed: false, other_lines_omitted: false,
        lines: [{ ...item, name: 'Tarte', option_labels: ['Fraise'], price_changed: null, label_changed: null, line_total: '18.50' }] };
    const good = { ...trace.claims, shop_id: '123', data };
    const sent = [];
    let reply = good, code = 200;
    trace.reply = (res, path, form) => {
        if (path === '/oauth/buyer/introspect') return res.end(JSON.stringify(trace.claims));
        sent.push({ operation: form.operation, lines: form.lines, path });
        res.writeHead(code);
        res.end(JSON.stringify(reply));
    };
    const prepared = (await (await run('prepare_cart', prepare, { ...headers, cookie: 'ignored=1' })).json()).result;
    assert.equal(prepared.structuredContent.estimated_total, '18.50');
    assert.equal(prepared.structuredContent.stock_reserved, false);
    assert.equal(prepared.structuredContent.order_placed, false);
    assert.deepEqual(sent, [{ operation: 'prepare_cart', lines: JSON.stringify([item]), path: '/api/buyer/cart' }]);
    const maximum = Array.from({ length: 20 }, (_, i) => ({
        product_id: String(100 + i), quantity: 1, option_ids: ['1', '2', '3', '4', '5'],
    }));
    for (const protocol of protocols) {
        const full = await rpc(url, protocol, 'tools/call', { name: 'prepare_cart', arguments: { ...prepare, lines: maximum } }, headers);
        assert.equal(full.status, 200);
        assert.equal(JSON.parse(sent.at(-1).lines).length, 20);
    }
    assert.equal(sent.length, 3);
    // A JSON-RPC notification cannot be used to write without an accepted request.
    const notification = await fetch(url, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', method: 'tools/call', params: { name: 'prepare_cart', arguments: prepare } }) });
    assert.equal(notification.status, 400);
    assert.equal(sent.length, 3);
    for (const invalid of [{ ...good, scope: read }, { ...good, shop_id: '42' }, { ...good, aud: issuer }, { active: false },
        { ...good, data: { ...data, note: 'SECRET' } }, { ...good, data: { ...data, cart_ref: 'bc_' + 'a'.repeat(32) } }]) {
        reply = invalid;
        const answer = (await (await run('get_cart', { cart_ref, shop_id: '123' })).json()).result;
        assert.equal(answer.isError, true);
        assert.doesNotMatch(JSON.stringify(answer), /SECRET|Bistrot|18.50/);
    }
    code = 409;
    reply = { error: 'version_conflict' };
    const conflict = (await (await run('update_cart', { cart_ref, version: 1, lines: [] })).json()).result;
    assert.equal(conflict.isError, true);
    assert.match(conflict.content[0].text, /Relisez/);
    assert.ok(trace.checks.every(c => c.token && c.service && c.resource === resource && !c.cookie));
    assert.equal(trace.public.length, 0);
});

test('checkout links require the reviewed cart and stay on the authenticated managed shop', async t => {
    const { trace, url } = await fixture(t);
    const args = { cart_ref: 'bc_' + 'c'.repeat(32), version: 3 };
    const callLink = (input, auth = headers) => rpc(url, protocols[0], 'tools/call',
        { name: 'get_checkout_link', arguments: input }, auth);
    assert.equal((await callLink(args, {})).status, 401);
    assert.equal((await callLink({ ...args, return_url: 'https://other.example' })).status, 400);
    assert.equal((await callLink({ cart_ref: args.cart_ref })).status, 400);
    assert.equal((await callLink(args)).status, 403);
    trace.claims.scope = cart;
    const link = { ...args, expires_at: trace.claims.exp, estimated_total: '12.30', currency: 'EUR',
        shop_name: 'Bistrot', checkout_url: 'https://123.b.enregistreuse.fr/?buyer_cart=1#bch_' + 'a'.repeat(64) };
    let data = link, operation;
    trace.reply = (res, path, form) => {
        if (path === '/oauth/buyer/introspect') return res.end(JSON.stringify(trace.claims));
        operation = form.operation;
        res.end(JSON.stringify({ ...trace.claims, shop_id: '123', data }));
    };
    const response = (await (await callLink(args)).json()).result.structuredContent;
    assert.equal(operation, 'get_checkout_link');
    assert.equal(response.checkout_url, link.checkout_url);
    assert.equal(response.order_placed, false);
    for (const patch of [{ version: 4 }, { cart_ref: 'bc_' + 'b'.repeat(32) }, { expires_at: 1 },
        { checkout_url: link.checkout_url.replace('123.', '456.') }, { checkout_url: link.checkout_url.replace('.fr/', '.fr.invalid/') },
        { checkout_url: link.checkout_url.replace('#', '&key=') }, { customer_id: 'private' }]) {
        data = { ...link, ...patch };
        const answer = (await (await callLink(args)).json()).result;
        assert.equal(answer.isError, true);
        assert.doesNotMatch(JSON.stringify(answer), /bch_|private|Bistrot/);
    }
});

test('one live check per credential, least privilege and no bearer in shared feeds', async t => {
    const { trace, url } = await fixture(t);
    for (const version of protocols) {
        const attempted = trace.checks.length;
        const publicResult = await rpc(url, version, 'tools/call', { name: 'search_shops', arguments: {} },
            { ...headers, cookie: 'ignored=1' });
        assert.equal(publicResult.status, 200);
        assert.deepEqual(trace.checks.at(-1).fields, ['resource', 'token']);
        const ok = await call(url, version, { shop_id: '123', for_action: 'read_online_orders' }, { ...headers, cookie: 'ignored=1' });
        assert.equal(ok.status, 200);
        assert.match(ok.headers.get('cache-control'), /no-store/);
        const data = await ok.json();
        const info = data.result.structuredContent;
        assert.deepEqual(info, { shop_id: '123', shop_name: 'Bistrot', city: 'Lyon', granted_scopes: [read],
            authorization_expires_at: new Date(trace.shop.authorization_expires_at * 1000).toISOString(),
            manage_url: 'https://kash.click/consumer-login.php?shop_id=123' });
        assert.ok(!JSON.stringify(data).includes(bearer) && !JSON.stringify(data).includes(service));
        assert.deepEqual(trace.checks.at(-1).fields, ['for_action', 'operation', 'resource', 'shop_id', 'token']);
        const denied = await call(url, version, { for_action: 'prepare_cart' });
        assert.equal(denied.status, 403);
        assert.match(denied.headers.get('www-authenticate'), /insufficient_scope/);
        assert.ok(!JSON.stringify(await denied.json()).includes('Bistrot'));
        const other = await call(url, version, { shop_id: '124' });
        assert.equal(other.status, 403);
        assert.ok(!JSON.stringify(await other.json()).includes('Bistrot'));
        trace.reply = res => res.end('{"active":false}');
        assert.equal((await call(url, version)).status, 401);
        trace.reply = undefined;
        assert.equal(trace.checks.length, attempted + 5);
    }
    assert.ok(trace.checks.every(check => check.method === 'POST' && check.service && check.token
        && check.resource === resource && !check.cookie));
    assert.deepEqual(trace.public, [{ auth: false, cookie: false, payload: '' }]);
});

test('unexpected issuer responses, redirects, expired tokens and outages fail closed without leaking data', async t => {
    const { trace, url } = await fixture(t);
    const version = protocols[0];
    const valid = { ...trace.claims, ...trace.shop };
    for (const [status, patch] of [[401, { exp: 1 }], [503, { aud: 'https://mcp.kash.click/mcp' }],
        [503, { iss: 'https://kash.click' }], [503, { scope: 'sales.read' }], [503, { customer_id: 'internal' }],
        [503, { client_id: 'unexpected' }], [503, { scope: read + ' ' + read }]]) {
        trace.reply = res => res.end(JSON.stringify({ ...valid, ...patch }));
        assert.equal((await call(url, version)).status, status);
    }
    for (const reply of [
        res => { res.writeHead(307, { location: '/elsewhere' }); res.end(); },
        res => { res.writeHead(401); res.end(JSON.stringify({ error: 'invalid_client' })); },
        res => res.end('incomplete'), res => res.end('x'.repeat(5000)),
    ]) {
        trace.reply = reply;
        const response = await call(url, version);
        assert.equal(response.status, 503);
        assert.deepEqual(await response.json(), { error: 'temporarily_unavailable' });
        assert.equal(response.headers.has('www-authenticate'), false);
    }
    assert.equal(trace.redirected, 0);
    assert.equal((await rpc(url, version, 'tools/list')).status, 200);
});

test('slow authorization checks have a fixed number of slots and leave public tools available', async t => {
    const { trace, url } = await fixture(t);
    const held = [];
    const waiting = Promise.withResolvers();
    trace.reply = res => {
        held.push(res);
        if (held.length === 8) waiting.resolve();
    };
    const requests = Array.from({ length: 8 }, () => call(url, protocols[0]));
    try {
        await Promise.race([waiting.promise, Promise.race(requests).then(() => assert.fail('Unexpected early response'))]);
        const busy = await call(url, protocols[0]);
        assert.equal(busy.status, 429);
        assert.equal(busy.headers.get('retry-after'), '1');
        assert.equal((await rpc(url, protocols[0], 'tools/list')).status, 200);
        assert.equal(trace.checks.length, 8);
    } finally {
        for (const response of held) response.end('{"active":false}');
        await Promise.allSettled(requests);
    }
    trace.reply = undefined;
    assert.equal((await call(url, protocols[0])).status, 200);
});

test('buyer service only accepts a dedicated credential and the pinned issuer', () => {
    for (const config of [{}, { MCP_BUYER_OAUTH_SERVICE_TOKEN: secret('mcp2_') },
        { MCP_BUYER_OAUTH_SERVICE_TOKEN: service, MCP_BUYER_OAUTH_TEST_ORIGIN: 'http://127.0.0.1:8080' },
        { NODE_ENV: 'test', MCP_BUYER_OAUTH_SERVICE_TOKEN: service, MCP_BUYER_OAUTH_TEST_ORIGIN: 'https://example.test' }]) {
        assert.throws(() => mountBuyerOAuth(express(), { MCP_BUYER_OAUTH_ENABLED: '1', ...config }), /Invalid buyer OAuth configuration/);
    }
});
