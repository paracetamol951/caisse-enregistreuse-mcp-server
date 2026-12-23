import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import {start, rpc, protocols} from './buyer-http.mjs';
import {ListToolsResultSchema} from '@modelcontextprotocol/sdk/types.js';
import {claudeMerchantTool} from '../build/support/claudeMerchantCatalog.js';
import {mountKashOAuthMcp} from '../build/support/kashOAuthMcp.js';
import express from 'express';

const require=createRequire(import.meta.url);
const Ajv=require('ajv/dist/2020');
const addFormats=require('ajv-formats');
const bytes=x=>Buffer.byteLength(JSON.stringify(x));
const config=mode=>port=>({
    PORT:port, MCP_LANG:'en', MCP_KASH_OAUTH_RESOURCE:'https://mcp.example/mcp',
    MCP_KASH_OAUTH_ISSUER:'https://issuer.example',
    MCP_KASH_OAUTH_SERVICE_TOKEN:'s'.repeat(64), MCP_KASH_MERCHANT_CATALOG:mode
});
const dashboard='ui://kash-click/merchant-dashboard-v1.html';

test('Claude presentation is opt-in and does not change validation in the registry',()=>{
    const source={name:'noop',title:'Example',description:'D',inputSchema:{
        type:'object',properties:{
            id:{anyOf:[{type:'integer',exclusiveMinimum:0,maximum:12},{type:'string',pattern:'^[1-9]$'}]},
            keep:{anyOf:[{type:'integer',multipleOf:2},{type:'string'}]},
            cursor:{type:'string',description:'Custom cursor restrictions must stay.'},
            date:{type:'string',format:'date',pattern:'^2026-'},
            confirmed:{type:'boolean',const:true,description:'Verify the exact change.'}
        }
    },annotations:{title:'Example',readOnlyHint:false,idempotentHint:true},outputSchema:{type:'object'},
    _meta:{securitySchemes:[{type:'oauth2',scopes:['catalog.write']}]}};
    const copy=structuredClone(source), out=claudeMerchantTool(source);
    assert.deepEqual(source,copy);
    assert.deepEqual(out.inputSchema.properties.id,{type:['integer','string'],minimum:1,maximum:12,pattern:'^[1-9]$'});
    for(const key of ['date','confirmed','keep','cursor'])assert.deepEqual(out.inputSchema.properties[key],source.inputSchema.properties[key]);
    assert.deepEqual(out.annotations,source.annotations);
    assert.deepEqual(out._meta,source._meta);
    assert(!out.outputSchema);
});

test('Claude mode rejects incompatible discovery settings',t=>{
    const previous={...process.env};
    t.after(()=>{process.env=previous});
    process.env={...previous,...config('claude')('0'),MCP_LANG:'fr'};
    assert.throws(()=>mountKashOAuthMcp(express()),/requires English/);
    process.env.MCP_LANG='en';
    process.env.MCP_KASH_IMPORT_TRIAL='1111:1234567890';
    assert.throws(()=>mountKashOAuthMcp(express()),/no import trial/);
});

