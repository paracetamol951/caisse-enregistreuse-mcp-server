// No credentials or business calls. A live comparison must be explicitly requested.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const profiles = {
    merchant: { runtime: 'merchant', route: '/mcp', url: 'https://mcp.kash.click/mcp', count: 198, reads: 121 },
    partner: { runtime: 'merchant', route: '/mcp/partner', url: 'https://mcp.kash.click/mcp/partner', count: 10, reads: 7 },
    essential: { runtime: 'essential', route: '/mcp', url: 'https://mcp-essentiel.kash.click/mcp', count: 17, reads: 17 },
    buyer: { runtime: 'buyer', route: '/mcp/buyer', url: 'https://mcp.kash.click/mcp/buyer', count: 5, reads: 5 },
    nearby: { runtime: 'nearby', route: '/mcp/nearby', url: 'https://nearby.kash.click/mcp', count: 5, reads: 5 },
};
const retired = new Set([
    'account_edit', 'dept_add', 'dept_delete', 'dept_edit', 'dept_group_add', 'dept_group_delete', 'dept_group_edit',
    'order_cancel_validated', 'order_delete_draft', 'order_remove_draft_line', 'payment_mode_add', 'payment_mode_delete',
    'plu_add', 'plu_delete', 'plu_edit', 'variation_add', 'variation_choice_add', 'variation_choice_delete',
    'variation_choice_edit', 'variation_delete', 'variation_edit', 'vat_add', 'vat_delete', 'vat_edit',
]);
export const protocols = ['2025-11-25', '2026-07-28'];
const widgetUri = 'ui://kash-essentiel/dashboard-v1.html';
const widgetTools = new Set(['business_overview', 'sales_compare', 'stock_recommendations', 'timeline_sales', 'report_sales_breakdown',
    'sales_patterns', 'product_performance', 'report_vat', 'sales_summary']);
const merchantWidget = 'ui://kash-click/merchant-dashboard-v1.html';
const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const clientInfo = { name: 'kash-release-check', version: '1.0.0' };
export const reference = () => JSON.parse(readFileSync(new URL('./reference.json', import.meta.url), 'utf8'));

