import assert from 'node:assert/strict';
import { once } from 'node:events';
import { promises as fs } from 'node:fs';
import { test } from 'node:test';
import express from 'express';
import { mountKashOAuthMcp } from '../src/support/kashOAuthMcp.ts';
import { discoveryPage, importTrial } from '../src/support/toolDiscovery.ts';

async function fixture(t, mode, trace = false, trial = '') {
    const app = express();
    const before = process.env;
    try {
        process.env = { ...before, MCP_KASH_IMPORT_TRIAL: trial, MCP_KASH_TRACE_DISCOVERY: trace ? '1' : '0', MCP_KASH_OAUTH_ISSUER: 'https://issuer.example',
            MCP_KASH_OAUTH_RESOURCE: 'https://mcp.example/mcp', MCP_KASH_OAUTH_SERVICE_TOKEN: 'x'.repeat(64) };
        if (mode === undefined) delete process.env.MCP_KASH_MERCHANT_CATALOG;
        else process.env.MCP_KASH_MERCHANT_CATALOG = mode;
        mountKashOAuthMcp(app);
    } finally { process.env = before; }
    const server = app.listen(0, '127.0.0.1');
    t.after(() => server.close());
    await once(server, 'listening');
    return 'http://127.0.0.1:' + server.address().port;
}

