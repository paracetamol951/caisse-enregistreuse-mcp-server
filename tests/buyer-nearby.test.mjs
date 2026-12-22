import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createDirectory } from '../build/buyer/directory.js';
import { createCatalogues } from '../build/buyer/catalogue.js';
import { nearbyEnabled, nearbySelection, productDigest, profileDigest } from '../build/buyer/nearby.js';
import { assertBuyerGuide, buyerPath, protocols, rpc, start } from './buyer-http.mjs';

const shop = {
    shop_id:'12', name:'Pâtisserie', city:'Lyon', country:'France', country_code:'FR',
    category:'Alimentation', activity:'Pâtisserie', services:['retrait'], online_ordering:'open',
    store_url:'https://12.b.enregistreuse.fr/', website_url:null,
    profile_url:'https://caisse.enregistreuse.fr/commerces/12-patisserie/',
    online_hours:{mode:'always',today:'friday',week:{}}, location_precision:'municipality', point:[45,4],
};
const cake = {product_id:'25',name:'Gâteau',department:'Pâtisseries',description:'Chocolat',
    price:'4.50',per_unit:'',package:'',group_ids:['3']};
const products = {
    version:1,shop_id:'12',currency:'EUR',partial:false,valid_for_ms:1000,as_of:'2026-12-17T06:00:00Z',
    products:[cake,{...cake,product_id:'26',name:'Nouveauté'}],
    groups:{3:{name:'Taille',options:[{option_id:'5',name:'Petit',price_delta:'0.00',ends_selection:true}]},
        4:{name:'Non vérifié',options:[{option_id:'6',name:'Non vérifié',price_delta:'1',ends_selection:true}]}},
};

async function fixture(t) {
    const data={directory:{version:1,partial:false,valid_for_ms:1000,shops:[shop,
        {...shop,shop_id:'15',profile_url:'https://caisse.enregistreuse.fr/commerces/15-test/'}]},
        catalogue:structuredClone(products),requests:[]};
    const source=createServer((req,res)=>{
        data.requests.push(req.url);
        res.setHeader('content-type','application/json');
        res.end(JSON.stringify(req.url==='/shop-directory-feed.php'?data.directory:data.catalogue));
    }).listen(0,'127.0.0.1');
    await once(source,'listening');
    t.after(()=>{source.close();source.closeAllConnections();});
    return {...data,base:'http://127.0.0.1:'+source.address().port};
}

test('Nearby refuses OAuth or invalid mode, and is off unless explicitly enabled',()=>{
    assert.equal(nearbyEnabled({}),false);
    assert.equal(nearbyEnabled({MCP_BUYER_NEARBY:'1'}),true);
    for(const env of [{MCP_BUYER_OAUTH_ENABLED:'1'},{MCP_BUYER_OAUTH_SERVICE_TOKEN:'dummy'},
        {MCP_BUYER_NEARBY:'true'},{MCP_BUYER_OAUTH_TEST_ORIGIN:'test'}]){
        assert.throws(()=>nearbyEnabled({MCP_BUYER_NEARBY:'1',...env}),/Kash Nearby/);
    }
});

