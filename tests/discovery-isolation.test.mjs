import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';
import { mountKashOAuthMcp } from '../src/support/kashOAuthMcp.ts';

for (const version of ['2025-11-25', '2026-07-28']) {
    test('OAuth discovery isolates catalogs, grants and shops over ' + version, async t => {
        const issuer = 'https://issuer.example';
        const resource = 'https://mcp.example/mcp';
        const serviceToken = 's'.repeat(64);
        const first = 'mcp2_' + 'a'.repeat(80);
        const second = 'mcp2_' + 'b'.repeat(80);
        const partner = 'kmp_test_' + 'c'.repeat(80);
        const grants = new Map([
            [first, { shop_id: '71931', token_ref: 'd'.repeat(64), scope: 'catalog.read' }],
            [second, { shop_id: '71932', token_ref: 'e'.repeat(64), scope: 'sales.read' }],
            [partner, { shop_id: '71933', token_ref: 'f'.repeat(64), scope: 'catalog.read' }],
        ]);
        const env = {
            MCP_KASH_OAUTH_ISSUER: issuer,
            MCP_KASH_OAUTH_RESOURCE: resource,
            MCP_KASH_OAUTH_SERVICE_TOKEN: serviceToken,
        };
        for (const [name, value] of Object.entries(env)) {
            const previous = process.env[name];
            t.after(() => {
                if (previous === undefined) delete process.env[name];
                else process.env[name] = previous;
            });
            process.env[name] = value;
        }

        const localFetch = globalThis.fetch;
        const reads = [];
        t.mock.method(globalThis, 'fetch', async (input, options) => {
            const url = new URL(input);
            assert.equal(url.origin, issuer);
            const headers = new Headers(options.headers);
            assert.equal(headers.get('authorization'), 'Bearer ' + serviceToken);
            if (url.pathname === '/oauth/introspect' || url.pathname === '/oauth/partner/introspect') {
                const token = options.body.get('token');
                const grant = grants.get(token);
                if (!grant) return Response.json({ active: false });
                assert.equal(url.pathname, token === partner ? '/oauth/partner/introspect' : '/oauth/introspect');
                return Response.json({
                    active: true, iss: issuer, aud: token === partner ? resource + '/partner' : resource,
                    exp: Math.floor(Date.now() / 1000) + 3600, ...grant,
                });
            }
            assert.equal(url.pathname, '/api/partner/v1/products');
            const shop = url.searchParams.get('shop_id');
            reads.push([shop, headers.get('X-Kash-Mcp-Token-Ref')]);
            return Response.json({
                data: [{ id: 1, name: 'Private item ' + shop, short_name: 'Item', price: '1.00' }],
                pagination: { next_cursor: null },
            });
        });

        const app = express();
        mountKashOAuthMcp(app);
        const server = app.listen(0, '127.0.0.1');
        t.after(() => server.close());
        await once(server, 'listening');
        const base = 'http://127.0.0.1:' + server.address().port + '/mcp';
        let serial = 0;
        async function send(token, { publisher = false, call = false, status = 200 } = {}) {
            const method = call ? 'tools/call' : 'tools/list';
            const params = call ? { name: 'data_list_products', arguments: { limit: 1 } } : {};
            const id = 'request-' + ++serial;
            const headers = {
                'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
                'MCP-Protocol-Version': version,
            };
            if (token) headers.Authorization = 'Bearer ' + token;
            if (version === '2026-07-28') {
                headers['Mcp-Method'] = method;
                if (call) headers['Mcp-Name'] = params.name;
                params._meta = {
                    'io.modelcontextprotocol/protocolVersion': version,
                    'io.modelcontextprotocol/clientInfo': { name: 'discovery-test', version: '1' },
                    'io.modelcontextprotocol/clientCapabilities': {},
                };
            }
            const response = await localFetch(base + (publisher ? '/partner' : ''), {
                method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
            });
            const text = await response.text();
            assert.equal(response.status, status);
            if (call || status !== 200) assert.equal(response.headers.get('content-encoding'), null);
            for (const secret of [serviceToken, ...grants.keys(), ...Array.from(grants.values(), g => g.token_ref)]) {
                assert.ok(!text.includes(secret), 'credentials stay out of responses');
            }
            const body = JSON.parse(text);
            if (status === 401) {
                assert.match(response.headers.get('www-authenticate'), /invalid_token/);
                return;
            }
            assert.equal(body.id, id);
            assert.ok(body.result);
            return body.result;
        }

        // Cold requests from different callers must never share a response envelope.
        const [merchant, publisher, limited] = await Promise.all([
            send(first), send(partner, { publisher: true }), send(second),
        ]);
        assert.deepEqual(merchant, limited);
        for (const [catalog, allowed, excluded] of [
            [merchant, 'data_list_products', 'partner_list_products'],
            [publisher, 'partner_list_products', 'data_list_products'],
        ]) {
            const tools = new Map(catalog.tools.map(tool => [tool.name, tool]));
            assert.deepEqual(tools.get(allowed).securitySchemes, [{ type: 'oauth2', scopes: ['catalog.read'] }]);
            assert.ok(!tools.has(excluded));
        }
        const denied = await send(second, { call: true });
        assert.ok(denied.isError);
        assert.match(denied._meta['mcp/www_authenticate'][0], /insufficient_scope/);
        assert.deepEqual(reads, []);

        // Change the scope behind an existing token. Only tool descriptions can be reused.
        grants.get(second).scope = 'catalog.read';
        const tokens = [first, second, first];
        const results = await Promise.all(tokens.map(token => send(token, { call: true })));
        for (const [i, token] of tokens.entries()) {
            const title = 'Private item ' + grants.get(token).shop_id;
            assert.equal(results[i].structuredContent.items[0].title, title);
            assert.equal(JSON.parse(results[i].content[0].text).items[0].title, title);
        }
        assert.deepEqual(reads.sort(), tokens.map(token => {
            const { shop_id, token_ref } = grants.get(token);
            return [shop_id, token_ref];
        }).sort());
        assert.deepEqual(await send(), merchant);
        assert.deepEqual(await send(undefined, { publisher: true }), publisher);

        grants.get(first).exp = 1;
        grants.get(partner).active = false;
        await send(first, { status: 401 });
        await send(first, { call: true, status: 401 });
        await send(partner, { publisher: true, status: 401 });
        await send(second, { publisher: true, status: 401 });
        grants.get(second).aud = resource + '/partner';
        await send(second, { status: 401 });
        delete grants.get(second).aud;
        assert.deepEqual(await send(second), merchant);
        assert.equal(reads.length, 3);
    });
}
