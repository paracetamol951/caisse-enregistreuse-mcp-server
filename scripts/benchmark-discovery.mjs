// Run in a fresh process for each build. Only public discovery on loopback.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import http from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import express from 'express';

if (!global.gc) throw new Error('Use node --expose-gc scripts/benchmark-discovery.mjs [build directory]');
const directory = process.argv[2] || 'build';
process.env.MCP_KASH_OAUTH_ISSUER = 'https://issuer.example';
process.env.MCP_KASH_OAUTH_RESOURCE = 'https://mcp.example/mcp';
process.env.MCP_KASH_OAUTH_SERVICE_TOKEN = 'x'.repeat(64);
globalThis.fetch = () => { throw new Error('Unexpected upstream request'); };
const { mountKashOAuthMcp } = await import(pathToFileURL(resolve(directory, 'support/kashOAuthMcp.js')));
const app = express();
mountKashOAuthMcp(app);
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const agent = new http.Agent({ keepAlive: true });
const port = server.address().port;
const round = value => Math.round(value * 10) / 10;
const median = values => round(values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]);
function heapMiB() {
    global.gc();
    return round(process.memoryUsage().heapUsed / 1048576);
}

async function measure(path, version) {
    const modern = version === '2026-07-28';
    const headers = {
        'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': version, ...(modern && { 'Mcp-Method': 'tools/list' }),
    };
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: modern ? { _meta: {
        'io.modelcontextprotocol/protocolVersion': version,
        'io.modelcontextprotocol/clientInfo': { name: 'local-benchmark', version: '1' },
        'io.modelcontextprotocol/clientCapabilities': {},
    } } : {} });
    let reference;
    async function request(encoding = 'identity') {
        const start = performance.now();
        const req = http.request({ host: '127.0.0.1', port, agent, path, method: 'POST',
            headers: { ...headers, 'Accept-Encoding': encoding }, signal: AbortSignal.timeout(30000) });
        req.end(body);
        const [response] = await once(req, 'response');
        const chunks = [];
        for await (const chunk of response) chunks.push(chunk);
        const bytes = Buffer.concat(chunks);
        const ms = performance.now() - start;
        assert.equal(response.statusCode, 200);
        const coding = response.headers['content-encoding'] ?? 'identity';
        const raw = coding === 'gzip' ? gunzipSync(bytes) : bytes;
        reference ??= raw;
        assert.ok(reference.equals(raw), 'Discovery output changed');
        return { ms, coding, bytes: bytes.length };
    }
    const before = heapMiB();
    const cold = await request();
    await request();
    const times = [];
    const cpu = process.cpuUsage();
    for (let n = 0; n < 9; n++) times.push((await request()).ms);
    const used = process.cpuUsage(cpu);
    const concurrent = [];
    const start = performance.now();
    for (let wave = 0; wave < 3; wave++) {
        const group = await Promise.all(Array.from({ length: 4 }, () => request()));
        concurrent.push(...group.map(r => r.ms));
    }
    const elapsed = performance.now() - start;
    const encoded = [];
    for (let n = 0; n < 5; n++) encoded.push(await request('gzip'));
    const gzip = encoded[0];
    const after = heapMiB();
    const tools = JSON.parse(reference).result.tools;
    console.log(JSON.stringify({
        directory, node: process.version, path, version, tools: tools.length,
        sha256: createHash('sha256').update(reference).digest('hex'),
        bytes: reference.length, encoding: gzip.coding, wireBytes: gzip.bytes,
        negotiatedMedianMs: median(encoded.map(r => r.ms)),
        firstMs: round(cold.ms), medianMs: median(times), cpuMsPerRequest: round((used.user + used.system) / 9000),
        concurrentMedianMs: median(concurrent), concurrentPerSecond: round(12000 / elapsed),
        peakRssMiB: round(process.resourceUsage().maxRSS / 1024), heapBeforeMiB: before, heapAfterMiB: after,
    }));
}
try {
    for (const path of ['/mcp', '/mcp/partner']) {
        for (const version of ['2026-07-28', '2025-11-25']) await measure(path, version);
    }
} finally {
    agent.destroy();
    server.close();
}