for (const version of ['2025-11-25', '2026-07-28']) {
    test('Merchant import variants preserve tool definitions and partner isolation ' + version, async t => {
        const full = await fixture(t);
        const paged = await fixture(t, 'paged', true);
        const logs = [];
        t.mock.method(console, 'info', (label, record) => {
            if (label === 'Kash MCP discovery') logs.push(JSON.parse(record));
        });
        const compact = await fixture(t, 'read-only');
        const send = fetch;
        async function post(base, cursor, path = '/mcp', call, authenticated = false) {
            const method = call ? 'tools/call' : 'tools/list';
            const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
                'MCP-Protocol-Version': version };
            const params = call ? { name: call, arguments: {} } : { cursor };
            if (call || authenticated) headers.Authorization = 'Bearer mcp2_' + 'a'.repeat(80);
            if (version === '2026-07-28') {
                headers['Mcp-Method'] = method;
                if (call) headers['Mcp-Name'] = call;
                params._meta = { 'io.modelcontextprotocol/protocolVersion': version,
                    'io.modelcontextprotocol/clientInfo': { name: 'review', version: '1' },
                    'io.modelcontextprotocol/clientCapabilities': {} };
            }
            const res = await send(base + path, { method: 'POST', headers,
                body: JSON.stringify({ jsonrpc: '2.0', method, id: 1, params }) });
            return res.json();
        }
        const original = (await post(full)).result;
        assert.ok(original.tools.length > 190);
        const registered = new Set(original.tools.map(t => t.name));
        for (const name of registered) {
            assert.doesNotMatch(name, /^(plu|dept|dept_group|variation|variation_choice)_(add|edit|delete)$/);
        }
        for (const name of ['order_delete_draft', 'order_remove_draft_line', 'order_cancel_validated',
            'account_edit', 'payment_mode_add', 'payment_mode_delete', 'vat_add', 'vat_edit', 'vat_delete']) {
            assert.equal(registered.has(name), false, name);
        }
        for (const name of ['order_line_remove', 'order_draft_discard', 'order_return_create',
            'product_create', 'product_update', 'product_archive', 'product_dependencies', 'stock_receive',
            'account_show_infos', 'data_list_payments_modes', 'data_list_vats']) {
            assert.equal(registered.has(name), true, name);
        }
        // Check the actual discovery response, including the hosted metadata overrides.
        const byName = new Map(original.tools.map(tool => [tool.name, tool]));
        for (const [name, destructive, external] of [
            ['client_add', true, true], ['client_edit', true, false],
            ['product_create', false, true], ['product_update', true, true],
        ]) {
            const tool = byName.get(name);
            assert.ok(tool, name);
            const hints = tool.annotations;
            assert.deepEqual([hints.readOnlyHint, hints.destructiveHint, hints.openWorldHint, hints.idempotentHint],
                [false, destructive, external, true], name);
            assert.equal(tool.inputSchema.additionalProperties, false, name);
            if (name.startsWith('client_')) {
                const properties = tool.inputSchema.properties;
                const specific = name === 'client_add' ? ['confirmWelcomeEmail'] : ['id', 'confirm'];
                assert.deepEqual(Object.keys(properties).sort(),
                    ['name', 'surname', 'email', 'phone', 'idempotencyKey', ...specific].sort());
                assert.match(properties.name.description, /family name/i);
                assert.match(properties.surname.description, /given name/i);
                assert.doesNotMatch(JSON.stringify(tool), /passport|national id|identificationID|pieceID|birthDate|commentPrivate/i);
                if (name === 'client_add') assert.match(tool.description, /welcome|bienvenue/i);
            } else {
                assert.match(tool.description, /online|en ligne/i);
                assert.ok(tool.inputSchema.required.includes('confirm'));
                assert.ok(tool.inputSchema.required.includes('idempotency_key'));
                assert.equal(tool.inputSchema.properties.fields.additionalProperties, false);
                if (name === 'product_update') {
                    assert.ok(tool.inputSchema.required.includes('expected_version'));
                    assert.equal(tool.inputSchema.properties.fields.minProperties, 1);
                }
            }
        }
        for (const tool of original.tools) {
            assert(tool.title?.trim(), tool.name);
            assert.doesNotMatch(tool.title, /^tools\.[\w.]+$/, tool.name);
            assert.doesNotMatch(tool.description, /^tools\.[\w.]+$/, tool.name);
            assert.equal(tool.annotations.title, tool.title, tool.name);
            const references = tool.description.split(/[^a-zA-Z0-9_]+/).filter(n => n !== tool.name && registered.has(n));
            assert.deepEqual(references, [], tool.name);
            if (/^(mailbox_request_(send|reply)|timeline_(create|update)_event)$/.test(tool.name)) {
                assert.match(tool.description, /Kash\.click .* API/);
            }
        }
        assert.equal(original.nextCursor, undefined);
        const combined = [];
        const sizes = [];
        let cursor;
        do {
            const page = await post(paged, cursor);
            sizes.push(Buffer.byteLength(JSON.stringify(page)));
            assert.ok(sizes.at(-1) < 82 * 1024);
            assert.ok(page.result.tools.length);
            combined.push(...page.result.tools);
            cursor = page.result.nextCursor;
            assert.ok(combined.length <= original.tools.length);
        } while (cursor);
        assert.deepEqual(combined, original.tools);
        const subset = (await post(compact)).result;
        const names = ['inventory_balances', 'order_get', 'order_list', 'product_list', 'sales_summary', 'shop_get_capabilities'];
        assert.deepEqual(subset.tools.map(t => t.name).sort(), names);
        for (const tool of subset.tools) {
            assert.equal(tool.annotations.readOnlyHint, true);
            assert.deepEqual(tool, original.tools.find(t => t.name === tool.name));
        }
        t.diagnostic(JSON.stringify({ count: original.tools.length, full: Buffer.byteLength(JSON.stringify(original)), sizes,
            compact: Buffer.byteLength(JSON.stringify(subset)) }));
        const metadata = await (await send(compact + '/.well-known/oauth-protected-resource/mcp')).json();
        assert.deepEqual(metadata.scopes_supported, ['catalog.read', 'sales.read', 'reports.read']);
        for (const base of [paged, compact]) {
            assert.deepEqual(await post(base, undefined, '/mcp/partner'), await post(full, undefined, '/mcp/partner'));
        }
        assert.ok((await post(paged, 'expired')).error);
        assert.equal(logs.length, sizes.length + 1);
        assert.equal(logs[0].continuation, false);
        assert.equal(logs[0].more, true);
        assert.equal(logs.at(-2).more, false);
        assert.equal(logs.slice(0, -1).reduce((sum, item) => sum + item.count, 0), combined.length);
        assert.ok(!JSON.stringify(logs).includes('expired'));
        const calls = [];
        let shop = '123';
        t.mock.method(globalThis, 'fetch', async url => {
            calls.push(new URL(url).pathname);
            return Response.json({ active: true, iss: 'https://issuer.example', aud: 'https://mcp.example/mcp',
                scope: 'sales.write sales.read settings.write settings.read catalog.write catalog.read', exp: Math.floor(Date.now()/1000) + 600,
                token_ref: 'a'.repeat(64), shop_id: shop });
        });
        const blocked = await post(compact, undefined, '/mcp', 'order_create');
        assert.ok(blocked.error || blocked.result?.isError);
        assert.match(JSON.stringify(blocked), /not found|unknown tool|not registered/i);
        assert.deepEqual(calls, ['/oauth/introspect']);
        // A client may still hold the old 217-tool list. Even a grant with write
        // permissions cannot call a tool retired from the hosted registry.
        for (const old of ['account_edit', 'plu_add', 'plu_edit', 'dept_add', 'dept_edit']) {
            const rejected = await post(full, undefined, '/mcp', old);
            assert.ok(rejected.error || rejected.result?.isError, old);
            assert.match(JSON.stringify(rejected), /not found|unknown tool|not registered/i, old);
        }
        assert.ok(calls.every(path => path === '/oauth/introspect'));
        const now = Math.floor(Date.now() / 1000);
        for (const [seconds, variant] of [[0, 'count190'], [130, 'lightFull'], [250, undefined]]) {
            const base = await fixture(t, 'full', true, '123:' + (now - seconds));
            const read = async (auth = true) => (await post(base, undefined, '/mcp', undefined, auth)).result;
            shop = '123';
            const sample = await read();
            assert.equal(logs.at(-1).variant, variant);
            assert.equal(logs.at(-1).count, sample.tools.length);
            if (variant) t.diagnostic(JSON.stringify({ version, variant, count: sample.tools.length,
                resultBytes: Buffer.byteLength(JSON.stringify(sample)) }));
            if (variant === 'count190') {
                assert.equal(sample.tools.length, 190);
                assert.ok(Buffer.byteLength(JSON.stringify(sample)) > 512 * 1024);
                assert.deepEqual(sample.tools, original.tools.filter(tool => sample.tools.some(x => x.name === tool.name)));
                for (const name of names) assert.ok(sample.tools.some(tool => tool.name === name));
            } else if (variant === 'lightFull') {
                assert.deepEqual(sample.tools, original.tools.map(({ outputSchema, ...rest }) => rest));
                assert.ok(Buffer.byteLength(JSON.stringify(sample)) < 470301);
            } else assert.deepEqual(sample, original);
            shop = '124';
            assert.deepEqual(await read(), original);
            assert.deepEqual(await read(false), original);
            assert.deepEqual(await post(base, undefined, '/mcp/partner'), await post(full, undefined, '/mcp/partner'));
        }
        const staged = await fixture(t, 'full', true, '123:' + now + ':steps');
        let step = '6', reads = 0;
        const realRead = fs.readFile.bind(fs);
        t.mock.method(fs, 'readFile', async (file, ...args) => {
            if (file !== '/run/kash-mcp-import-' + now + '.step') return realRead(file, ...args);
            reads++;
            if (step === null) throw Error('missing');
            return step;
        });
        const read = async (auth = true) => (await post(staged, undefined, '/mcp', undefined, auth)).result;
        shop = '123';
        let previous = [];
        for (const n of [6, 12, 24, 48, 96, 100, 101, 116, 128, 160, 190, original.tools.length]) {
            step = String(n) + '\n';
            const sample = await read();
            assert.equal(logs.at(-1).variant, 'step' + n);
            assert.equal(sample.tools.length, n);
            const included = new Set(sample.tools.map(t => t.name));
            assert.equal(included.size, n);
            assert.deepEqual(sample.tools, original.tools.filter(tool => included.has(tool.name)));
            if (n === 6) assert.deepEqual([...included].sort(), names);
            if (n <= 116) assert(sample.tools.every(t => t.annotations.readOnlyHint));
            for (const name of previous) assert(included.has(name));
            previous = included;
        }
        step = '6:alternate';
        const alternate = await read();
        assert.equal(alternate.tools.length, 6);
        assert(alternate.tools.every(t => !names.includes(t.name) && t.annotations.readOnlyHint));
        step = '6:light';
        assert.deepEqual((await read()).tools, original.tools.filter(t => names.includes(t.name))
            .map(({outputSchema, ...rest}) => rest));
        step = '1';
        assert.deepEqual((await read()).tools.map(t => t.name), ['shop_get_capabilities']);
        const beforePublic = reads;
        shop = '124';
        assert.deepEqual(await read(), original);
        shop = '123';
        assert.deepEqual(await read(false), original);
        assert.deepEqual(await post(staged, undefined, '/mcp/partner'), await post(full, undefined, '/mcp/partner'));
        assert.equal(reads, beforePublic);
        for (step of [null, '', '0', '-1', String(original.tools.length + 1), '10:unknown', '6\n7']) assert.deepEqual(await read(), original);
    });
}

