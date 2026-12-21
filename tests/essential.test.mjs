import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import express from 'express';
import { mountKashEssentialMcp, mountKashOAuthMcp } from '../build/support/kashOAuthMcp.js';

const resource = 'https://mcp-essentiel.kash.click/mcp';
const listing = 'https://chatgpt.com/oauth/Pc1EgopNpJWQ/client.json';
const protocols = ['2025-11-25','2026-07-28'];
const expected = {
    shop_get_capabilities: [], sales_summary: ['reports.read'], report_vat: ['reports.read'],
    report_sales_breakdown: ['reports.read'], order_list: ['sales.read'], order_get: ['sales.read'],
    product_list: ['catalog.read'], inventory_balances: ['catalog.read'], plu_get: ['catalog.read'],
    data_list_pending_orders: ['sales.read'], timeline_sales: ['reports.read'], timeline_get_range: ['reports.read'],
};
const scopes = ['catalog.read', 'reports.read', 'sales.read'];
const issuer = 'https://issuer.example';
const token = 'mcp2_' + randomBytes(40).toString('hex');
const service = randomBytes(32).toString('base64url');

test('Kash Essentiel is a separate, fail-closed read-only deployment', async t => {
    const keys = ['MCP_KASH_OAUTH_RESOURCE', 'MCP_KASH_OAUTH_SERVICE_TOKEN', 'MCP_KASH_ESSENTIAL_SERVICE_TOKEN',
        'MCP_KASH_OAUTH_ISSUER', 'MCP_KASH_MERCHANT_CATALOG', 'MCP_KASH_IMPORT_TRIAL'];
    const previous = new Map([...keys, 'MCP_LANG'].map(k => [k, process.env[k]]));
    process.env.MCP_LANG = 'en';
    const nativeFetch = globalThis.fetch;
    t.after(() => {
        globalThis.fetch = nativeFetch;
        for (const [k,v] of previous) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    });
    for (const k of keys) delete process.env[k];
    assert.throws(() => mountKashEssentialMcp(express()));
    process.env.MCP_KASH_OAUTH_RESOURCE = resource;
    assert.throws(() => mountKashOAuthMcp(express()));
    delete process.env.MCP_KASH_OAUTH_RESOURCE;
    process.env.MCP_KASH_ESSENTIAL_SERVICE_TOKEN = service;
    for (const key of keys.filter(k => k !== 'MCP_KASH_ESSENTIAL_SERVICE_TOKEN')) {
        process.env[key] = 'full';
        assert.throws(() => mountKashEssentialMcp(express()), key);
        delete process.env[key];
    }
    const app = express();
    mountKashEssentialMcp(app, undefined, issuer);
    const http = app.listen(0, '127.0.0.1');
    t.after(() => { http.close(); http.closeAllConnections(); });
    await once(http, 'listening');
    const base = 'http://127.0.0.1:' + http.address().port;
    let identity = {};
    let checks = 0, reads = 0;
    globalThis.fetch = async (input, init) => {
        const url = new URL(input);
        assert.equal(url.origin, issuer);
        assert.ok(new Headers(init.headers).get('authorization') === 'Bearer ' + service);
        if (url.pathname === '/oauth/introspect') {
            checks++;
            assert.ok(new URLSearchParams(init.body).get('token') === token);
            return Response.json({ active: true, client_id: 'https://chatgpt.com/oauth/client.json',
                scope: scopes.join(' '), aud: resource, iss: issuer, shop_id: '20',
                token_ref: 'a'.repeat(64), exp: Math.floor(Date.now()/1000)+90, ...identity });
        }
        reads++;
        assert.equal(url.searchParams.get('shop_id'), '20');
        assert.equal(init.method, 'GET');
        assert.equal(url.pathname, '/api/partner/v1/capabilities');
        return Response.json({ data: { shop_id:'20', name:'Demo', currency:'EUR', timezone:'Europe/Paris',
            business_day:'2026-12-19', opening_time:'07:00', profile:'merchant_mcp', scopes,
            actions:['order_create'], options:{}, unavailable:{}, purchases:null, limits:{page:200} } });
    };
    const meta = await nativeFetch(base+'/.well-known/oauth-protected-resource/mcp');
    assert.equal((await (await nativeFetch(base+'/.well-known/oauth-protected-resource')).json()).resource,resource);
    assert.deepEqual(await meta.json(), { resource, authorization_servers:[issuer], scopes_supported:scopes, bearer_methods_supported:['header'] });
    for (const path of ['/.well-known/oauth-protected-resource/mcp/partner','/mcp/partner','/sse','/']) {
        assert.equal((await nativeFetch(base+path)).status,404);
    }
    let id = 0;
    const message = (method,params = {}) => ({ jsonrpc:'2.0', id:++id, method, params });
    const call = (name, args = {}) => message('tools/call', {name,arguments:args});
    const post = (body, signed = true, other = {}) => nativeFetch(base+'/mcp',{
        method:'POST', headers:{ Accept:'application/json, text/event-stream','Content-Type':'application/json',
            ...(signed ? {Authorization:'Bearer '+token} : {}), ...other },body:JSON.stringify(body),
    });
    const list = (v, authenticated) => {
        const modern = v === '2026-07-28';
        const params = modern ? {_meta:{'io.modelcontextprotocol/protocolVersion':v,
            'io.modelcontextprotocol/clientInfo':{name:'test',version:'1'},'io.modelcontextprotocol/clientCapabilities':{}}} : {};
        return post(message('tools/list',params),authenticated,{'MCP-Protocol-Version':v,...(modern?{'Mcp-Method':'tools/list'}:{})});
    };
    await t.test('both protocol generations list only the twelve allowed schemas',async () => {
        for (const v of protocols) {
            const response = await list(v,false);
            assert.equal(response.status,200);
            const {result} = await response.json();
            assert.equal(result.nextCursor,undefined);
            assert.deepEqual(result.tools.map(x=>x.name).sort(), Object.keys(expected).sort());
            for (const tool of result.tools) {
                assert.equal(tool.annotations.readOnlyHint,true,tool.name);
                assert.equal(tool.annotations.destructiveHint,false,tool.name);
                assert.equal(tool.annotations.openWorldHint,false,tool.name);
                assert.ok(tool.annotations.title,tool.name);
                assert.deepEqual(tool.securitySchemes,[{type:'oauth2',scopes:expected[tool.name]}],tool.name);
                assert.deepEqual(tool._meta.securitySchemes,tool.securitySchemes);
                assert.doesNotMatch(JSON.stringify(tool), /customers\.read|settings\.read|invoices\.read|purchase_costs\.read|purchase_orders\.read|idcompteclient|buyingPrice|buying_price/);
                assert.doesNotMatch(JSON.stringify(tool.inputSchema),/customerID|paymentMethodID|buying_price|includeExpected|"seller"|"documents"|"customer"/);
            }
        }
        const init = await post(message('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'test',version:'1'}}),false);
        const info = (await init.json()).result;
        assert.equal(info.serverInfo.name,'kash-essentiel');
        assert.equal(info.capabilities.resources,undefined);
        assert.match(info.instructions,/read-only/);
        const english = (await (await post(message('tools/list'),false)).json()).result.tools;
        process.env.MCP_LANG = 'fr';
        const french = (await (await post(message('tools/list'),false)).json()).result.tools;
        process.env.MCP_LANG = 'en';
        assert.equal(french.length,12);
        for (const tool of french) {
            const original = english.find(item => item.name === tool.name);
            assert.notEqual(tool.title,original.title);
            assert.equal(tool.annotations.title,tool.title);
            assert.notEqual(tool.description,original.description);
            assert.deepEqual(tool.securitySchemes,original.securitySchemes);
        }
        assert.equal(checks,0);
    });
    await t.test('direct calls and a mixed batch cannot request other permissions',async () => {
        for (const body of [call('order_create'), call('data_list_products'), call('customer_list'),
            call('report_sales_breakdown',{axis:'seller'}), call('order_list',{customerID:1}),
            call('order_list',{paymentMethodID:1}), call('order_get',{include:['documents']}),
            call('order_get',{include:['customer']}), call('product_list',{fields:['buying_price']}),
            call('inventory_balances',{includeExpected:true}), [call('shop_get_capabilities'),call('stock_receive')]]) {
            const r = await post(body);
            assert.equal(r.status,403);
            assert.equal(r.headers.get('www-authenticate'), null);
        }
        assert.equal(checks,0);
        assert.equal(reads,0);
    });
    await t.test('cross-audience tokens, missing identity and extra grants never reach business APIs',async () => {
        assert.equal((await post(call('shop_get_capabilities'),false)).status,401);
        for (identity of [{active:false},{aud:'https://mcp.kash.click/mcp'}, {client_id:'other'},
            {shop_id:undefined}, {scope:'sales.read sales.write'}, {scope:'customers.read'}, {exp:1}]) {
            assert.equal((await post(call('shop_get_capabilities'))).status,401);
        }
        identity = {scope:'catalog.read'};
        const denied = await (await post(call('order_list'))).json();
        assert.equal(denied.result.isError,true);
        assert.equal(reads,0);
        for (const client_id of ['https://chatgpt.com/oauth/client.json','https://claude.ai/oauth/mcp-oauth-client-metadata']) {
            identity = {client_id};
            const {result} = await (await post(call('shop_get_capabilities'))).json();
            assert.equal(result.structuredContent.data.shop_id,'20');
            assert.doesNotMatch(JSON.stringify(result),/order_create|purchases|unavailable/);
        }
        assert.equal(reads,2);
    });
    await t.test('the exact Essentiel listing can authenticate discovery and read the authorized shop',async () => {
        const before = reads;
        identity = {client_id:listing};
        for (const version of protocols) {
            const response = await list(version,true);
            assert.equal(response.status,200,version);
            const { result } = await response.json();
            assert.deepEqual(result.tools.map(x=>x.name).sort(),Object.keys(expected).sort());
        }
        const shop = await post(call('shop_get_capabilities'));
        assert.equal(shop.status,200);
        assert.equal((await shop.json()).result.structuredContent.data.shop_id,'20');
        assert.equal(reads,before+1);
    });
    await t.test('the Essentiel listing does not admit other clients, audiences or extra permissions',async () => {
        const before = reads;
        for (identity of [
            {client_id:'https://chatgpt.com/oauth/DEDlQ-PXVZKf/client.json'},
            {client_id:listing+'/'},
            {client_id:listing,aud:'https://mcp.kash.click/mcp'},
            {client_id:listing,scope:scopes.join(' ')+' sales.write'},
        ]) {
            for (const version of protocols) assert.equal((await list(version,true)).status,401);
            assert.equal((await post(call('shop_get_capabilities'))).status,401);
        }
        assert.equal(reads,before);
    });
});
