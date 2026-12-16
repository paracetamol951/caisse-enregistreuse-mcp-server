import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerOAuthAgendaTools, registerStdioAgendaTools } from '../src/tools/agenda.ts';

const range = { from: '2026-03-28', to: '2026-03-31' };
const version = 'a'.repeat(64);
const start = '2026-03-30T09:00:00';
const end = '2026-03-30T09:15:00';
const slot = { start, end, staff_id: 7 };
const timezone = 'Europe/Paris';
const context = { timezone, history_only: false };
const page = { ...context, pagination: { next_cursor: null } };
const cursor = 'test.' + 'x'.repeat(43);
const phases = [{ item_id: 12, kind: 'active', offset_seconds: 0, duration_seconds: 900, releases_staff: false }];
const service = {
    item_id: 12, title: 'Cut', duration_seconds: 900, phases, online: true,
    variants: [{ id: 2, slot: 0, title: 'Length', options: [{ id: 5, title: 'Short', ending: false }] }],
};
const member = { staff_id: 7, name: 'Lee', online: true, service_rule: 'all', slot_step_minutes: 15,
    buffer_before_minutes: 0, buffer_after_minutes: 0, allow_overlap: false };
const appointment = { ...slot, order_id: 3, version, status: 'confirmed', validated: false,
    explicit_appointment: true, needs_recalculation: false, phases, duration_seconds: 900 };
const details = { customer: { id: 5, name: 'Smith' }, deposit: { amount: '5.00', currency: 'EUR' } };
const lines = [{ item_id: 12, quantity: 1, variant_ids: [5] }];
const lookup = { ...range, staff_id: 7, timezone, lines };
const availability = { data: { slots: [slot], duration_minutes: 15, timezone, truncated: false, reserved: false } };
const create = { idempotency_key: 'agenda-request-01', confirm: true, start, staff_id: 7, lines,
    expected_total: '24.00', external_id: 'web-17', customer_id: 5 };
const existing = { idempotency_key: 'agenda-request-02', order_id: 3, confirm: true, expected_version: version };
const effects = { stock: 'unchanged', deposit: 'unchanged', messages: { sent: 0, queued: 0, planned: [] } };
const saved = { id: 3, order_id: 3, ...slot, timezone, status: 'confirmed', version: 'b'.repeat(64) };
const cases = [
    ['agenda_service_list', { limit: 1, cursor }, 'GET', '/services', { ...page, data: [service] }],
    ['agenda_staff_list', {}, 'GET', '/staff', { ...page, data: [member] }],
    ['agenda_appointment_list', { ...range, status: 'confirmed', staff_id: 7, limit: 5 }, 'GET', '/appointments',
        { ...page, data: [appointment] }],
    ['agenda_appointment_get', { order_id: 3 }, 'GET', '/appointments/3', { ...context, data: { ...appointment, ...details } }],
    ['agenda_availability', lookup, 'POST', '/availability', availability],
    ['agenda_appointment_create', create, 'POST', '/appointments',
        { data: { ...saved, external_id: 'web-17', effects: { ...effects, planning: 'reserved' } }, replayed: false }],
    ['agenda_appointment_update', { ...existing, staff_id: 9 }, 'PATCH', '/appointments/3',
        { data: { ...saved, staff_id: 9, effects: { ...effects, planning: 'rescheduled' } }, replayed: true }],
    ['agenda_appointment_transition', { ...existing, idempotency_key: 'agenda-request-03', action: 'cancel' },
        'POST', '/appointments/3/transitions/cancel',
        { data: { ...saved, status: 'cancelled', effects: { ...effects, planning: 'released' } }, replayed: false }],
];

