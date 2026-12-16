import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import { buffer } from 'node:stream/consumers';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import express from 'express';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { mountKashOAuthMcp } from '../src/support/kashOAuthMcp.ts';

// node:http exposes the actual wire bytes and does not add Accept-Encoding.
async function post(url, version, id, encoding, { malformed = false, unauthorized = false } = {}) {
    const modern = version === '2026-07-28';
    const headers = {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': version,
    };
    if (modern) headers['Mcp-Method'] = 'tools/list';
    if (encoding !== undefined) headers['Accept-Encoding'] = encoding;
    if (unauthorized) headers.Authorization = 'Bearer invalid';
    const params = modern ? { _meta: {
        'io.modelcontextprotocol/protocolVersion': version,
        'io.modelcontextprotocol/clientInfo': { name: 'kash-compression-test', version: '1' },
        'io.modelcontextprotocol/clientCapabilities': {},
    } } : {};
    const req = request(url, { method: 'POST', headers });
    const incoming = once(req, 'response');
    req.end(malformed ? '{' : JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/list', params }));
    const [res] = await incoming;
    const body = await buffer(res);
    assert.match(res.headers['cache-control'], /\bno-store\b/i);
    if (res.headers['content-length'] !== undefined) {
        assert.equal(Number(res.headers['content-length']), body.length);
    }
    return { status: res.statusCode, headers: res.headers, body };
}

test('HTTP tool discovery negotiates gzip for successful catalogs only', async t => {
    let builds = 0;
    const requestRegistry = Client.prototype.request;
    t.mock.method(Client.prototype, 'request', function (message, ...args) {
        if (message.method === 'tools/list') builds++;
        return requestRegistry.call(this, message, ...args);
    });
    t.mock.method(Client.prototype, 'listTools', () => assert.fail('Disposable clients must not compile output validators'));
    const config = {
        MCP_KASH_OAUTH_ISSUER: 'https://issuer.example',
        MCP_KASH_OAUTH_RESOURCE: 'https://mcp.example/mcp',
        MCP_KASH_OAUTH_SERVICE_TOKEN: 's'.repeat(64),
    };
    for (const [name, value] of Object.entries(config)) {
        const previous = process.env[name];
        t.after(() => {
            if (previous === undefined) delete process.env[name];
            else process.env[name] = previous;
        });
        process.env[name] = value;
    }
    const app = express();
    mountKashOAuthMcp(app);
    const server = app.listen(0, '127.0.0.1');
    t.after(() => server.close());
    await once(server, 'listening');
    for (const path of ['/mcp', '/mcp/partner']) {
        const url = 'http://127.0.0.1:' + server.address().port + path;
        for (const version of ['2025-11-25', '2026-07-28']) {
            await t.test(path + ' over ' + version, async () => {
                const before = builds;
                async function catalog(id, encoding, gzip = false) {
                    const { status, headers, body } = await post(url, version, id, encoding);
                    assert.equal(status, 200);
                    assert.match(headers.vary, /(?:^|,)\s*accept-encoding\s*(?:,|$)/i);
                    assert.equal(headers['content-encoding'], gzip ? 'gzip' : undefined);
                    const decoded = gzip ? gunzipSync(body) : body;
                    if (gzip) assert.ok(body.length < decoded.length);
                    const rpc = JSON.parse(decoded);
                    assert.equal(rpc.id, id);
                    assert.ok(rpc.result.tools.length);
                    return decoded;
                }

                const original = await catalog(0, undefined);
                assert.ok((await catalog(0, 'br, gzip', true)).equals(original));
                const next = await catalog('next', 'gzip', true);
                assert.ok((await catalog('next', 'gzip;q=0, *;q=1')).equals(next));
                assert.ok((await catalog('next', 'br')).equals(next));
                assert.equal(builds - before, 1, 'one public list build per profile and protocol');

                for (const [options, expected] of [[{ unauthorized: true }, 401], [{ malformed: true }, 400]]) {
                    const { status, headers, body } = await post(url, version, 1, 'gzip', options);
                    assert.equal(status, expected);
                    assert.equal(headers['content-encoding'], undefined);
                    assert.ok(JSON.parse(body).error);
                }
            });
        }
    }
});
