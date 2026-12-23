import {test} from 'node:test';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import express from 'express';
import {randomBytes} from 'node:crypto';
import {mountKashEssentialMcp} from '../build/support/kashOAuthMcp.js';

const coreNames=new Set([
  'shop_get_capabilities','sales_summary','report_vat','report_sales_breakdown',
  'order_list','order_get','product_list','inventory_balances','plu_get',
  'data_list_pending_orders','timeline_sales','timeline_get_range',
]);

test('The twelve core Essential tool descriptions are factual in FR and EN', async t => {
  const keys=['MCP_LANG','MCP_KASH_OAUTH_RESOURCE','MCP_KASH_OAUTH_SERVICE_TOKEN','MCP_KASH_ESSENTIAL_SERVICE_TOKEN',
    'MCP_KASH_OAUTH_ISSUER','MCP_KASH_MERCHANT_CATALOG','MCP_KASH_IMPORT_TRIAL'];
  const saved=new Map(keys.map(k=>[k,process.env[k]]));
  t.after(()=>{for(const [k,v] of saved) if(v===undefined) delete process.env[k]; else process.env[k]=v;});
  for(const key of keys) delete process.env[key];
  process.env.MCP_KASH_ESSENTIAL_SERVICE_TOKEN=randomBytes(32).toString('base64url');
  const app=express();
  mountKashEssentialMcp(app,undefined,'https://issuer.example');
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>{server.close();server.closeAllConnections();});
  await once(server,'listening');
  for(const lang of ['fr','en']) await t.test(lang,async()=>{
    process.env.MCP_LANG=lang;
    const res=await fetch('http://127.0.0.1:'+server.address().port+'/mcp',{method:'POST',
      headers:{'MCP-Protocol-Version':'2025-11-25','Content-Type':'application/json',Accept:'application/json, text/event-stream'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list',params:{}})});
    assert.equal(res.status,200);
    const {result:{tools,nextCursor}}=await res.json();
    assert.equal(nextCursor,undefined);
    const core=tools.filter(tool=>coreNames.has(tool.name));
    assert.equal(new Set(core.map(tool=>tool.name)).size,coreNames.size);
    const fields=Object.fromEntries(tools.map(x=>[x.name,x.description]));
    const otherTools=new RegExp('\\b('+Object.keys(fields).join('|')+')\\b','i');
    for(const {name,description,annotations} of core) {
      assert.equal(annotations.readOnlyHint,true);
      assert.ok(description.length>20,name);
      assert.doesNotMatch(description,otherTools,name);
      assert.doesNotMatch(description,/(?:^|[.!?] )(?:ne pas|ne jamais|never|do not|check |compare |use |vérifier |utiliser |distinguer |lire |signaler )|must not|https?:\/\/|[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/iu,name);
    }
    for (const [name, terms] of Object.entries({
      order_list:['invoiceNumber','orderID','status=validated'],report_sales_breakdown:['summary.complete','key','product_name'],
      timeline_sales:['covered_days','days','null'],shop_get_capabilities:['business_day','opening_time','timezone'],
      report_vat:['summary.complete'],product_list:['expiryTo','stock_state','stock_quantity'],
      inventory_balances:['stockStatus=out','stock_status=untracked','tracked=false'],plu_get:['stock_state','null','−1'],
    })) for(const term of terms) assert.ok(fields[name].includes(term),name+' missing '+term);
  });
});
