import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import express from 'express';

const dates = { from: '2026-12-01', to: '2026-12-03' };
const version = 'a'.repeat(64);
const expected = { event_id: 8, expected_version: version };
const confirmed = { ...expected, confirmed: true };
const event = {
    id: 8, shop_id: 42, title: 'Crédits premium', business_date: dates.from, occurred_at: null,
    url: null, integration_id: 'tarot', external_id: 'post-17',
    created_at: '2026-12-01 09:00:00.000000', updated_at: '2026-12-01 09:00:00.000000',
    archived_at: null, group_ids: [3], register_ids: [22], version,
};
const sales = {
    ...dates, cashbox_id: null, currency: 'EUR', granularity: 'day', covered_days: 1, data: [
        { from: dates.from, to: '2026-12-02', net_sales: '0.00000', days: 1, covered_days: 1 },
        { from: '2026-12-02', to: dates.to, net_sales: null, days: 1, covered_days: 0 },
    ],
};
const growth = {
    ...dates, cashbox_id: 22, data: [{
        event_id: 8, title: event.title, business_date: event.business_date, next_event_id: 9,
        next_business_date: '2026-12-12', next_title: 'Autre groupe', duration_days: 11,
        sample_days: 5, growth_pct_30d: 34.25, status: 'calculated',
    }],
};
const createEvent = {
    title: event.title, business_date: event.business_date, group_ids: [3], register_ids: [22],
    integration_id: event.integration_id, external_id: event.external_id,
};

