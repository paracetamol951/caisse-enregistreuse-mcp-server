// Public, credential-free MCP discovery. No business tool, callback, login or redirect.
import { readFile, stat } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const issuer = 'https://kash.click';
const endpoints = {
    merchant: ['https://mcp.kash.click/mcp', 'kash-catalog', 193, 116],
    partner: ['https://mcp.kash.click/mcp/partner', 'kash-partner-application', 10, 7],
    essential: ['https://mcp-essentiel.kash.click/mcp', 'kash-essentiel'],
    buyer: ['https://mcp.kash.click/mcp/buyer', 'kash-buyer', 5, 5],
    nearby: ['https://nearby.kash.click/mcp', 'kash-nearby', 5, 5],
};
const core = {
    shop_get_capabilities: [], order_list: ['sales.read'], order_get: ['sales.read'],
    data_list_pending_orders: ['sales.read'], product_list: ['catalog.read'],
    inventory_balances: ['catalog.read'], plu_get: ['catalog.read'], report_vat: ['reports.read'],
    report_sales_breakdown: ['reports.read'], sales_summary: ['reports.read'],
    timeline_get_range: ['reports.read'], timeline_sales: ['reports.read'],
};
const analytics = {
    business_overview: ['reports.read'], sales_compare: ['reports.read'], product_performance: ['reports.read'],
    stock_recommendations: ['catalog.read'], sales_patterns: ['reports.read'],
};
const scopes = ['catalog.read', 'sales.read', 'reports.read'];
const widget = 'ui://kash-essentiel/dashboard-v1.html';
const views = new Set(['business_overview', 'sales_compare', 'timeline_sales', 'stock_recommendations', 'report_sales_breakdown']);
const fullWidget = 'ui://kash-click/merchant-dashboard-v1.html';
const fullViews = new Set([...views, 'sales_patterns', 'product_performance', 'report_vat', 'sales_summary']);
const nineViews = '17-ui9+198';
const hasFullMerchant = baseline => baseline === '17-ui+198' || baseline === nineViews;
const publicReads = ['buyer_get_capabilities', 'search_shops', 'get_shop', 'get_shop_catalog', 'get_shop_product'];
const legacy = '2025-11-25', modern = '2026-07-28';
const clientInfo = { name: 'kash-availability', version: '1' };

class Condition extends Error {}
function requireValue(ok, reason) {
    if (!ok) throw new Condition(reason);
}
const includes = (list, expected) => Array.isArray(list) && expected.every(item => list.includes(item));
const exact = (list, expected) => includes(list, expected) && list.length === expected.length;

async function getJson(fetchImpl, url, init, max) {
    const response = await fetchImpl(url, { ...init, redirect: 'error', credentials: 'omit',
        cache: 'no-store', signal: AbortSignal.timeout(8000) });
    try {
        requireValue(response.status === 200, 'http_' + response.status);
        requireValue(!response.redirected && /^application\/json(?:;|$)/i.test(response.headers.get('content-type') || ''), 'json_expected');
        const parts = [];
        let size = 0;
        for await (const chunk of response.body) {
            size += chunk.length;
            requireValue(size <= max, 'response_too_large');
            parts.push(chunk);
        }
        const data = JSON.parse(Buffer.concat(parts).toString('utf8'));
        requireValue(data && typeof data === 'object', 'invalid_response');
        return data;
    } finally {
        if (response.body && !response.bodyUsed) await response.body.cancel();
    }
}

async function discovery(fetchImpl, url, method, params = {}) {
    const version = method === 'initialize' ? legacy : modern;
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': version };
    if (version === modern) {
        headers['Mcp-Method'] = method;
        if (params.uri) headers['Mcp-Name'] = params.uri;
        params = { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': version,
            'io.modelcontextprotocol/clientInfo': clientInfo, 'io.modelcontextprotocol/clientCapabilities': {} } };
    } else {
        params = { protocolVersion: version, capabilities: {}, clientInfo };
    }
    const result = await getJson(fetchImpl, url, {
        method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }, method === 'tools/list' ? 1536 * 1024 : 128 * 1024);
    requireValue(result.jsonrpc === '2.0' && result.id === 1 && result.result && !Object.hasOwn(result, 'error'),
        result.error?.code === -32603 ? 'rpc_internal_error' : 'invalid_rpc');
    return result.result;
}