for (const oauth of [true, false]) test('Agenda tools over ' + (oauth ? 'OAuth' : 'managed STDIO'), async t => {
    const server = new McpServer({ name: 'agenda-test', version: '1' });
    const base = 'http://127.0.0.1:8080';
    const scopes = new Set(['agenda.read', 'agenda.write', 'catalog.read', 'sales.read', 'sales.write', 'customers.read', 'payments.read']);
    const key = 'kash_' + 'e'.repeat(64);
    if (oauth) {
        registerOAuthAgendaTools(server, {
            issuer: base, serviceToken: 'test', grant: { tokenRef: 'ref', shopId: '42', scopes },
            challenge: requested => requested.join(' '),
        });
    } else {
        const previous = { ...process.env };
        t.after(() => { process.env = previous; });
        Object.assign(process.env, { API_BASE: base, KASH_PARTNER_API_KEY: key, SHOPID: '42' });
        assert.equal(registerStdioAgendaTools(server).length, cases.length);
    }
    const client = new Client({ name: 'agenda-client', version: '1' });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    await client.connect(clientSide);
    t.after(async () => { await client.close(); await server.close(); });
    const tools = (await client.listTools()).tools;
    const call = (name, args) => client.callTool({ name, arguments: args });
    let payload;
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(payload, { status: payload.error ? 409 : 200 }));
    for (const [name, args, method, path, expected] of cases) {
        const tool = tools.find(t => t.name === name);
        const { order_id, action, idempotency_key, ...fields } = args;
        assert.equal(tool.annotations.readOnlyHint, !idempotency_key, name);
        assert.equal(tool.annotations.destructiveHint, Boolean(idempotency_key && order_id), name);
        assert.equal(tool.annotations.openWorldHint, false, name);
        payload = { ...expected, internal: 'private' };
        if (name === 'agenda_staff_list') payload.data = [{ ...member, email: 'private', permission: 'private' }];
        if (name === 'agenda_appointment_get') payload.data = { ...expected.data, notes: 'private', customer: { ...details.customer, phone: 'private' } };
        const result = await call(name, args);
        assert.deepEqual(result.structuredContent, expected, JSON.stringify(result.content));
        assert.deepEqual(JSON.parse(result.content[0].text), expected);
        const [url, options] = fetch.mock.calls.at(-1).arguments;
        assert.equal(url.origin + url.pathname, base + '/api/partner/v1/agenda' + path);
        const query = method === 'GET' ? Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, String(v)])) : {};
        assert.deepEqual(Object.fromEntries(url.searchParams), { ...query, shop_id: '42' });
        assert.equal(options.method, method);
        assert.equal(options.headers.Authorization, 'Bearer ' + (oauth ? 'test' : key));
        assert.equal(options.headers['X-Kash-Mcp-Token-Ref'], oauth ? 'ref' : undefined);
        assert.equal(options.headers['Idempotency-Key'], idempotency_key);
        if (method === 'GET') assert.equal(options.body, undefined);
        else assert.deepEqual(JSON.parse(options.body), fields);
    }
    for (const [name, args] of [
        ['agenda_service_list', { shop_id: 43 }], ['agenda_staff_list', { limit: 201 }],
        ['agenda_appointment_list', { ...range, to: range.from }], ['agenda_appointment_list', { ...range, to: '2026-06-30' }],
        ['agenda_appointment_list', { from: '1899-12-31', to: '1900-01-02' }],
        ['agenda_appointment_list', { ...range, status: 'unknown' }], ['agenda_appointment_get', { order_id: 0 }],
        ['agenda_availability', { ...lookup, duration_minutes: 15 }], ['agenda_availability', { ...range, staff_id: 7 }],
        ['agenda_availability', { ...lookup, to: '2026-05-10' }], ['agenda_availability', { ...lookup, staff_id: 0 }],
        ['agenda_appointment_create', { ...create, confirm: false }], ['agenda_appointment_create', { ...create, start: start + 'Z' }],
        ['agenda_appointment_create', { ...create, expected_total: 24 }], ['agenda_appointment_create', { ...create, lines: [...lines, ...lines] }],
        ['agenda_appointment_create', { ...create, lines: [{ ...lines[0], price: '1' }] }],
        ['agenda_appointment_update', existing], ['agenda_appointment_update', { ...existing, start, expected_version: 'stale' }],
        ['agenda_appointment_transition', { ...existing, action: 'pay' }],
        ['agenda_appointment_transition', { ...existing, action: 'cancel', idempotency_key: 'short' }],
    ]) assert.equal((await call(name, args)).isError, true, name);
    assert.equal(fetch.mock.callCount(), cases.length);
    if (oauth) {
        scopes.delete('customers.read');
        const denied = await call('agenda_appointment_create', create);
        assert.equal(denied.isError, true);
        assert.match(denied._meta['mcp/www_authenticate'][0], /customers.read/);
        assert.equal(fetch.mock.callCount(), cases.length);
        scopes.delete('payments.read');
        payload = cases[3][4];
        assert.deepEqual((await call('agenda_appointment_get', { order_id: 3 })).structuredContent.data, appointment);
        const { customer_id, ...anonymous } = create;
        payload = cases[5][4];
        assert.deepEqual((await call('agenda_appointment_create', anonymous)).structuredContent, payload);
        scopes.add('customers.read');
    }
    payload = availability;
    const reschedule = { ...range, staff_id: 7, order_id: 3 };
    assert.deepEqual((await call('agenda_availability', reschedule)).structuredContent, availability);
    assert.deepEqual(JSON.parse(fetch.mock.calls.at(-1).arguments[1].body), reschedule);
    for (const duration_minutes of [0, 7.5]) {
        payload = { data: { ...availability.data, slots: [], duration_minutes } };
        assert.deepEqual((await call('agenda_availability', reschedule)).structuredContent, payload);
    }
    payload = { ...page, history_only: true, data: [{ ...appointment, explicit_appointment: false, date_source: 'planned',
        phases: [], duration_seconds: 300, staff_id: 0 }] };
    assert.deepEqual((await call('agenda_appointment_list', { ...range, staff_id: 0 })).structuredContent, payload);
    for (const [index, mismatch] of [
        [3, { order_id: 4 }], [4, { slots: [{ ...slot, staff_id: 8 }] }], [4, { reserved: true }],
        [5, { external_id: 'wrong-reference' }], [6, { id: 4, order_id: 4 }], [7, { order_id: 4 }],
        [5, { status: 'pending' }], [6, { staff_id: 8 }], [7, { status: 'confirmed' }],
    ]) {
        const [name, args, , , expected] = cases[index];
        payload = { ...expected, data: { ...expected.data, ...mismatch } };
        assert.equal((await call(name, args)).isError, true, name);
    }
    payload = { error: { code: 'slot_unavailable', message: 'private' } };
    const conflict = await call('agenda_appointment_create', create);
    assert.equal(conflict.isError, true);
    assert.match(conflict.content[0].text, /\[slot_unavailable\]/);
    assert.doesNotMatch(conflict.content[0].text, /private/);
});
