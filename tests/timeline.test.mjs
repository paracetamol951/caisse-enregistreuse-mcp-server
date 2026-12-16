import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import express from 'express';

const dates = { from: '2026-12-01', to: '2026-12-03' };
const event = {
    id: 8, shop_id: 42, title: 'Crédits premium', business_date: dates.from, occurred_at: null,
    url: null, integration_id: 'tarot', external_id: 'post-17',
    created_at: '2026-12-01 09:00:00.000000', updated_at: '2026-12-01 09:00:00.000000',
    archived_at: null, group_ids: [3], register_ids: [22],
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

test('STDIO CLI uses the managed credential for the timeline tools', async (t) => {
    const key = 'kash_' + 'a'.repeat(64);
    const filteredQuery = { ...dates, cashbox_id: '22', group_ids: '3,0' };
    const filteredArgs = { ...dates, cashbox_id: 22, group_ids: [3, 0] };
    const cases = [
        ['sales', dates, 'GET', '/sales', dates, undefined, sales],
        ['get_range', {}, 'GET', '/range', {}, undefined,
            { history_from: '2011-01-01', history_to: '2026-12-10', today: '2026-12-09', cashbox_id: null }],
        ['list_events', filteredArgs, 'GET', '/events', filteredQuery, undefined, { ...dates, cashbox_id: 22, data: [event] }],
        ['get_event', { event_id: 8, cashbox_id: 22 }, 'GET', '/events/8', { cashbox_id: '22' }, undefined, { data: event }],
        ['event_growth', filteredArgs, 'GET', '/event-growth', filteredQuery, undefined, growth],
        ['list_groups', {}, 'GET', '/groups', {}, undefined, { data: [{ id: 3, name: 'Tarot', archived_at: null }] }],
        ['list_cash_registers', {}, 'GET', '/cash-registers', {}, undefined,
            { data: [{ id: 22, name: 'Caisse', state: 'A' }, { id: -9, name: 'Webshop', state: null }] }],
        ['create_event', createEvent, 'POST', '/events', {}, createEvent, { id: 8, replayed: false }, 201],
        ['update_event', { event_id: 8, register_ids: [] }, 'PATCH', '/events/8', {}, { register_ids: [] }, { id: 8 }],
        ['archive_event', { event_id: 8 }, 'DELETE', '/events/8', {}, undefined, { id: 8, archived: true }],
        ['create_group', { name: 'Kash.click' }, 'POST', '/groups', {}, { name: 'Kash.click' }, { id: 3 }, 201],
        ['update_group', { group_id: 3, name: 'Kash' }, 'PATCH', '/groups/3', {}, { name: 'Kash' }, { id: 3 }],
        ['archive_group', { group_id: 3 }, 'DELETE', '/groups/3', {}, undefined, { id: 3, archived: true }],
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
        assert.equal(tool.annotations.destructiveHint, method === 'DELETE', toolName);
        assert.equal(tool.annotations.idempotentHint, method !== 'POST', toolName);
        assert.equal(tool.inputSchema.additionalProperties, false, toolName);
        response = payload;
        status = expectedStatus;
        const result = await client.callTool({ name: toolName, arguments: args });
        assert.deepEqual(result.structuredContent, payload, toolName + ' ' + JSON.stringify(result.content));
        assert.deepEqual(calls.shift(), {
            method, path, query: { ...query, shop_id: '42' }, body, authorization: 'Bearer ' + key,
        });
    }
    response = { id: 8, replayed: true };
    status = 200;
    const create = args => client.callTool({ name: 'timeline_create_event', arguments: args });
    assert.deepEqual((await create(createEvent)).structuredContent, response);
    assert.deepEqual(calls.shift().body, createEvent);

    status = 409;
    response = { error: { code: 'external_reference_conflict', message: key } };
    const conflict = await create({ ...createEvent, title: 'Titre différent' });
    assert.equal(conflict.isError, true);
    assert.match(conflict.content[0].text, /reference is already used/);
    assert.ok(!JSON.stringify(conflict).includes(key));
    assert.equal(calls.shift().body.title, 'Titre différent');

    status = 403;
    response = { error: { code: 'insufficient_scope', message: key } };
    const forbidden = await client.callTool({ name: 'timeline_archive_group', arguments: { group_id: 3 } });
    assert.equal(forbidden.isError, true);
    assert.match(forbidden.content[0].text, /insufficient permissions/);
    assert.equal(calls.shift().method, 'DELETE');
    assert.equal((await create({ ...createEvent, shop_id: 99 })).isError, true);
    assert.deepEqual(calls, []);
});