function checkCatalog(profile, result, baseline) {
    const { tools, nextCursor } = result;
    const expected = baseline === '12' ? core : { ...core, ...analytics };
    const essential = profile === 'essential';
    const full = hasFullMerchant(baseline) && profile === 'merchant';
    const count = essential ? Object.keys(expected).length : full ? 198 : endpoints[profile][2];
    const names = tools?.map?.(tool => tool.name);
    requireValue(Array.isArray(names) && !nextCursor && names.length === count && new Set(names).size === count, 'tool_count');
    const anonymous = profile === 'nearby' || profile === 'buyer';
    if (anonymous) requireValue(exact(names, publicReads), 'public_catalog');
    if (essential) requireValue(exact(names, Object.keys(expected)), 'essential_catalog');
    if (full) requireValue([...fullViews].every(n=>names.includes(n)), 'merchant_reports');
    let reads = 0;
    for (const t of tools) {
        requireValue(typeof t.name === 'string' && t.description && t.inputSchema, 'descriptor');
        const a = t.annotations;
        requireValue(typeof a?.readOnlyHint === 'boolean' && typeof a.destructiveHint === 'boolean'
            && typeof a.openWorldHint === 'boolean' && !(a.readOnlyHint && a.destructiveHint), 'annotations');
        if (a.readOnlyHint) reads++;
        const schemes = t.securitySchemes;
        requireValue(Array.isArray(schemes) && schemes.length > 0
            && schemes.every(s => s.type === (anonymous ? 'noauth' : 'oauth2')), 'access_type');
        if (full) {
            const uri = fullViews.has(t.name) ? fullWidget : undefined;
            requireValue(t._meta?.ui?.resourceUri === uri && t._meta?.['openai/outputTemplate'] === uri, 'merchant_widget');
            if (uri) requireValue(a.readOnlyHint && !a.openWorldHint && exact(t._meta.ui.visibility, ['model']), 'merchant_effects');
            if (Object.hasOwn(analytics,t.name)) {
                for (const list of [schemes, t._meta?.securitySchemes]) {
                    requireValue(list?.length === 1 && list[0].type === 'oauth2'
                        && exact(list[0].scopes ?? [], analytics[t.name]), 'merchant_analytics_permissions');
                }
            }
        }
        if (essential) {
            for (const list of [schemes, t._meta?.securitySchemes]) {
                requireValue(list?.length === 1 && list[0].type === 'oauth2'
                    && exact(list[0].scopes ?? [], expected[t.name]), 'essential_permissions');
            }
            const graphical = baseline === nineViews ? fullViews.has(t.name) : baseline.startsWith('17-ui') && views.has(t.name);
            requireValue(t._meta?.ui?.resourceUri === (graphical ? widget : undefined)
                && t._meta?.['openai/outputTemplate'] === (graphical ? widget : undefined), 'widget_binding');
            if (graphical) requireValue(a.readOnlyHint && !a.openWorldHint && exact(t._meta.ui.visibility, ['model']), 'widget_effects');
        }
    }
    requireValue(reads === (essential ? count : full ? 121 : endpoints[profile][3]), 'read_count');
    return { tools: count, reads };
}

async function checkMetadata(fetchImpl) {
    const doc = await getJson(fetchImpl, issuer + '/.well-known/oauth-authorization-server', {}, 128 * 1024);
    requireValue(doc.issuer === issuer && doc.authorization_endpoint === issuer + '/oauth/authorize'
        && doc.token_endpoint === issuer && doc.revocation_endpoint === issuer + '/oauth/revoke', 'issuer');
    requireValue(includes(doc.grant_types_supported, ['authorization_code', 'refresh_token'])
        && includes(doc.token_endpoint_auth_methods_supported, ['private_key_jwt', 'none'])
        && includes(doc.code_challenge_methods_supported, ['S256']) && includes(doc.scopes_supported, scopes), 'oauth_metadata');
}

async function checkResource(fetchImpl, url, profile) {
    const { origin, pathname } = new URL(url);
    const doc = await getJson(fetchImpl, origin + '/.well-known/oauth-protected-resource' + pathname, {}, 128 * 1024);
    requireValue(doc.resource === url && exact(doc.authorization_servers, [issuer])
        && includes(doc.bearer_methods_supported, ['header']), 'resource');
    if (profile === 'essential') requireValue(exact(doc.scopes_supported, scopes), 'resource_permissions');
}

