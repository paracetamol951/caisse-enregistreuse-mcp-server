import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check, recipeState } from '../ops/monitor/check.mjs';

const merchant = 'https://mcp.kash.click/mcp';
const essential = 'https://mcp-essentiel.kash.click/mcp';
const issuer = 'https://kash.click';
// Public URL from the Nearby manifest. The loopback server uses a different path.
const nearbyUrl = 'https://nearby.kash.click/mcp';
const targets = new Map([
    [merchant, 'kash-catalog'], [merchant + '/partner', 'kash-partner-application'],
    [essential, 'kash-essentiel'], [merchant + '/buyer', 'kash-buyer'], [nearbyUrl, 'kash-nearby'],
]);
const scopes = ['reports.read', 'sales.read', 'catalog.read'];
const publicNames = ['buyer_get_capabilities', 'search_shops', 'get_shop', 'get_shop_catalog', 'get_shop_product'];
const core = ['shop_get_capabilities', 'order_list', 'order_get', 'data_list_pending_orders',
    'product_list', 'plu_get', 'inventory_balances', 'sales_summary', 'timeline_sales', 'timeline_get_range',
    'report_sales_breakdown', 'report_vat'];
const extra = ['stock_recommendations', 'business_overview', 'sales_compare', 'sales_patterns', 'product_performance'];
const views = ['stock_recommendations', 'business_overview', 'sales_compare', 'timeline_sales', 'report_sales_breakdown'];
const uri = 'ui://kash-essentiel/dashboard-v1.html';

const fullUri = 'ui://kash-click/merchant-dashboard-v1.html';
const fullViews = [...views, 'product_performance', 'sales_patterns', 'sales_summary', 'report_vat'];
function catalog(url, generation) {
    const full = url === merchant && generation.endsWith('+198');
    const isPublic = url === nearbyUrl || url === merchant + '/buyer';
    const names = isPublic ? publicNames : url === essential ? (generation === '12' ? core : [...core, ...extra])
        : full ? [...fullViews, ...Array.from({length:198-fullViews.length},(_,n)=>'tool_'+n)]
        : Array.from({ length: url === merchant ? 193 : 10 }, (_, n) => 'tool_' + n);
    return names.map((name, i) => {
        const scope = name === 'shop_get_capabilities' ? [] : /order/.test(name) ? ['sales.read']
            : /^(product_list|plu_get|stock_recommendations|inventory_balances)$/.test(name) ? ['catalog.read'] : ['reports.read'];
        const securitySchemes = [isPublic ? { type: 'noauth' } : { type: 'oauth2', scopes: scope }];
        const view = full || generation === '17-ui9+198' ? fullViews.includes(name) : generation.startsWith('17-ui') && views.includes(name);
        const resourceUri = full ? fullUri : uri;
        const ui = view ? { ui: { resourceUri, visibility: ['model'] }, 'openai/outputTemplate': resourceUri } : {};
        return { name, description: 'test', inputSchema: {}, securitySchemes, _meta: { securitySchemes, ...ui },
            annotations: { readOnlyHint: isPublic || url === essential || i < (full ? 121 : url === merchant ? 116 : 7),
                destructiveHint: false, openWorldHint: false } };
    });
}

function simulated(generation = '12', override = () => undefined) {
    const seen = [];
    async function request(url, init) {
        const m = init.body && JSON.parse(init.body);
        seen.push([url, m?.method, init]);
        const out = result => Response.json({ jsonrpc: '2.0', id: 1, result });
        const response = override(url, m, out);
        if (response) return response;
        if (m?.method === 'initialize') return out({ protocolVersion: '2025-11-25',
            serverInfo: { name: targets.get(url) }, capabilities: { tools: {} } });
        if (m?.method === 'tools/list') return out({ tools: catalog(url, generation) });
        if (m?.method === 'resources/read' && m.params.uri === (url===merchant ? fullUri : uri)) return out({ contents: [{ uri:m.params.uri, text: '<!doctype html>',
            mimeType: 'text/html;profile=mcp-app', _meta: { 'openai/widgetDomain': new URL(url).origin,
                ui: { ...(generation === '17-ui9+198' ? {} : { domain: new URL(url).origin }),
                csp: { connectDomains: [], resourceDomains: [], frameDomains: [] } } } }] });
        if (url === issuer + '/.well-known/oauth-authorization-server') return Response.json({
            issuer, token_endpoint: issuer, authorization_endpoint: issuer + '/oauth/authorize', revocation_endpoint: issuer + '/oauth/revoke',
            grant_types_supported: ['authorization_code', 'refresh_token'], scopes_supported: scopes,
            token_endpoint_auth_methods_supported: ['private_key_jwt', 'none'], code_challenge_methods_supported: ['S256'],
        });
        if (!m && url.includes('/.well-known/oauth-protected-resource/')) return Response.json({
            resource: url.replace('/.well-known/oauth-protected-resource', ''), scopes_supported: scopes,
            authorization_servers: [issuer], bearer_methods_supported: ['header'],
        });
        throw new Error('Unplanned operation');
    }
    return { seen, request };
}

