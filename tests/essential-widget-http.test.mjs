import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import { mountKashEssentialMcp, mountKashOAuthMcp } from '../src/support/kashOAuthMcp.ts';
import { essentialWidgetHtml } from '../src/resources/essentialWidget.ts';
import { withEssentialWidget } from '../src/support/essentialWidgetResource.ts';
import { protocols, rpc } from './buyer-http.mjs';

const uri = 'ui://kash-essentiel/dashboard-v1.html';
const views = ['business_overview', 'product_performance', 'report_sales_breakdown', 'report_vat',
    'sales_compare', 'sales_patterns', 'sales_summary', 'stock_recommendations', 'timeline_sales'];
const service = 'test-service'.repeat(5);

test('Essentiel only binds local, read-only reports, never the merchant seller view', () => {
    for (const name of views) {
        const annotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
        for (const change of [{ readOnlyHint: false }, { destructiveHint: true }, { openWorldHint: true },
            { destructiveHint: undefined }, { openWorldHint: undefined }]) {
            assert.throws(() => withEssentialWidget({ name, annotations: { ...annotations, ...change } }), /read-only/);
        }
    }
    assert.doesNotMatch(essentialWidgetHtml, /sellerView|Ventes par vendeur|Sales by seller/);
    for (const title of ['Évolution par produit', 'Activité par jour et par heure', 'TVA par taux', 'Ventes et règlements']) {
        assert.ok(essentialWidgetHtml.includes(title), title);
    }
});

for (const version of protocols) {
    test('Kash Essentiel exposes one static widget without granting access to shop data over ' + version, async t => {
        const saved = process.env;
        t.after(() => { process.env = saved; });
        process.env = { MCP_LANG: 'fr', MCP_KASH_ESSENTIAL_SERVICE_TOKEN: service };
        const localFetch = globalThis.fetch;
        const upstream = t.mock.fn(() => { throw new Error('Unexpected upstream request'); });
        t.mock.method(globalThis, 'fetch', (input, init) => new URL(input).hostname === '127.0.0.1'
            ? localFetch(input, init) : upstream());
        t.mock.method(console, 'warn', () => {});

        async function listen(app) {
            const http = app.listen(0, '127.0.0.1');
            t.after(() => { http.close(); http.closeAllConnections(); });
            await once(http, 'listening');
            return 'http://127.0.0.1:' + http.address().port + '/mcp';
        }
        const app = express();
        mountKashEssentialMcp(app, undefined, 'https://issuer.example');
        const url = await listen(app);
        async function read(method, params, endpoint = url) {
            const response = await rpc(endpoint, version, method, params);
            assert.equal(response.status, 200);
            const { result, error } = await response.json();
            assert.ok(result, JSON.stringify(error));
            return result;
        }
        const discover = await read(version === protocols[0] ? 'initialize' : 'server/discover');
        assert.ok(discover.capabilities.resources);
        const { tools } = await read('tools/list');
        assert.equal(tools.length, 17);
        assert.deepEqual(tools.filter(tool => tool._meta.ui).map(tool => tool.name).sort(), views);
        for (const { name, _meta, securitySchemes } of tools) {
            assert.deepEqual(_meta.securitySchemes, securitySchemes);
            assert.equal(_meta['openai/outputTemplate'], views.includes(name) ? uri : undefined);
            if (views.includes(name)) {
                assert.deepEqual(_meta.ui, { resourceUri: uri, visibility: ['model'] });
                assert.deepEqual(securitySchemes, [{ type: 'oauth2',
                    scopes: [name === 'stock_recommendations' ? 'catalog.read' : 'reports.read'] }]);
            }
        }
        const { resources } = await read('resources/list');
        assert.deepEqual(resources.map(resource => resource.uri), [uri]);
        assert.equal(resources[0].mimeType, 'text/html;profile=mcp-app');
        assert.equal(resources[0].text, undefined);
        assert.deepEqual((await read('resources/templates/list')).resourceTemplates, []);
        const { contents } = await read('resources/read', { uri });
        assert.equal(contents.length, 1);
        const widget = contents[0];
        assert.equal(widget.uri, uri);
        assert.equal(widget.mimeType, resources[0].mimeType);
        assert.equal(widget.text, essentialWidgetHtml);
        assert.ok(!JSON.stringify(widget).includes(service));
        assert.deepEqual(widget._meta, resources[0]._meta);
        assert.ok(!Object.hasOwn(widget._meta.ui, 'domain'));
        assert.equal(widget._meta['openai/widgetDomain'], 'https://mcp-essentiel.kash.click');
        assert.deepEqual(widget._meta.ui.csp, { connectDomains: [], resourceDomains: [], frameDomains: [] });
        assert.deepEqual(widget._meta['openai/widgetCSP'], { connect_domains: [], resource_domains: [], frame_domains: [] });

        for (const other of [uri + '?shop=1', uri + '#test', uri.replace('/dashboard', '/./dashboard'), 'kash://guide/start']) {
            assert.equal((await rpc(url, version, 'resources/read', { uri: other })).status, 401, other);
        }
        assert.equal((await rpc(url, version, 'resources/read', { uri }, { Authorization: 'Bearer invalid' })).status, 401);
        for (const name of views) {
            assert.equal((await rpc(url, version, 'tools/call', { name, arguments: {} })).status, 401, name);
        }
        const batch = await fetch(url, {
            method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
            body: JSON.stringify([
                { jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri } },
                { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'business_overview' } },
            ]),
        });
        assert.equal(batch.status, 401);

        process.env = { MCP_KASH_OAUTH_SERVICE_TOKEN: service, MCP_KASH_OAUTH_ISSUER: 'https://issuer.example' };
        const other = express();
        mountKashOAuthMcp(other);
        const merchant = await listen(other);
        for (const endpoint of [merchant, merchant + '/partner']) {
            const pages = (await read('resources/list', {}, endpoint)).resources;
            assert.ok(pages.every(resource => resource.uri !== uri));
            if (endpoint === merchant) {
                const dashboard = pages.find(page => page.uri === 'ui://kash-click/merchant-dashboard-v1.html');
                const [card] = (await read('resources/read', { uri: dashboard.uri }, endpoint)).contents;
                assert.deepEqual(card._meta, dashboard._meta);
                assert.ok(!Object.hasOwn(card._meta.ui, 'domain'));
                assert.equal(card._meta['openai/widgetDomain'], 'https://mcp.kash.click');
                assert.deepEqual(card._meta.ui.csp, widget._meta.ui.csp);
                assert.deepEqual(card._meta['openai/widgetCSP'], widget._meta['openai/widgetCSP']);
            }
            const linked = (await read('tools/list', {}, endpoint)).tools.filter(t=>t._meta?.ui || t._meta?.['openai/outputTemplate']);
            assert.equal(linked.length,endpoint===merchant?9:0);
            for(const t of linked) assert.equal(t._meta.ui.resourceUri,'ui://kash-click/merchant-dashboard-v1.html');
            assert.equal((await rpc(endpoint, version, 'resources/read', { uri })).status, 401);
        }
        assert.equal(upstream.mock.callCount(), 0);
    });
}