test('A diagnostic window only applies to its shop for two successive two-minute intervals', async () => {
    const config = '123:1800000000';
    const start = 1800000000000;
    for (const [delta, expected] of [[-1, undefined], [0, 'count190'], [119999, 'count190'],
        [120000, 'lightFull'], [239999, 'lightFull'], [240000, undefined]]) {
        assert.equal(await importTrial(config, '123', start + delta), expected);
    }
    for (const invalid of [undefined, '', '123', '123:abc', '124:1800000000']) {
        assert.equal(await importTrial(invalid, '123', start), undefined);
    }
    assert.equal(await importTrial(config, undefined, start), undefined);
});

test('The step file is only consulted within a fixed 14-minute window for the specified shop', async t => {
    let reads = 0;
    t.mock.method(fs, 'readFile', async () => { reads++; return '6'; });
    const config = '123:1800000000:steps', start = 1800000000000;
    for (const delta of [-1, 840000, 900000]) assert.equal(await importTrial(config, '123', start + delta), undefined);
    for (const shop of [undefined, '124']) assert.equal(await importTrial(config, shop, start), undefined);
    assert.equal(reads, 0);
    for (const delta of [0, 839999]) assert.deepEqual(await importTrial(config, '123', start + delta), {count:6, style:'step'});
    assert.equal(reads, 2);
});