function compareSchema(a,b,ajv,counts,field=''){
    if(a===b)return;
    if(!a||!b||typeof a!=='object'||typeof b!=='object')assert.deepEqual(a,b);
    if(a.$schema&&!b.$schema){assert.equal(a.$schema,'http://json-schema.org/draft-07/schema#');delete a.$schema}
    if(a.description!==b.description){
        assert(['format','from','to','cash_register_id','idempotencyKey','idempotency_key','cursor'].includes(field),field);
        if(['from','to'].includes(field))assert(b.description&&(/inclusive/i.test(b.description)===/inclusive/i.test(a.description)));
        if(/resend/i.test(a.description))assert.fail('specific resend warning removed');
        delete a.description;delete b.description;
    }
    if(a.type==='string'&&a.format==='date'&&a.pattern&&!b.pattern){
        assert.equal(b.format,'date');
        if(!counts.dates++){
            const valid=ajv.compile(a),compact=ajv.compile(b);
            for(let y=2000;y<2400;y++)for(let m=1;m<=12;m++)for(let d=0;d<=32;d++){
                const val=[y,('0'+m).slice(-2),('0'+d).slice(-2)].join('-');
                assert.equal(valid(val),compact(val),val);
            }
            for(const val of ['','0000-02-29','2023-02-29','2026-00-01','2026-13-01','2026-10-11T00:00:00Z','2026-1-1','2026-06-30\n'])
                assert.equal(valid(val),compact(val),val);
        }
        delete a.pattern;
    }
    if(a.anyOf && !b.anyOf){
        counts.unions++;
        const old=ajv.compile(a), next=ajv.compile(b);
        const limit=b.maximum;
        for(const v of [null,{},[],true,false,0,-1,1,1.5,limit,limit+1,'','01','0','1','42','1.25','-1','a','0.1234567','999999999999999999999'])
            assert.equal(next(v),old(v),field+' '+JSON.stringify(v));
        const [text,num]=[a.anyOf.find(s=>s.type==='string'),a.anyOf.find(s=>s.type!=='string')];
        assert.deepEqual(a.description,b.description);
        delete a.description;delete b.description;
        assert.deepEqual(Object.keys(a),['anyOf']);
        const expected={...num,...text,type:[num.type,'string']};
        if(num.type==='integer'&&num.exclusiveMinimum===0){
            delete expected.exclusiveMinimum;expected.minimum=1;
        }
        assert.deepEqual(b,expected);return;
    }
    assert.deepEqual(Object.keys(a).sort(),Object.keys(b).sort(),field);
    for(const k of Object.keys(a))compareSchema(a[k],b[k],ajv,counts,k);
}

test('Both transports expose the 198 tools with the same rights, confirmations and widget links', {timeout:120000},async t=>{
    const catalog=await start(t,'index',config('claude'));
    const full=await start(t,'index',config('full'));
    for(const v of protocols)await t.test(v,async()=>{
        const result=async(server,method,params={},suffix='')=>{
            const r=await rpc(server.base+'/mcp'+suffix,v,method,params);
            assert.equal(r.status,200);
            const json=await r.json();assert(json.result);return json.result;
        };
        const tools=await result(catalog,'tools/list');
        const original=await result(full,'tools/list');
        ListToolsResultSchema.parse(tools);
        const hello=await result(catalog,v===protocols[0]?'initialize':'server/discover');
        assert.match(hello.instructions,/idempotency_key/);
        assert.match(hello.instructions,/require confirmation/);
        assert.doesNotMatch(hello.instructions,/kash:\/\/|shop_get_capabilities|purchase_capabilities|summarize/i);
        assert.equal(tools.tools.length,198);
        assert.equal(tools.tools.filter(t=>t.annotations.readOnlyHint).length,121);
        assert.equal(tools.tools.filter(t=>t._meta.ui).length,9);
        const counts={dates:0,unions:0};
        const ajv=addFormats(new Ajv({strict:false}));
        for(const [i,t] of tools.tools.entries()){
            const prev=original.tools[i];
            assert.equal(t.name,prev.name);assert.equal(t.description,prev.description);
            assert.equal(t.annotations.title,prev.title);assert(t.annotations.title);
            const hints={...prev.annotations};if(hints.readOnlyHint)delete hints.idempotentHint;
            assert.deepEqual(t.annotations,hints);assert.deepEqual(t._meta,prev._meta);
            assert.deepEqual(t._meta.securitySchemes,prev.securitySchemes);
            assert(!t.outputSchema);assert(bytes(t)<100000);
            ajv.compile(t.inputSchema);
            compareSchema(structuredClone(prev.inputSchema),structuredClone(t.inputSchema),ajv,counts);
        }
        assert.equal(counts.dates,59);
        assert(counts.unions>100);
        const size=bytes({tools:tools.tools,instructions:hello.instructions});
        console.log(v,size,'bytes including instructions',counts);
        assert(size<247000);
        assert.deepEqual(await result(catalog,'tools/list',{},'/partner'),await result(full,'tools/list',{},'/partner'));
        assert.deepEqual(await result(catalog,'resources/read',{uri:dashboard}),await result(full,'resources/read',{uri:dashboard}));
        assert.deepEqual(await result(catalog,'tools/list'),tools);
        for(const tool of tools.tools){
            const r=await rpc(catalog.base+'/mcp',v,'tools/call',{name:tool.name,arguments:{}});
            assert.equal(r.status,401,tool.name);await r.text();
        }
    });
});
