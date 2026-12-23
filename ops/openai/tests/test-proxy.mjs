// Disposable Debian test container only. No external network or production credentials.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { protocols, rpc } from '/app/tests/buyer-http.mjs';

assert(existsSync('/.dockerenv') && process.cwd() === '/tests');
const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: ['ignore', 'inherit', 'inherit'] });
const hosts = { merchant: 'mcp.kash.click', partner: 'kash.click', nearby: 'nearby.kash.click' };
const domain = 'https://' + hosts.nearby;
const challenge = '/.well-known/openai-apps-challenge';
const cert = '/etc/letsencrypt/live/nearby.kash.click';
const crt = '/usr/local/share/ca-certificates/test-kash.crt';
const tls = 'ssl_certificate '+cert+'/fullchain.pem; ssl_certificate_key '+cert+'/privkey.pem;';
const routes = ['/mcp','/mcp/buyer','/mcp/partner','/mcp/buyer/server-card',
    '/.well-known/oauth-protected-resource/mcp/buyer','/.well-known/ai-catalog.json'];

function configure() {
    appendFileSync('/etc/hosts','\n127.0.0.1 '+Object.values(hosts).join(' ')+'\n');
    mkdirSync(cert, { recursive: true });
    run('openssl','req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1','-nodes','-days','1',
        '-subj','/CN=nearby.kash.click','-addext','subjectAltName='+Object.values(hosts).map(h=>'DNS:'+h).join(','),
        '-keyout',cert+'/privkey.pem','-out',cert+'/fullchain.pem');
    run('cp',cert+'/fullchain.pem',crt);
    run('update-ca-certificates');
    writeFileSync('/etc/letsencrypt/options-ssl-nginx.conf','ssl_protocols TLSv1.2 TLSv1.3;');
    run('openssl','genpkey','-genparam','-algorithm','DH','-pkeyopt','group:ffdhe2048',
        '-out','/etc/letsencrypt/ssl-dhparams.pem');
    writeFileSync('/etc/apache2/ports.conf','Listen 127.0.0.1:8080\nServerName kash.click\n');
    writeFileSync('/etc/apache2/sites-enabled/kash.conf',`<VirtualHost *:8080>
        ServerName kash.click
        DocumentRoot /var/www/html
        <Directory "/var/www/html/.well-known">
            Require all denied
        </Directory>
        AliasMatch "^/\\.well-known/oauth-authorization-server$" "/var/www/html/oauth.txt"
        Include /tests/apache/partner.conf
    </VirtualHost>`);
    writeFileSync('/var/www/html/oauth.txt','existing-oauth');
    run('apache2ctl','configtest');
    run('apache2ctl','start');
    const acme = '/var/www/kash-nearby-acme/.well-known/acme-challenge/';
    mkdirSync(acme,{recursive:true});
    writeFileSync(acme+'sample','acme-test');
    // Simulate existing merchant routes and the TLS terminator in front of Apache.
    writeFileSync('/tmp/nginx.conf',`events {}
    http {
        server {
            listen 443 ssl;
            server_name mcp.kash.click;
            ${tls}
            include /tests/nginx/merchant.conf;
            ${routes.map(path=>'location = '+path+' { return 200 "original:'+path+'"; }').join('\n')}
            location / { return 404; }
        }
        server {
            listen 443 ssl;
            server_name kash.click;
            ${tls}
            location / { proxy_set_header Host $host; proxy_pass http://127.0.0.1:8080; }
        }
        include /tests/nginx/nearby-http.conf;
        include /tests/nginx/nearby-https.conf;
    }`);
    run('nginx','-t','-c','/tmp/nginx.conf');
    run('nginx','-c','/tmp/nginx.conf');
}

function proof(action,role,input,ok=true) {
    const out=spawnSync('bash',['proof.sh',action,role],{input,encoding:'utf8'});
    assert.equal(out.status===0,ok,action+' '+role+' '+out.stderr);
    if(input.length>6) assert(!(out.stdout+out.stderr).includes(input));
}

