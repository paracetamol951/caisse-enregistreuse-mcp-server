import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import { guideInstructions, guidePages } from '../src/resources/guide.ts';
import { mountKashOAuthMcp } from '../src/support/kashOAuthMcp.ts';

for (const version of ['2025-11-25', '2026-07-28']) {
    test('Public guides and OAuth boundary over ' + version, async t => {
        const original = process.env;
        process.env = { ...original, MCP_KASH_MERCHANT_CATALOG: 'full', MCP_KASH_IMPORT_TRIAL: '' };
        t.after(() => { process.env = original; });
        process.env.MCP_KASH_OAUTH_ISSUER = 'https://issuer.example';
        process.env.MCP_KASH_OAUTH_RESOURCE = 'https://mcp.example/mcp';
        process.env.MCP_KASH_OAUTH_SERVICE_TOKEN = 's'.repeat(64);
        const localFetch = globalThis.fetch;
        const upstream = t.mock.method(globalThis, 'fetch', () => { throw Error('Unexpected upstream request'); });
        const warnings = t.mock.method(console, 'warn', () => {});
        const app = express();
        mountKashOAuthMcp(app);
        const http = app.listen(0, '127.0.0.1');
        t.after(() => http.close());
        await once(http, 'listening');
        const modern = version === '2026-07-28';
        for (const [path, profile, lang] of [
            ['/mcp', 'merchantOAuth', 'en'], ['/mcp', 'merchantOAuth', 'fr'], ['/mcp/partner', 'partner', 'fr'],
        ]) {
            process.env.MCP_LANG = lang;
            const url = 'http://127.0.0.1:' + http.address().port + path;
            function request(method, params = {}, headers = {}, batch) {
                return localFetch(url, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
                        'MCP-Protocol-Version': version,
                        ...(modern ? { 'Mcp-Method': method, 'Mcp-Name': params.uri ?? params.name ?? '' } : {}),
                        ...headers,
                    },
                    body: JSON.stringify(batch ?? { jsonrpc: '2.0', id: 1, method, params: modern ? {
                        ...params, _meta: {
                            'io.modelcontextprotocol/protocolVersion': version,
                            'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
                            'io.modelcontextprotocol/clientCapabilities': {},
                        },
                    } : params }),
                });
            }
            async function result(method, params) {
                const response = await request(method, params);
                assert.equal(response.status, 200, await response.clone().text());
                return (await response.json()).result;
            }
            const pages = guidePages(profile);
            const discovery = modern ? await result('server/discover') : await result('initialize', {
                protocolVersion: version, capabilities: {}, clientInfo: { name: 'guide-test', version: '1' },
            });
            assert.ok(discovery.capabilities.resources);
            assert.equal(discovery.instructions, guideInstructions(profile));
            assert.match(discovery.instructions, /kash:\/\/guide\/start/);
            assert.doesNotMatch(discovery.instructions, /buyer_get_connection|buyer_get_capabilities/);
            assert.deepEqual((await result('resources/list')).resources.map(r => r.uri), [
                ...pages.map(p => p.uri), ...(profile === 'merchantOAuth' ? ['ui://kash-click/merchant-dashboard-v1.html'] : []),
            ]);
            assert.deepEqual((await result('resources/templates/list')).resourceTemplates, []);
            const { uri, text, mimeType } = pages[0];
            assert.deepEqual((await result('resources/read', { uri })).contents, [{ uri, text, mimeType }]);
            if (profile === 'partner') {
                assert.match(text, /\/mcp_partner\//);
                assert.doesNotMatch(text, /shop_get_capabilities|mailbox|purchase_capabilities/);
                const draft = await result('resources/read', { uri: 'kash://guide/drafts' });
                assert.match(draft.contents[0].text, /idempotency_key/);
            } else {
                assert.match(text, /\/mcp\/#mcp-access/);
                assert.doesNotMatch(text, /partner_list_products|partner_create_draft_order/);
                assert.match(discovery.instructions, lang === 'fr' ? /Vérifier la boutique/ : /Start with shop/);
                const documented = [];
                for (const { uri, text, mimeType } of pages.slice(1)) {
                    const { contents } = await result('resources/read', { uri });
                    assert.deepEqual(contents, [{ uri, text, mimeType }], uri);
                    documented.push(...[...contents[0].text.matchAll(/\x60([a-z0-9_]+)\x60/g)].map(m => m[1]));
                }
                const { tools } = await result('tools/list');
                assert.equal(tools.length, 198);
                assert.deepEqual(documented.sort(), tools.map(t => t.name).sort());
            }
            async function denied(method, ...args) {
                const count = warnings.mock.callCount();
                const response = await request(method, ...args);
                assert.equal(response.status, 401, await response.clone().text());
                assert.match(response.headers.get('www-authenticate'), /^Bearer /);
                assert.equal(warnings.mock.callCount(), count + 1);
                assert.deepEqual(warnings.mock.calls.at(-1).arguments, ['Kash MCP 401', method]);
            }
            for (const uri of ['kash://guide/start?secret=private', 'kash://guide/unknown', 'kash://guide/shops', 'kash://guide/checkout', 'kash://customers/1']) {
                await denied('resources/read', { uri });
            }
            if (profile === 'partner') {
                const other = guidePages('merchantOAuth').find(p => !pages.some(q => q.uri === p.uri));
                assert.ok(other);
                await denied('resources/read', { uri: other.uri });
            }
            await denied('resources/read', { uri }, { Authorization: 'Bearer invalid-secret' });
            await denied('prompts/list');
            for (const name of ['data_list_products', 'order_create']) {
                await denied('tools/call', { name, arguments: { private: 'secret' } });
            }
            await denied('tools/call', {}, {}, [
                { jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri } },
                { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'order_create', arguments: {} } },
            ]);
        }
        assert.equal(upstream.mock.callCount(), 0);
    });
}