test('STDIO uses a managed key for all 14 timeline tools and protects confirmed and versioned changes', async (t) => {
    const key = 'kash_' + 'a'.repeat(64);
    const filteredQuery = { ...dates, cashbox_id: '22', group_ids: '3,0', include_global: '1' };
    const filteredArgs = { ...dates, cashbox_id: 22, group_ids: [3, 0], include_global: true };
    const page = { today: '2026-12-01', pagination: { next_cursor: 'cursor1' }, data: [event] };
    const manual = { title: event.title, business_date: dates.from };
    const external = { integration_id: 'tarot', external_id: 'post-17' };
    const cases = [
        ['sales', dates, 'GET', '/sales', dates, undefined, sales],
        ['get_range', {}, 'GET', '/range', {}, undefined,
            { history_from: '2011-01-01', history_to: '2026-12-10', today: '2026-12-09', cashbox_id: null }],
        ['list_events', { ...filteredArgs, q: 'Crédits', limit: 1, cursor: 'opaque+~', status: 'all', integration_id: 'tarot' }, 'GET', '/events',
            { ...filteredQuery, q: 'Crédits', limit: '1', cursor: 'opaque+~', status: 'all', integration_id: 'tarot' }, undefined, { ...dates, cashbox_id: 22, ...page }],
        ['get_event', { event_id: 8, cashbox_id: 22, status: 'archived', include_global: false }, 'GET', '/events/8',
            { cashbox_id: '22', status: 'archived', include_global: '0' }, undefined, { data: { ...event, archived_at: '2026-12-02 12:00:00' } }],
        ['event_growth', filteredArgs, 'GET', '/event-growth', filteredQuery, undefined, growth],
        ['list_groups', {}, 'GET', '/groups', {}, undefined, { data: [{ id: 3, name: 'Tarot', archived_at: null }] }],
        ['list_cash_registers', {}, 'GET', '/cash-registers', {}, undefined,
            { data: [{ id: 22, name: 'Caisse', state: 'A' }, { id: -9, name: 'Webshop', state: null }] }],
        ['create_event', createEvent, 'POST', '/events', {}, createEvent, { id: 8, replayed: false }, 201],
        ['update_event', { ...confirmed, register_ids: [] }, 'PATCH', '/events/8', {}, { register_ids: [] }, { id: 8 }],
        ['archive_event', confirmed, 'DELETE', '/events/8', {}, undefined, { id: 8, archived: true }],
        ['restore_event', confirmed, 'POST', '/events/8/restore', {}, undefined, { id: 8, archived: false }],
        ['create_group', { name: 'Kash.click' }, 'POST', '/groups', {}, { name: 'Kash.click' }, { id: 3 }, 201],
        ['update_group', { group_id: 3, name: 'Kash' }, 'PATCH', '/groups/3', {}, { name: 'Kash' }, { id: 3 }],
        ['archive_group', { group_id: 3, confirmed: true }, 'DELETE', '/groups/3', {}, undefined, { id: 3, archived: true }],
    ];
    let response;
    let status;
    const calls = [];
    const app = express();
    app.use(express.json());
    app.use('/api/partner/v1/timeline', (req, res) => {
        calls.push({
            method: req.method, path: req.path, query: { ...req.query },
            body: req.is('application/json') ? req.body : undefined, authorization: req.get('Authorization'),
            version: req.get('If-Match'), idempotencyKey: req.get('Idempotency-Key'),
        });
        res.status(status).json(response);
    });
    const http = app.listen(0, '127.0.0.1');
    await once(http, 'listening');
    t.after(() => new Promise(resolve => {
        http.close(resolve);
        http.closeAllConnections();
    }));

    async function connect(env) {
        const client = new Client({ name: 'timeline-test', version: '1' });
        t.after(() => client.close());
        await client.connect(new StdioClientTransport({
            command: process.execPath,
            args: ['build/cli.js', '--env=tests/nonexistent-timeline.env'],
            env: { API_BASE: 'http://127.0.0.1:' + http.address().port, SHOPID: '42', ...env },
            stderr: 'pipe',
        }));
        return client;
    }

    const legacy = await connect({ APIKEY: '0'.repeat(40) });
    const legacyTools = (await legacy.listTools()).tools;
    assert.ok(legacyTools.every(tool => !tool.name.startsWith('timeline_')));
    await legacy.close();

    const client = await connect({ KASH_PARTNER_API_KEY: key });
    const tools = (await client.listTools()).tools.filter(tool => tool.name.startsWith('timeline_'));
    assert.equal(tools.length, cases.length);
    for (const [name, args, method, path, query, body, payload, expectedStatus = 200] of cases) {
        const toolName = 'timeline_' + name;
        const tool = tools.find(tool => tool.name === toolName);
        assert.equal(tool.annotations.readOnlyHint, method === 'GET', toolName);
        assert.equal(tool.annotations.destructiveHint, method !== 'GET' && !name.startsWith('create_'), toolName);
        assert.equal(tool.annotations.idempotentHint, name !== 'create_group', toolName);
        assert.equal(tool.inputSchema.additionalProperties, false, toolName);
        response = payload;
        status = expectedStatus;
        const result = await client.callTool({ name: toolName, arguments: args });
        assert.deepEqual(result.structuredContent, payload, toolName + ' ' + JSON.stringify(result.content));
        assert.deepEqual(calls.shift(), {
            method, path, query: { ...query, shop_id: '42' }, body, authorization: 'Bearer ' + key,
            version: args.expected_version ? '"' + version + '"' : undefined, idempotencyKey: undefined,
        });
    }
    status = 200;
    response = { ...page, from: null, to: null, cashbox_id: null, pagination: { next_cursor: null } };
    const found = await client.callTool({ name: 'timeline_list_events', arguments: external });
    assert.deepEqual(found.structuredContent, response);
    assert.deepEqual(calls.shift().query, { shop_id: '42', limit: '50', ...external });

    response = { id: 8, replayed: true };
    const create = args => client.callTool({ name: 'timeline_create_event', arguments: args });
    assert.deepEqual((await create(createEvent)).structuredContent, response);
    assert.deepEqual(calls.shift().body, createEvent);
    for (const body of [manual, createEvent]) {
        assert.deepEqual((await create({ ...body, idempotency_key: 'safe-1' })).structuredContent, response);
        const request = calls.shift();
        assert.equal(request.idempotencyKey, 'safe-1');
        assert.deepEqual(request.body, body);
    }

    response = { id: 8 };
    const partial = { title: 'Market', url: null, group_ids: [] };
    const edited = await client.callTool({ name: 'timeline_update_event', arguments: { ...expected, ...partial } });
    assert.deepEqual(edited.structuredContent, response);
    assert.deepEqual(calls.shift().body, partial);

    status = 409;
    response = { error: { code: 'external_reference_conflict', message: key } };
    const conflict = await create({ ...createEvent, title: 'Titre différent' });
    assert.equal(conflict.isError, true);
    assert.match(conflict.content[0].text, /reference is already used/);
    assert.ok(!JSON.stringify(conflict).includes(key));
    assert.equal(calls.shift().body.title, 'Titre différent');

    response = { error: { code: 'idempotency_conflict', message: key } };
    assert.match((await create({ ...manual, idempotency_key: 'same' })).content[0].text, /idempotency_conflict/);
    assert.equal(calls.shift().idempotencyKey, 'same');
    status = 412;
    response = { error: { code: 'version_conflict', message: key } };
    const stale = await client.callTool({ name: 'timeline_archive_event', arguments: confirmed });
    assert.equal(stale.isError, true);
    assert.match(stale.content[0].text, /version_conflict/);
    assert.ok(!JSON.stringify(stale).includes(key));
    assert.equal(calls.shift().version, '"' + version + '"');

    status = 403;
    response = { error: { code: 'insufficient_scope', message: key } };
    const forbidden = await client.callTool({ name: 'timeline_archive_group', arguments: { group_id: 3, confirmed: true } });
    assert.equal(forbidden.isError, true);
    assert.match(forbidden.content[0].text, /insufficient permissions/);
    assert.equal(calls.shift().method, 'DELETE');
    for (const [operation, args] of [
        ['create_event', manual],
        ['create_event', { ...createEvent, shop_id: 99 }],
        ['create_event', { ...manual, integration_id: 'foo', idempotency_key: 'safe-1' }],
        ['create_event', { ...manual, external_id: 'ref' }],
        ['create_event', { ...manual, idempotency_key: 'bad key' }],
        ['create_event', { ...createEvent, title: 'x'.repeat(201) }],
        ['create_event', { ...createEvent, business_date: '2026-02-31' }],
        ['create_event', { ...createEvent, external_id: 'é'.repeat(128) }],
        ['create_event', { ...createEvent, url: 'https://user:pass@example.org/' }],
        ['update_event', expected],
        ['update_event', { ...expected, register_ids: [] }],
        ['update_event', { ...expected, expected_version: '*', title: 'New' }],
        ['archive_event', expected],
        ['archive_event', { event_id: 8, confirmed: true }],
        ['restore_event', expected],
        ['restore_event', { ...confirmed, confirmed: false }],
        ['archive_group', { group_id: 3 }],
        ['create_group', { name: 'x'.repeat(81) }],
        ['get_event', { event_id: 8, include_global: true }],
        ['list_events', { q: 'test' }],
        ['list_events', { integration_id: 'tarot' }],
        ['list_events', { ...dates, q: 'x'.repeat(201) }],
        ['list_events', { ...dates, limit: 201 }],
        ['list_events', { ...dates, external_id: 'half' }],
        ['list_events', { ...dates, to: dates.from }],
        ['event_growth', { ...dates, include_global: false }],
        ['sales', { ...dates, to: '2046-12-02' }],
    ]) {
        const rejected = await client.callTool({ name: 'timeline_' + operation, arguments: args });
        assert.equal(rejected.isError, true, operation);
    }
    assert.deepEqual(calls, []);
});