export function rpcFor(url, version) {
    const modern = version === protocols[1];
    let id = 0;
    return async (method, args = {}) => {
        const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
            'MCP-Protocol-Version': version };
        const params = { ...args };
        if (modern) {
            headers['Mcp-Method'] = method;
            if (args.uri) headers['Mcp-Name'] = args.uri;
            params._meta = { 'io.modelcontextprotocol/protocolVersion': version,
                'io.modelcontextprotocol/clientInfo': clientInfo, 'io.modelcontextprotocol/clientCapabilities': {} };
        }
        const res = await fetch(url, { method: 'POST', headers, redirect: 'error', signal: AbortSignal.timeout(20000),
            body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
        assert.equal(res.status, 200, method + ' HTTP ' + res.status);
        const body = await res.json();
        assert.equal(body.id, id);
        assert.equal(body.jsonrpc, '2.0');
        assert(body.result && !body.error, method + ' RPC ' + body.error?.code);
        return body.result;
    };
}

export function inspectTools(name, tools) {
    const { count, reads } = profiles[name];
    const byName = {};
    let read = 0;
    for (const t of tools) {
        assert.match(t.name, /^[a-z][a-z0-9_]*$/);
        assert(!Object.hasOwn(byName, t.name), 'Duplicate tool ' + t.name);
        if (name === 'merchant') assert(!retired.has(t.name), 'Retired hosted write ' + t.name);
        assert(t.title?.trim() && t.description?.trim() && t.inputSchema, t.name + ' incomplete');
        assert(t.securitySchemes?.length, t.name + ' access missing');
        if (t._meta?.securitySchemes) assert.deepEqual(t._meta.securitySchemes, t.securitySchemes, t.name + ' access');
        for (const key of ['readOnlyHint', 'destructiveHint', 'openWorldHint']) {
            assert.equal(typeof t.annotations?.[key], 'boolean', t.name + ' ' + key);
        }
        if (t.annotations.readOnlyHint) {
            assert(!t.annotations.destructiveHint, t.name + ' contradictory effects');
            read++;
        }
        if (name === 'buyer' || name === 'nearby') {
            assert(t.securitySchemes.every(s => s.type === 'noauth'), t.name + ' anonymous');
        } else {
            assert(t.outputSchema && t.securitySchemes.every(s => s.type === 'oauth2'), t.name + ' OAuth contract');
        }
        if (name === 'essential') {
            for (const scheme of t.securitySchemes) {
                for (const scope of scheme.scopes || []) {
                    assert(['sales.read', 'reports.read', 'catalog.read'].includes(scope), t.name + ' ' + scope);
                }
            }
            const view = widgetTools.has(t.name);
            assert.deepEqual(t._meta?.ui, view ? { resourceUri: widgetUri, visibility: ['model'] } : undefined, t.name + ' UI');
            assert.equal(t._meta?.['openai/outputTemplate'], view ? widgetUri : undefined, t.name + ' template');
            if (view) assert.deepEqual(t._meta.securitySchemes, t.securitySchemes, t.name + ' widget access');
        }
        if (name === 'merchant') {
            const view = widgetTools.has(t.name);
            assert.deepEqual(t._meta?.ui, view ? { resourceUri: merchantWidget, visibility: ['model'] } : undefined, t.name);
            assert.equal(t._meta?.['openai/outputTemplate'], view ? merchantWidget : undefined, t.name);
            if (view) assert(t.annotations.readOnlyHint && !t.annotations.openWorldHint, t.name);
        }
        byName[t.name] = sha(t);
    }
    if (name === 'essential') {
        for (const tool of widgetTools) assert(Object.hasOwn(byName, tool), 'Missing widget tool ' + tool);
    }
    if (name === 'merchant') for (const t of widgetTools) assert(Object.hasOwn(byName,t),t);
    assert.equal(tools.length, count, name + ' count');
    assert.equal(read, reads, name + ' reads');
    return { count, reads, digest: sha(tools), byName };
}

async function inspectWidget(rpc, pages, profile, widgetUri) {
    assert.deepEqual(pages.map(page => page.uri), [widgetUri], 'Expected the dashboard for '+profile);
    const [page] = pages;
    assert.equal(page.mimeType, 'text/html;profile=mcp-app');
    const { contents } = await rpc('resources/read', { uri: widgetUri });
    assert.equal(contents.length, 1);
    const [widget] = contents;
    assert.equal(widget.uri, widgetUri);
    assert.equal(widget.mimeType, page.mimeType);
    assert.match(widget.text, /^<!doctype html>/i);
    assert.deepEqual(widget._meta, page._meta);
    const domain = new URL(profiles[profile].url).origin;
    assert.deepEqual(widget._meta.ui, { prefersBorder: true,
        csp: { connectDomains: [], resourceDomains: [], frameDomains: [] } });
    assert.equal(widget._meta['openai/widgetDomain'], domain);
    assert.deepEqual(widget._meta['openai/widgetCSP'], { connect_domains: [], resource_domains: [], frame_domains: [] });
    return { [widgetUri]: sha([page, contents]) };
}

export async function inspect(name, base, version, onTools) {
    const spec = profiles[name];
    if (base !== null) assert.match(base, /^http:\/\/127\.0\.0\.1:[0-9]+$/);
    const rpc = rpcFor(base === null ? spec.url : base + spec.route, version);
    const modern = version === protocols[1];
    const info = modern ? await rpc('server/discover') :
        await rpc('initialize', { protocolVersion: version, capabilities: {}, clientInfo });
    if (!modern) assert.equal(info.protocolVersion, version);
    const list = await rpc('tools/list');
    assert(!list.nextCursor, name + ' should fit in one page');
    onTools?.(name, version, list.tools);
    const catalog = inspectTools(name, list.tools);
    const guides = {};
    let widgets;
    if (['essential','merchant'].includes(name)) assert(info.capabilities?.resources, 'Missing UI capability for '+name);
    if (info.capabilities?.resources) {
        const pages = await rpc('resources/list');
        assert(!pages.nextCursor, name + ' resources paginated');
        if (name === 'essential') {
            widgets = await inspectWidget(rpc, pages.resources, name, widgetUri);
        } else {
            if (name === 'merchant') widgets = await inspectWidget(rpc, pages.resources.filter(p=>p.uri===merchantWidget),name,merchantWidget);
            for (const page of pages.resources) {
                if (name === 'merchant' && page.uri === merchantWidget) continue;
                assert.match(page.uri, /^kash:\/\/guide\/[a-z-]+$/);
                assert(!Object.hasOwn(guides, page.uri), 'duplicate guide ' + page.uri);
                const { contents } = await rpc('resources/read', { uri: page.uri });
                assert(contents?.length && contents[0].uri === page.uri && contents[0].text?.trim(), page.uri);
                guides[page.uri] = sha([page, contents]);
            }
        }
    }
    return { ...catalog, ...(modern ? {} : { server: info.serverInfo }),
        capabilities: sha(info.capabilities), instructions: sha(info.instructions ?? ''), guides, ...(widgets && { widgets }) };
}

export function verify(actual, expected) {
    const different = [];
    function check(a, e, path) {
        if (a === e) return;
        if (!a || !e || typeof a !== 'object' || typeof e !== 'object') { different.push(path); return; }
        for (const k of new Set([...Object.keys(e), ...Object.keys(a)])) check(a[k], e[k], path + '/' + k);
    }
    check(actual, expected, '');
    if (different.length) throw Error(different.length + ' contract differences: ' + different.slice(0, 20).join(', '));
}

export async function capture(bases = null, onTools) {
    const output = {};
    for (const [name, meta] of Object.entries(profiles)) {
        output[name] = {};
        const base = bases === null ? null : bases[meta.runtime];
        if (bases !== null) assert(base, 'Missing local server ' + name);
        for (const version of protocols) {
            try {
                const data = await inspect(name, base, version, onTools);
                output[name][version] = data;
                console.error(name, version, data.count, 'tools,', Object.keys(data.guides).length, 'guides' + (data.widgets ? ', 1 widget' : ''));
            } catch (e) { throw new Error(name + ' ' + version + ': ' + e.message, { cause: e }); }
        }
    }
    return output;
}
