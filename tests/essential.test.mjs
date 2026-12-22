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
    business_overview: ['reports.read'], sales_compare: ['reports.read'], product_performance: ['reports.read'],
    stock_recommendations: ['catalog.read'], sales_patterns: ['reports.read'],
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
    let readFixture;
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
        assert.equal(new Headers(init.headers).get('X-Kash-Mcp-Token-Ref'), 'a'.repeat(64));
        assert.equal(init.method, 'GET');
        if (readFixture) return readFixture(url);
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
    await t.test('both protocol generations list only the seventeen allowed schemas',async () => {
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
        assert.ok(info.capabilities.resources);
        assert.match(info.instructions,/read-only/);
        const english = (await (await post(message('tools/list'),false)).json()).result.tools;
        process.env.MCP_LANG = 'fr';
        const french = (await (await post(message('tools/list'),false)).json()).result.tools;
        process.env.MCP_LANG = 'en';
        assert.equal(french.length,17);
        for (const tool of french) {
            const original = english.find(item => item.name === tool.name);
            assert.notEqual(tool.title,original.title);
            assert.equal(tool.annotations.title,tool.title);
            assert.notEqual(tool.description,original.description);
            assert.deepEqual(tool.securitySchemes,original.securitySchemes);
        }
        for (const [catalog, register, included, excluded] of [
            [english, /register|cashbox/i, /includ|inclus/i, /exclud|exclus/i],
            [french, /caisse/i, /inclu|compris/i, /exclu|non (?:inclu|compris)/i],
        ]) {
            const fields = name => catalog.find(tool => tool.name === name).inputSchema.properties;
            for (const name of ['business_overview', 'sales_compare', 'product_performance', 'sales_patterns', 'stock_recommendations']) {
                const description = catalog.find(tool => tool.name === name).description;
                assert.doesNotMatch(description, /(?:^|[.!?] )(?:never |do not |check |compare |use |vérifier |utiliser |lire |signaler )|https?:\/\//iu, name);
                assert.ok(!Object.keys(expected).some(other => description.includes(other)), name);
                if (name !== 'stock_recommendations') {
                    assert.match(fields(name).cash_register_id.description, register);
                    assert.match(fields(name).to.description, included);
                }
            }
            for (const name of ['sales_summary', 'report_vat', 'report_sales_breakdown', 'order_list', 'timeline_sales']) {
                assert.match(fields(name).cash_register_id?.description ?? '', register, name);
                assert.match(fields(name).to.description, ['order_list', 'timeline_sales'].includes(name) ? excluded : included, name);
            }
            assert.match(fields('product_list').expiryTo.description, excluded);
            assert.match(fields('inventory_balances').stockStatus.description, /untracked.*out.*low.*ok/);
            assert.match(fields('timeline_sales').cashbox_id.description, /cash_register_id/);
            const lookup = name => catalog.find(tool => tool.name === name);
            assert.match(lookup('report_sales_breakdown').description, /product_name/);
            assert.match(lookup('timeline_sales').description, /covered_days/);
            assert.match(lookup('plu_get').description, /stock_state/);
            for (const [name, field] of [['product_list','stock_state'], ['plu_get','stock_state'],
                ['report_sales_breakdown','product_name']]) {
                assert.ok(JSON.stringify(lookup(name).outputSchema.properties.data).includes(field));
            }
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
    await t.test('Essentiel keeps the native register filter and date boundaries on each PHP read', async t => {
        const from = '2026-11-25', next = '2026-11-26';
        const day = { from, to: from }, range = { from, to: next };
        const metadata = {
            currency: 'EUR', timezone: 'Europe/Paris', business_day: { opening_time: '07:00:00', date_field: 'datevaleur' },
            period: { ...day, start_at: from + 'T07:00:00+01:00', end_at_exclusive: next + 'T07:00:00+01:00' },
        };
        const totals = { gross_sales_amount: '0.00', refund_amount: '0.00', net_sales_amount: '0.00' };
        const summary = { ...metadata, cash_register_id: -99, order_count: 0, complete: true, unallocated_order_count: 0 };
        const page = { data: [], pagination: { next_cursor: null } };
        const cases = [
            ['sales_summary', '/reports/sales-summary', 'cash_register_id', day, {
                ...metadata, totals: { ...totals, sale_count: 0, refund_count: 0 },
                by_business_day: [], by_cash_register: [], by_payment_method: [],
            }],
            ['report_vat', '/reports/vat', 'cashRegisterID', day, {
                data: [], summary: { ...summary, rounding_adjustment: '0.00',
                    totals: { net_amount: '0.00', vat_amount: '0.00', gross_amount: '0.00' } },
            }],
            ['report_sales_breakdown', '/reports/sales-breakdown', 'cashRegisterID', { ...day, axis: 'hour' }, {
                ...page, summary: { ...summary, axis: 'hour', top: null, group_count: 0, totals },
            }],
            ['order_list', '/orders', 'cashboxID', range, page],
            ['timeline_sales', '/timeline/sales', 'cashbox_id', range, {
                ...range, cashbox_id: -99, currency: 'EUR', granularity: 'day', covered_days: 1,
                data: [{ ...range, days: 1, covered_days: 1, net_sales: '0.00000' }],
            }],
        ];
        const requests = [];
        let payload;
        identity = { client_id: 'https://chatgpt.com/oauth/Pc1EgopNpJWQ/client.json' };
        readFixture = url => {
            requests.push(url);
            return Response.json(payload);
        };
        t.after(() => { readFixture = undefined; identity = {}; });
        const verify = async (name, args, path, query) => {
            const { result } = await (await post(call(name, args))).json();
            assert.ok(result?.structuredContent && !result.isError, name);
            assert.equal(requests.length, 1, name);
            const url = requests.pop();
            assert.equal(url.pathname, '/api/partner/v1' + path);
            assert.deepEqual([...url.searchParams].sort(), Object.entries({ shop_id: '20', ...query }).sort(), name);
        };
        const refuse = async (name, args) => {
            const before = reads;
            const { result, error } = await (await post(call(name, args))).json();
            assert.ok(result?.isError || error?.code === -32602, name);
            assert.equal(reads, before, name + ' must not reach the business API');
        };
        for (const [name, path, legacy, args, response] of cases) {
            payload = response;
            const key = path.startsWith('/reports/') ? 'cash_register_id' : 'cashbox_id';
            const query = { ...args, [key]: '-99' };
            await verify(name, { ...args, cash_register_id: -99 }, path, query);
            if (legacy !== 'cash_register_id') {
                await verify(name, { ...args, [legacy]: -99 }, path, query);
                await verify(name, { ...args, cash_register_id: -99, [legacy]: -99 }, path, query);
                await refuse(name, { ...args, cash_register_id: -99, [legacy]: 2 });
            }
            if (args.to === next) await refuse(name, day);
            if (path.startsWith('/reports/')) {
                await refuse(name, { ...args, from: next });
                const start = '2026-01-01';
                const last = '2026-12-26'; // 360 days, inclusive.
                await verify(name, { ...args, from: start, to: last }, path, { ...args, from: start, to: last });
                await refuse(name, { ...args, from: start, to: '2026-12-27' });
            }
        }
        payload = page;
        await verify('product_list', { expiryFrom: from, expiryTo: next, fields: ['id'] },
            '/products', { expiry_from: from, expiry_to: next, fields: 'id' });
        await refuse('product_list', { expiryFrom: from, expiryTo: from });
    });

    const readTool = async (name, args) => {
        const { result } = await (await post(call(name, args))).json();
        assert.ok(result?.structuredContent && !result.isError, name);
        assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
        return result.structuredContent;
    };
    await t.test('analytics require only their own read permission and reject unsupported parameters', async t => {
        t.after(() => { identity = {}; });
        for (const [name, scope] of Object.entries({
            business_overview:'reports.read', sales_compare:'reports.read', sales_patterns:'reports.read',
            product_performance:'reports.read', stock_recommendations:'catalog.read',
        })) {
            const before = reads;
            const challenge = await post(call(name), false);
            assert.equal(challenge.status, 401);
            assert.match(challenge.headers.get('www-authenticate'), new RegExp(scope));
            identity = {scope:'sales.read'};
            const denied = await (await post(call(name))).json();
            assert.ok(denied.result.isError);
            assert.match(JSON.stringify(denied.result._meta), new RegExp(scope));
            identity = { scope };
            const args = name === 'stock_recommendations' ? [{limit:51},{includeExpected:true},{shop_id:'12'}]
                : [{from:'2026-12-01'}, {from:'2026-12-11',to:'2026-12-10'},
                    {from:'2026-02-29',to:'2026-03-01'}, {period:'today',from:'2026-12-01',to:'2026-12-02'},
                    {cashboxID:-9}, {shop_id:'12'}];
            for (const bad of args) {
                const {result,error} = await (await post(call(name,bad))).json();
                assert.ok(result?.isError || error?.code === -32602, name);
            }
            assert.equal(reads,before);
        }
    });

    await t.test('analytics reconcile business dates, register, totals, names and stock using bounded scoped reads', async t => {
        t.after(() => { readFixture = undefined; identity = {}; });
        let mode = 'ok';
        const requests = [];
        const clock = { currency:'EUR',timezone:'Europe/Paris' };
        const today = '2026-11-25';
        const cursor = 'demo.'+'r'.repeat(43);
        const amounts = current => current
            ? {gross_sales_amount:'12.00',refund_amount:'-1.00',net_sales_amount:'11.00'}
            : {gross_sales_amount:'20.00',refund_amount:'0.00',net_sales_amount:'20.00'};
        readFixture = url => {
            const q = Object.fromEntries(url.searchParams);
            const path = url.pathname.substring('/api/partner/v1'.length);
            requests.push({path,...q});
            if (path === '/capabilities') return Response.json({data:{...clock, shop_id:mode === 'wrongShop'?'21':'20',
                business_day:today, opening_time:'07:00', name:'unused', siret:'private'}});
            if (path === '/inventory/balances') return Response.json({data:[
                {product_id:8, name:'Bread',unit_id:0,tracked:true,quantity:'-2.00',stock_threshold:'3.00',
                    stock_status:'out',alert:true,buying_price:'private'},
                {product_id:9, name:'Tea',unit_id:0,tracked:false,quantity:null,stock_threshold:null,stock_status:'untracked',alert:null},
            ],pagination:{next_cursor:cursor}});
            if (path === '/products') return Response.json({data:[{id:8,name:'Bread',short_name:'B',buying_price:'private'}]});
            const current = q.to === today;
            const period = {from:q.from,to:q.to,start_at:q.from+'T07:00:00+01:00',end_at_exclusive:'end'};
            const metadata = {...clock,period,business_day:{opening_time:'07:00:00',date_field:'datevaleur'}};
            const money = amounts(current);
            if (path === '/reports/sales-summary') {
                const totals = {...money,sale_count:current?2:4,refund_count:current?1:0};
                if (mode === 'wrongCurrency' && !current) metadata.currency = 'USD';
                return Response.json({...metadata,totals,by_business_day:[{date:q.to,...totals}],
                    by_cash_register:[{cash_register_id:-99,...totals}],by_payment_method:[],secret:'private'});
            }
            assert.equal(path,'/reports/sales-breakdown');
            const hours = q.axis === 'hour';
            if (hours && mode === 'noHours') return new Response(null,{status:503});
            const paged = !hours && mode === 'partial' && current;
            const key = hours?'09':paged?(q.cursor?'9':'8'):'8';
            return Response.json({
                data:[{key, ...money, order_count:3, quantity:hours?null:current?'2.00':'5.00', product_name:'private'}],
                summary:{...metadata,axis:q.axis,top:null,group_count:paged?3:1,order_count:3,totals:money,
                    cash_register_id:-99,complete:true,unallocated_order_count:0},
                pagination:{next_cursor:paged?cursor:null},
            });
        };
        const args = {cash_register_id:-99};
        const run = async (name, args, expected) => {
            requests.length = 0;
            const data = await readTool(name,args);
            assert.equal(requests.length,expected,name);
            assert.doesNotMatch(JSON.stringify(data), /private|buying_price|token_ref/);
            for (const r of requests.filter(r=>r.path.startsWith('/reports/'))) {
                assert.equal(r.cash_register_id,'-99');
                assert.equal(r.top,undefined);
            }
            return data;
        };
        identity = {scope:'reports.read'};
        const overview = await run('business_overview',args,2);
        assert.equal(overview.current.from,today);
        assert.equal(overview.current.includes_open_day,true);
        assert.equal(overview.totals.average_gross_ticket,'6.00');
        assert.equal(overview.totals.net_sales_amount,'11.00');
        const comparison = await run('sales_compare',args,3);
        assert.equal(comparison.current.from,'2026-11-23');
        assert.equal(comparison.previous.to,'2026-11-18');
        assert.deepEqual(comparison.changes.net_sales_amount,{delta:'-9.00',change_percent:'-45.00'});
        assert.deepEqual(comparison.changes.sale_count,{delta:-2,change_percent:'-50.00'});
        assert.deepEqual(comparison.changes.refund_amount,{delta:'-1.00',change_percent:null});
        const patterns = await run('sales_patterns',{...args,period:'today'},3);
        assert.deepEqual(patterns.weekdays.best_by_average_net_sales,['wednesday']);
        assert.deepEqual(patterns.hours.busiest_by_order_count,['09']);
        assert.equal(patterns.totals_match,true);
        mode = 'noHours';
        const degraded = await run('sales_patterns',{...args,period:'today'},3);
        assert.equal(degraded.hours.status,'unavailable');
        assert.equal(degraded.weekdays.status,'complete');
        mode = 'ok';
        const trends = await run('product_performance',{...args,metric:'quantity',direction:'declines'},3);
        assert.equal(trends.previous.to,'2026-10-25');
        assert.equal(trends.data[0].product_name,null);
        assert.equal(trends.data[0].quantity.delta,'-3.00');
        identity = {scope:'reports.read catalog.read'};
        const labelled = await run('product_performance',args,4);
        assert.equal(labelled.data[0].product_name,'Bread');
        assert.equal(requests.at(-1).fields,'id,name,short_name');
        mode = 'partial';
        const partial = await run('product_performance',args,5);
        assert.equal(partial.complete,false);
        assert.equal(partial.current_coverage.rows_read,2);
        assert.equal(requests.filter(r=>r.cursor===cursor).length,1);
        for (mode of ['wrongShop','wrongCurrency']) {
            requests.length = 0;
            const failed = await (await post(call('sales_compare',args))).json();
            assert.ok(failed.result.isError);
            assert.equal(requests.length,mode==='wrongShop'?1:3);
        }
        identity = {scope:'catalog.read'};
        const stock = await run('stock_recommendations',{department_id:0},1);
        assert.deepEqual(requests[0],{path:'/inventory/balances',shop_id:'20',limit:'50',department_id:'0'});
        assert.equal(stock.summary.complete,false);
        assert.equal(stock.data[0].gap_to_threshold,'5.00');
        assert.equal(stock.data[1].reason,'untracked');
        assert.equal(stock.pagination.next_cursor,cursor);
        const alerts = await run('stock_recommendations',{alerts_only:true, limit:10},1);
        assert.equal(alerts.alerts_only,true);
        assert.deepEqual(requests[0],{path:'/inventory/balances',shop_id:'20',limit:'10',at_or_below_threshold:'true'});
    });

    await t.test('stock availability preserves the original value and the chosen catalogue fields', async t => {
        t.after(() => { readFixture = undefined; identity = {}; });
        identity = { scope: 'catalog.read' };
        const stocks = [null, '-1', '-1.00000', '0.00', '-2', '-0.25', '0.20'];
        const expected = ['untracked', 'untracked', 'untracked', 'out', 'out', 'out', 'in_stock'];
        const rows = stocks.map((stock_quantity,i) => ({ id: i+1, stock_quantity, buying_price:'private' }));
        readFixture = url => {
            if (url.pathname.endsWith('/product-lookup')) {
                const id = url.searchParams.get('id');
                return Response.json({ data: { id, title: 'Bread', price: '1.00', barcode: '', stock: stocks[Number(id)-1],
                    buyingPrice:'private', unitID:'0', internalID:'', stock_state:'in_stock' } });
            }
            assert.equal(url.pathname, '/api/partner/v1/products');
            return Response.json({data:rows, pagination:{next_cursor:null}});
        };
        const {data} = await readTool('product_list', {fields:['stock_quantity']});
        assert.deepEqual(data.map(x => x.stock_state), expected);
        assert.deepEqual(data.map(x => x.stock_quantity), stocks);
        assert.doesNotMatch(JSON.stringify(data), /private/);
        const minimal = await readTool('product_list', {fields:['id']});
        assert.deepEqual(minimal.data, rows.map(({id}) => ({id})));
        for (const [i, stock] of stocks.entries()) {
            const { data: item } = await readTool('plu_get', {id:i+1});
            assert.equal(item.stock_state, expected[i]);
            assert.equal(item.stock, stock);
            assert.equal(item.buyingPrice, undefined);
        }
    });

    await t.test('product rankings use one bounded catalogue read with the same consent, never one per row', async t => {
        t.after(() => { readFixture = undefined; identity = {}; });
        const day = { from:'2026-11-25', to:'2026-11-25' };
        const totals = {gross_sales_amount:'11.00', refund_amount:'0.00', net_sales_amount:'11.00'};
        const cursor = 'demo.' + 'x'.repeat(43);
        const labels = [
            {id: 12, name: '  ', short_name: 'Tea'},
            {id: 8, name: ' Bread ', short_name: 'B', buying_price: 'private'},
            {id: 9, name: 'Unrelated', short_name: ''},
        ];
        let keys = ['8','12','72',null];
        let axis = 'product';
        let mode = 'ok';
        const requests = [];
        readFixture = url => {
            requests.push(url);
            if (url.pathname.endsWith('/products')) {
                if (mode === 'failed') return new Response(null, {status:503});
                if (mode === 'invalid') return Response.json({data:[{id:'wrong'}]});
                return Response.json({data: labels.filter(p=>!url.searchParams.has('id') ||
                    String(p.id) === url.searchParams.get('id')), pagination:{next_cursor:cursor}});
            }
            assert.equal(url.pathname,'/api/partner/v1/reports/sales-breakdown');
            return Response.json({
                data:keys.map(key => ({ key, ...totals, quantity:'2.00', order_count:1, product_name:'untrusted' })),
                summary:{ axis, top:null, group_count:keys.length, currency:'EUR', timezone:'+01:00',
                    period:{...day, start_at:'2026-11-25T00:00:00+01:00',end_at_exclusive:'2026-11-26T00:00:00+01:00'},
                    business_day:{opening_time:'00:00:00',date_field:'datevaleur'},cash_register_id:null, order_count:4,
                    complete:false, unallocated_order_count:1, totals }, pagination:{next_cursor:cursor},
            });
        };
        const rank = async count => {
            requests.length = 0;
            const report = await readTool('report_sales_breakdown', {...day, axis, cursor});
            assert.equal(requests.length, count);
            assert.equal(requests[0].searchParams.get('cursor'),cursor);
            assert.equal(report.pagination.next_cursor,cursor);
            assert.deepEqual(report.summary.totals, totals);
            assert.equal(report.summary.complete,false);
            assert.deepEqual(report.data.map(row=>row.key),keys);
            assert.doesNotMatch(JSON.stringify(report), /private|Unrelated|untrusted/);
            return report.data.map(row=>row.product_name);
        };
        assert.deepEqual(await rank(2),['Bread','Tea',null,null]);
        assert.deepEqual(Object.fromEntries(requests[1].searchParams),{shop_id:'20',fields:'id,name,short_name',limit:'200'});
        keys = ['8'];
        assert.deepEqual(await rank(2),['Bread']);
        assert.deepEqual(Object.fromEntries(requests[1].searchParams),{shop_id:'20',fields:'id,name,short_name',limit:'1',id:'8'});
        identity = {scope:'reports.read'};
        assert.deepEqual(await rank(1),[null]);
        identity = {};
        for (mode of ['failed','invalid']) assert.deepEqual(await rank(2),[null]);
        keys = ['0',null,'9007199254740993'];
        assert.deepEqual(await rank(1),[null,null,null]);
        keys = ['8'];
        axis = 'department';
        assert.deepEqual(await rank(1),[undefined]);
    });

    await t.test('a signed widget read validates the grant but embeds no shop data', async () => {
        const request = message('resources/read', { uri: 'ui://kash-essentiel/dashboard-v1.html' });
        const before = { checks, reads };
        const anonymous = await (await post(request, false)).json();
        const authenticated = await (await post(request)).json();
        assert.ok(anonymous.result?.contents[0].text);
        assert.deepEqual(authenticated.result, anonymous.result);
        assert.equal(checks, before.checks + 1);
        assert.equal(reads, before.reads);
    });
});