async function checkWidget(fetchImpl, profile, uri, baseline) {
    const { contents } = await discovery(fetchImpl, endpoints[profile][0], 'resources/read', { uri });
    const view = contents?.[0];
    const ui = view?._meta?.ui;
    const origin = new URL(endpoints[profile][0]).origin;
    const domainOk = baseline === nineViews
        ? ui && !Object.hasOwn(ui, 'domain') && view._meta['openai/widgetDomain'] === origin
        : ui?.domain === origin;
    requireValue(contents?.length === 1 && view.uri === uri && view.mimeType === 'text/html;profile=mcp-app'
        && /^<!doctype html>/i.test(view.text) && domainOk
        && ['connectDomains', 'resourceDomains', 'frameDomains'].every(k => exact(ui.csp?.[k], [])), 'widget');
}

async function measure(profile, operation, run) {
    const start = performance.now();
    const row = { profile, operation };
    try {
        return { ...row, status: 'ok', ...await run(), elapsed_ms: Math.round(performance.now() - start) };
    } catch (e) {
        const reason = e instanceof Condition ? e.message : e.name === 'TimeoutError' ? 'timeout'
            : e instanceof SyntaxError ? 'invalid_json' : 'transport';
        return { ...row, status: 'failed', reason, elapsed_ms: Math.round(performance.now() - start) };
    }
}

export async function check(mode, baseline = '12', fetchImpl = fetch) {
    requireValue(['availability', 'catalogues'].includes(mode) && ['12', '17', '17-ui', '17-ui+198', nineViews].includes(baseline), 'invalid_mode');
    requireValue(process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0', 'tls_disabled');
    const rows = [];
    // One bounded request at a time. Never retry a failed probe inside the same run.
    for (const [profile, [url, name]] of Object.entries(endpoints)) {
        if (mode === 'availability') {
            rows.push(await measure(profile, 'initialize', async () => {
                const doc = await discovery(fetchImpl, url, 'initialize');
                requireValue(doc.protocolVersion === legacy && doc.serverInfo?.name === name
                    && doc.capabilities?.tools && typeof doc.capabilities.tools === 'object', 'identity');
            }));
        } else {
            rows.push(await measure(profile, 'tools/list', async () =>
                checkCatalog(profile, await discovery(fetchImpl, url, 'tools/list'), baseline)));
            if (['merchant', 'partner', 'essential'].includes(profile)) {
                rows.push(await measure(profile, 'resource', () => checkResource(fetchImpl, url, profile)));
            }
        }
    }
    if (mode === 'catalogues') {
        rows.push(await measure('oauth', 'issuer', () => checkMetadata(fetchImpl)));
        if (baseline.startsWith('17-ui')) rows.push(await measure('essential', 'widget', () => checkWidget(fetchImpl, 'essential', widget, baseline)));
        if (hasFullMerchant(baseline)) rows.push(await measure('merchant', 'widget', () => checkWidget(fetchImpl, 'merchant', fullWidget, baseline)));
    }
    return { checked_at: new Date().toISOString(), mode, ...(mode === 'catalogues' && { baseline }),
        status: rows.every(row => row.status === 'ok') ? 'ok' : 'failed', checks: rows };
}

// The old demo's active flag can survive an unclean tunnel shutdown. Do not follow its URL.
export function recipeState(data, now = Date.now()) {
    const expiry = data?.expires;
    const valid = typeof expiry === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(expiry)
        && Number.isFinite(Date.parse(expiry)) && new Date(expiry).toISOString().slice(0, 19) === expiry.slice(0, 19);
    const status = !valid ? 'unknown_expiry' : Date.parse(expiry) <= now ? 'expired'
        : data.active === true ? 'window_open_unverified' : 'inactive';
    return { mode: 'recipe', status, ...(valid && { expires: expiry }) };
}

async function main() {
    try {
        const { positionals, values } = parseArgs({ allowPositionals: true, options: {
            baseline: { type: 'string', default: process.env.KASH_ESSENTIAL_BASELINE || '12' },
            state: { type: 'string' },
        } });
        const [mode] = positionals;
        requireValue(positionals.length === 1 && (mode === 'recipe') === Boolean(values.state), 'invalid_mode');
        let report;
        if (mode === 'recipe') {
            const info = await stat(values.state);
            requireValue(info.isFile() && info.size <= 16384, 'invalid_state');
            report = recipeState(JSON.parse(await readFile(values.state, 'utf8')));
        } else report = await check(mode, values.baseline);
        console.log(JSON.stringify(report));
        if (!['ok', 'window_open_unverified'].includes(report.status)) process.exitCode = 2;
    } catch (e) {
        console.error(JSON.stringify({ status: 'error', reason: e instanceof Condition ? e.message : 'configuration_or_input' }));
        process.exitCode = 1;
    }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();