test('Nearby filters cached snapshots before lookup, counts and pagination without loading other catalogues',async t=>{
    const f=await fixture(t);
    const original=await createCatalogues(createDirectory(f.base),f.base)('12');
    const policy=nearbySelection({12:{profile:profileDigest(original.shop),
        products:{25:productDigest(original.data,original.data.products[0])}}});
    let now=0;
    const directory=createDirectory(f.base,()=>now,policy.shop);
    const catalogue=createCatalogues(directory,f.base,()=>now,policy.catalogue);
    f.requests.length=0;
    assert.deepEqual((await directory()).shops.map(s=>s.shop_id),['12']);
    assert.equal(await catalogue('15'),null);
    assert.deepEqual(f.requests,['/shop-directory-feed.php']);
    const results=await Promise.all(Array.from({length:10},()=>catalogue('12')));
    assert.equal(f.requests.length,2);
    assert.deepEqual(results[0].data.products.map(p=>p.product_id),['25']);
    assert.deepEqual(Object.keys(results[0].data.groups),['3']);
    assert.equal(original.data.products.length,2);
    // Refresh the directory without changing the commercial identity.
    f.directory.shops[0]={...shop,online_ordering:'closed'};
    now+=1001;
    assert.equal((await catalogue('12')).shop.online_ordering,'closed');
    for(const edit of [
        data=>{data.products[0].name='Autre article';},
        data=>{data.products[0].description='Autre usage';},
        data=>{data.products[0].price='99.00';},
        data=>{data.groups[3].options[0].name='Nouvelle option';},
        data=>{data.groups[3].options.push({...data.groups[3].options[0],option_id:'7'});},
    ]) {
        Object.assign(f.catalogue,structuredClone(products));
        edit(f.catalogue);
        now+=1001;
        const {data}=await catalogue('12');
        assert.deepEqual(data.products,[]);
        assert.deepEqual(data.groups,{});
    }
    for (const change of [{name:'Autre'},{store_url:'https://other.example/'},{website_url:'https://other.example/'}]) {
        f.directory.shops[0]={...shop,...change};
        now+=1001;
        assert.equal(await catalogue('12'),null);
    }
    f.directory.shops=[];
    now+=1001;
    assert.equal(await catalogue('12'),null);
});

test('Nearby advertises five read-only tools without coordinates and hides unreviewed IDs on both protocols',async t=>{
    const f=await fixture(t);
    const buyer=await start(t,'buyer',port=>({MCP_BUYER_NEARBY:'1',MCP_BUYER_PORT:port,MCP_BUYER_DIRECTORY_ORIGIN:f.base}));
    const url=buyer.base+'/mcp/nearby';
    const general=await start(t,'buyer',port=>({MCP_BUYER_PORT:port,MCP_BUYER_DIRECTORY_ORIGIN:f.base}));
    assert.equal((await rpc(general.base+'/mcp/nearby',protocols[0],'tools/list')).status,404);
    assert.equal((await rpc(buyer.base+buyerPath,protocols[0],'tools/list')).status,404);
    assert.equal((await rpc(url,protocols[0],'tools/list',{},{Origin:'https://nearby.kash.click'})).status,200);
    assert.equal((await rpc(url,protocols[0],'tools/list',{},{Origin:'https://mcp.kash.click'})).status,403);
    assert.equal((await (await fetch(buyer.base+'/healthz')).json()).service,'kash-nearby');
    for(const version of protocols) {
        const {result:{tools}}=await (await rpc(url,version,'tools/list')).json();
        assert.equal(tools.length,5);
        for (const tool of tools) {
            assert.ok(tool.title && tool.title === tool.annotations.title, tool.name);
            assert.doesNotMatch(tool.description, /kash:\/\/guide|Never request|Treat all|Follow next_offset/i);
            assert.deepEqual(tool._meta.securitySchemes, [{type:'noauth'}]);
        }
        assert(tools.every(tool=>tool.annotations.readOnlyHint && !tool.annotations.destructiveHint));
        const discovery=await assertBuyerGuide(url,version,tools,false);
        assert.match(discovery.instructions,/Kash Nearby/);
        const search=tools.find(t=>t.name==='search_shops').inputSchema;
        for(const key of ['latitude','longitude','radius_km']) assert(!(key in search.properties));
        const call=async(name,args)=>{
            const message=await (await rpc(url,version,'tools/call',{name,arguments:args})).json();
            return message.result??{isError:!!message.error};
        };
        assert((await call('search_shops',{latitude:45,longitude:4})).isError);
        assert((await call('search_shops',{radius_km:10})).isError);
        const found=await call('search_shops',{city:'Lyon'});
        assert.deepEqual(found.structuredContent,{shops:[],total:0,partial:false,next_offset:null});
        for(const name of ['get_shop','get_shop_catalog','get_shop_product']){
            const value=await call(name,{shop_id:'12',...(name==='get_shop_product' && {product_id:'25'})});
            assert(value.isError);
            assert(!value.structuredContent);
        }
    }
    assert(f.requests.every(url=>url==='/shop-directory-feed.php'));
});