async function checkProofs() {
    for(const [role,host] of Object.entries(hosts)) {
        const url='https://'+host+challenge;
        // Apache denies the entire path until the alias directory exists.
        const missing=(await fetch(url)).status;
        assert(missing===404 || (role==='partner' && missing===403),role+' missing proof');
        const value='test-only-'+role;
        for(const invalid of ['', 'with space', 'newline\r\n', '\uFEFFinvalid', '{"token":"x"}']) {
            proof('install',role,invalid,false);
        }
        proof('install',role,value);
        proof('install',role,value);
        proof('install',role,'different-value',false);
        proof('verify',role,value);
        proof('verify',role,'different-value',false);
        const head=await fetch(url,{method:'HEAD',redirect:'error'});
        assert.equal(head.status,200);
        assert.equal(head.headers.get('cache-control'),'no-store');
        assert.equal(head.headers.get('content-length'),String(value.length));
        assert.equal(await head.text(),'');
        assert([403,405].includes((await fetch(url,{method:'POST'})).status),role);
        for(const suffix of ['/extra','?extra=1','.bak']) {
            assert([403,404].includes((await fetch(url+suffix)).status),role+suffix);
        }
        console.log('PASS',role,'exact proof, no overwrite, HTTPS, HEAD and path isolation');
    }
    assert.equal((await fetch('http://nearby.kash.click'+challenge)).status,404);
    assert.equal(await (await fetch('http://nearby.kash.click/.well-known/acme-challenge/sample')).text(),'acme-test');
    for(const path of routes) {
        assert.equal(await (await fetch('https://mcp.kash.click'+path)).text(),'original:'+path);
    }
    assert.equal(await (await fetch('https://kash.click/.well-known/oauth-authorization-server')).text(),'existing-oauth');
    console.log('PASS existing route fixtures and ACME');
}

async function checkNearby() {
    const child=spawn(process.execPath,['build/buyer.js'],{cwd:'/app',env:{
        MCP_BUYER_NEARBY:'1', MCP_BUYER_PORT:'18789', MCP_BUYER_HOST:'127.0.0.1'
    },stdio:['ignore','pipe','inherit']});
    const exit=once(child,'exit');
    try {
        await Promise.race([once(child.stdout,'data',{signal:AbortSignal.timeout(60000)}),
            exit.then(()=>{throw Error('Nearby exited before startup');})]);
        const endpoint=domain+'/mcp';
        for(const path of ['/','/healthz','/mcp/','/mcp?test=1','/mcp/nearby',...routes.slice(1)]) {
            assert.equal((await rpc(domain+path,protocols[0],'tools/list')).status,404,path);
        }
        for(const headers of [{Authorization:'Bearer test'},{'X-Api-Key':'test'},{Origin:'https://mcp.kash.click'}]) {
            assert.equal((await rpc(endpoint,protocols[0],'tools/list',{},headers)).status,403);
        }
        for(const v of protocols) {
            const read=async (method,params)=>{
                const res=await rpc(endpoint,v,method,params,{Origin:domain});
                assert.equal(res.status,200,method);
                const result=await res.json();
                assert(result.result,JSON.stringify(result.error));
                return result.result;
            };
            const info=await read(v===protocols[0]?'initialize':'server/discover');
            const server=v===protocols[0]?info.serverInfo:info._meta['io.modelcontextprotocol/serverInfo'];
            assert.equal(server.name,'kash-nearby');
            assert.match(info.instructions,/Kash Nearby/);
            const {tools}=await read('tools/list');
            assert.deepEqual(tools.map(t=>t.name).sort(),['buyer_get_capabilities','get_shop','get_shop_catalog','get_shop_product','search_shops']);
            assert(tools.every(t=>t.annotations.readOnlyHint && t._meta.securitySchemes[0].type==='noauth'));
            const fields=tools.find(t=>t.name==='search_shops').inputSchema.properties;
            assert(!['latitude','longitude','radius_km'].some(k=>k in fields));
            const response=await read('tools/call',{name:'buyer_get_capabilities',arguments:{}});
            assert.equal(response.structuredContent.service,'kash-nearby');
            console.log('PASS Nearby',v,'discovery, five read-only tools, no GPS, capabilities');
        }
    } finally {
        child.kill();
        await exit;
    }
}

if (process.argv[2]==='check') {
    await checkProofs();
    await checkNearby();
} else {
    configure();
    run(process.execPath,'--use-system-ca','tests/test-proxy.mjs','check');
}
