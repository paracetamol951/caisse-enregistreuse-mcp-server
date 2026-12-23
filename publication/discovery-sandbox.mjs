// Standalone diagnostic process. No production config, API traffic or tool execution.
import express from 'express';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

Object.assign(process.env, {
    MCP_KASH_OAUTH_ISSUER: 'https://issuer.invalid',
    MCP_KASH_OAUTH_RESOURCE: 'https://sandbox.invalid/mcp',
    MCP_KASH_OAUTH_SERVICE_TOKEN: randomBytes(32).toString('hex'),
    MCP_KASH_OAUTH_ALLOWED_ORIGINS: '',
    MCP_KASH_TRACE_DISCOVERY: '1',
});
globalThis.fetch = async () => { throw Error('No upstream in discovery sandbox'); };
const { mountKashOAuthMcp } = await import('../src/support/kashOAuthMcp.ts');
const app = express();
app.disable('x-powered-by');
const prefix = '/' + randomBytes(16).toString('hex');
const allowed = new Set(['initialize', 'notifications/initialized', 'server/discover',
    'tools/list', 'ping', 'resources/list', 'resources/templates/list']);
const modes = ['full', 'paged', 'read-only'];
for (const mode of modes) {
    const child = express();
    child.disable('x-powered-by');
    process.env.MCP_KASH_MERCHANT_CATALOG = mode;
    child.use((req, res, next) => {
        if (req.url !== '/mcp') return res.sendStatus(404);
        if (req.method !== 'POST') return res.set('Allow', 'POST').sendStatus(405);
        if (req.headers.authorization || req.headers.cookie) return res.sendStatus(403);
        next();
    });
    child.use(express.json({ limit: '32kb', inflate: false }));
    child.use((req, res, next) => {
        if (Array.isArray(req.body) || !allowed.has(req.body?.method)) return res.sendStatus(403);
        next();
    });
    mountKashOAuthMcp(child);
    app.use(prefix + '/' + mode, child);
}
app.use((_req, res) => res.sendStatus(404));
app.use((_err, _req, res, _next) => res.sendStatus(400));
function loopbackCertificate() {
    const dir = mkdtempSync(join(tmpdir(), 'kash-mcp-tls-'));
    const key = join(dir, 'loopback.key');
    const cert = join(dir, 'loopback.crt');
    try {
        execFileSync(process.env.OPENSSL_BIN || 'openssl', [
            'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
            '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost',
            '-keyout', key, '-out', cert,
        ], { windowsHide: true, stdio: 'pipe' });
        return { key: readFileSync(key), cert: readFileSync(cert) };
    } finally {
        rmSync(key, { force: true });
        rmSync(cert, { force: true });
        rmdirSync(dir);
    }
}
const tls = process.argv.includes('--https') ? loopbackCertificate() : undefined;
const server = (tls ? https.createServer(tls, app) : http.createServer(app)).listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = (tls ? 'https' : 'http') + '://127.0.0.1:' + server.address().port;
function post(path, body, extra = {}) {
    return new Promise((resolve, reject) => {
        const req = (tls ? https : http).request(origin + path, { ca: tls?.cert, method: 'POST', headers: {
            'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
            'MCP-Protocol-Version': '2025-11-25', ...extra,
        } }, res => {
            let data = '';
            res.setEncoding('utf8');
            res.on('data', chunk => { data += chunk; });
            res.on('end', () => resolve({ status: res.statusCode, data }));
        });
        req.on('error', reject);
        req.end(JSON.stringify(body));
    });
}
const list = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} };
let baseline;
for (const mode of modes) {
    const route = prefix + '/' + mode + '/mcp';
    const call = { ...list, method: 'tools/call', params: { name: 'shop_get_capabilities' } };
    assert.equal((await post(route, call)).status, 403);
    assert.equal((await post(route, [list, call])).status, 403);
    assert.equal((await post(route, list, { Authorization: 'Bearer test' })).status, 403);
    assert.equal((await post(route, list, { Cookie: 'test=1' })).status, 403);
    assert.equal((await post(route + '/partner', list)).status, 404);
    const init = await post(route, { ...list, method: 'initialize', params: {
        protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'Kash review', version: '1' },
    } });
    const info = JSON.parse(init.data).result.serverInfo;
    assert.equal(info.name, 'kash-catalog');
    const result = JSON.parse((await post(route, list)).data).result;
    assert.ok(result.tools.length);
    assert.equal(Boolean(result.nextCursor), mode === 'paged');
    if (mode === 'read-only') assert.equal(result.tools.length, 6);
    const tools = [...result.tools];
    const seen = new Set();
    let cursor = result.nextCursor;
    while (cursor) {
        assert.ok(!seen.has(cursor));
        seen.add(cursor);
        const page = JSON.parse((await post(route, { ...list, params: { cursor } })).data).result;
        tools.push(...page.tools);
        cursor = page.nextCursor;
    }
    assert.equal(new Set(tools.map(t => t.name)).size, tools.length);
    if (mode === 'full') baseline = tools;
    if (mode === 'paged') assert.deepEqual(tools, baseline);
    console.log(info.version, mode, tools.length, 'tools in', seen.size + 1, 'pages');
}
assert.equal((await post('/mcp', list)).status, 404);
if (process.argv.includes('--serve')) {
    console.log(JSON.stringify({ origin, prefix, modes }));
    setTimeout(() => { server.close(); server.closeAllConnections(); }, 30 * 60_000).unref();
} else {
    server.close();
    console.log('Discovery checks passed');
}