test('Trace early 415 responses without recording raw input or changing the response', async t => {
    const base = await fixture(t, 'full', true);
    const silent = await fixture(t, 'full');
    const logs = [];
    t.mock.method(console, 'info', (label, record) => {
        if (label === 'Kash MCP discovery') logs.push(JSON.parse(record));
    });
    const accept = 'application/json, text/event-stream';
    for (const host of [silent, base]) {
        const res = await fetch(host + '/mcp', { method: 'POST', headers: { accept } });
        assert.equal(res.status, 415);
        assert.match((await res.json()).error.message, /application\/json/);
    }
    const res = await fetch(base + '/mcp', { method: 'POST', body: 'private-marker',
        headers: { accept, 'content-type': 'text/private-marker' } });
    assert.equal(res.status, 415);
    await res.text();
    assert.deepEqual(logs.map(l => [l.status, l.media, l.empty]), [[415, 'missing', true], [415, 'other', false]]);
    assert.ok(!JSON.stringify(logs).includes('private-marker'));
});

test('Reject unrecognised modes and obsolete page cursors', async t => {
    await assert.rejects(fixture(t, 'typo'), /MCP_KASH_MERCHANT_CATALOG/);
    const tools = ['a', 'b'].map(name => ({ name, description: 'é'.repeat(24000) }));
    const first = discoveryPage({ tools });
    assert.ok(first.nextCursor);
    assert.throws(() => discoveryPage({ tools: tools.reverse() }, first.nextCursor), { code: -32602 });
});