test('availability initializes each real public route once and never follows a redirect', async () => {
    const { seen, request } = simulated();
    const result = await check('availability', '12', request);
    assert.equal(result.status, 'ok');
    assert.deepEqual(seen.map(([url]) => url), [...targets.keys()]);
    for (const [, method, init] of seen) {
        assert.equal(method, 'initialize');
        assert.equal(init.credentials, 'omit');
        assert.equal(init.redirect, 'error');
        assert.ok(init.signal instanceof AbortSignal);
        assert.equal(init.headers.Authorization, undefined);
    }
});
test('all supported catalogue baselines cover OAuth and the exact graphical release', async () => {
    for (const baseline of ['12', '17', '17-ui', '17-ui+198', '17-ui9+198']) {
        const { seen, request } = simulated(baseline);
        const result = await check('catalogues', baseline, request);
        assert.equal(result.status, 'ok', JSON.stringify(result));
        assert.equal(seen.length, baseline.endsWith('+198') ? 11 : baseline === '17-ui' ? 10 : 9);
        assert.equal(seen.some(([, method]) => method === 'tools/call'), false);
        assert.equal(result.checks.find(c => c.profile === 'essential').tools, parseInt(baseline, 10));
    }
    assert.equal((await check('catalogues', '17-ui', simulated().request)).status, 'failed');
    assert.equal((await check('catalogues', '12', simulated('17').request)).status, 'failed');
    await assert.rejects(check('unknown', '12', simulated().request), /invalid_mode/);
    await assert.rejects(check('catalogues', 'auto', simulated().request), /invalid_mode/);
});
test('nine-view and five-view baselines distinguish the two Essentiel deployments', async () => {
    for (const [expected, actual] of [['17-ui9+198', '17-ui+198'], ['17-ui+198', '17-ui9+198']]) {
        const { request } = simulated(expected, (url, m, out) => {
            if (url === essential && m?.method === 'tools/list') return out({ tools: catalog(url, actual) });
        });
        const result = await check('catalogues', expected, request);
        assert.deepEqual(result.checks.filter(row => row.reason).map(row => [row.profile, row.reason]),
            [['essential', 'widget_binding']]);
    }
});
test('nine-view widgets keep the ChatGPT domain without forcing a shared Claude origin', async () => {
    const { request } = simulated('17-ui9+198', (url, m, out) => {
        if (m?.method !== 'resources/read') return;
        const ui = { csp: { connectDomains: [], resourceDomains: [], frameDomains: [] } };
        const meta = url === essential ? { ui } :
            { ui: { ...ui, domain: new URL(url).origin }, 'openai/widgetDomain': new URL(url).origin };
        return out({ contents: [{ uri: m.params.uri, text: '<!doctype html>', mimeType: 'text/html;profile=mcp-app', _meta: meta }] });
    });
    const result = await check('catalogues', '17-ui9+198', request);
    assert.deepEqual(result.checks.filter(row => row.reason).map(row => [row.profile, row.reason]),
        [['essential', 'widget'], ['merchant', 'widget']]);
});
test('wrong identity, unavailable transport and malformed responses remain isolated and sanitized', async () => {
    const { request } = simulated('12', (url, m, out) => {
        if (url === essential) return out({ serverInfo: { name: 'kash-catalog' }, protocolVersion: '2025-11-25', capabilities: { tools: {} } });
        if (url === merchant) return Response.json({ error: { code: -32603, message: 'private' } });
        if (url === nearbyUrl) return new Response('private', { status: 503 });
        if (url.endsWith('buyer')) throw new DOMException('private', 'TimeoutError');
        throw new Error('private');
    });
    const result = await check('availability', '12', request);
    assert.equal(result.status, 'failed');
    assert.deepEqual(result.checks.map(c => c.reason), ['rpc_internal_error', 'transport', 'identity', 'timeout', 'http_503']);
    assert.doesNotMatch(JSON.stringify(result), /private|https:|stack/);
});
test('flags read permission drift, incomplete catalogues and a changed OAuth audience', async () => {
    const { request } = simulated('17-ui', (url, m, out) => {
        if (url === essential && m.method === 'tools/list') {
            const tools = catalog(url,'17-ui');
            tools[0].securitySchemes[0].scopes = ['customers.read'];
            return out({ tools });
        }
        if (url === merchant) return out({ tools: catalog(url, '17-ui'), nextCursor: 'private' });
        if (url.includes('/.well-known/oauth-protected-resource/mcp/partner')) return Response.json({ resource: merchant });
        if (url === nearbyUrl) return new Response('x'.repeat(1600000), { headers: { 'Content-Type': 'application/json' } });
        if (url.endsWith('/buyer')) return new Response('private', { headers: { 'Content-Type': 'application/json' } });
    });
    const result = await check('catalogues', '17-ui', request);
    assert.equal(result.status, 'failed');
    assert.deepEqual(result.checks.filter(row => row.reason).map(row => row.reason),
        ['tool_count','resource','essential_permissions','invalid_json','response_too_large']);
    assert.doesNotMatch(JSON.stringify(result), /private|customers/);
});
test('an active flag is not a connection test or proof of a valid demo window', () => {
    const now = Date.parse('2026-12-19T08:32:21.000Z');
    const data = { active: true, expires: '2026-12-19T08:32:21.000Z', mcp: 'https://private.example' };
    assert.deepEqual(recipeState(data, now), { mode: 'recipe', status: 'expired', expires: data.expires });
    assert.equal(recipeState(data, now - 1).status, 'window_open_unverified');
    assert.equal(recipeState({ ...data, active: false }, now - 1).status, 'inactive');
    for (const expires of [null, '', '2026-02-31T00:00:00Z']) assert.equal(recipeState({ ...data, expires }, now).status, 'unknown_expiry');
});
