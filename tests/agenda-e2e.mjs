// Called from the disposable merchant HTTP fixture. Never use a real shop.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [host, key] = JSON.parse(readFileSync(0, 'utf8'));
assert.match(host, /^127\.0\.0\.1:\d+$/);
assert.match(key, /^kash_[a-f0-9]{64}$/);
const client = new Client({ name: 'agenda-e2e', version: '1' });
try {
    await client.connect(new StdioClientTransport({
        command: process.execPath, args: ['build/cli.js', '--env=tests/nonexistent-agenda.env'],
        env: { API_BASE: 'http://' + host, SHOPID: '1', KASH_PARTNER_API_KEY: key }, stderr: 'ignore',
    }));
    async function call(name, args) {
        const response = await client.callTool({ name, arguments: args });
        assert.ok(!response.isError, name + ' ' + response.content[0]?.text);
        return response.structuredContent;
    }

    async function apply(name, args) {
        const input = { ...args, confirm: true, idempotency_key: 'e2e-' + name };
        const first = await call(name, input);
        assert.equal(first.replayed, false);
        assert.deepEqual(await call(name, input), { ...first, replayed: true });
        return first.data;
    }
    const range = { from: '2031-02-04', to: '2031-02-05' };
    const lines = [{ item_id: 2, quantity: 1 }];
    const staff_id = 101;
    const services = await call('agenda_service_list', {});
    assert.ok(services.data.some(service => service.item_id === lines[0].item_id));
    const staff = await call('agenda_staff_list', {});
    assert.ok(staff.data.some(person => person.staff_id === staff_id));
    const preview = await call('agenda_availability', { ...range, staff_id, lines });
    assert.equal(preview.data.reserved, false);
    const [first, second] = preview.data.slots;
    const booking = await apply('agenda_appointment_create', {
        staff_id, lines, start: first.start, external_id: 'mcp-appointment', customer_id: 10, expected_total: '2.50',
    });
    const { order_id } = booking;
    const day = await call('agenda_appointment_list', range);
    assert.deepEqual(day.data.map(row => row.order_id), [order_id]);
    const { data } = await call('agenda_appointment_get', { order_id });
    assert.equal(data.version, booking.version);
    assert.equal(data.customer.id, 10);
    const updated = await apply('agenda_appointment_update', {
        order_id, staff_id, start: second.start, expected_version: data.version,
    });
    const cancelled = await apply('agenda_appointment_transition', {
        order_id, expected_version: updated.version, action: 'cancel',
    });
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(cancelled.effects.planning, 'released');
    assert.equal(cancelled.effects.messages.queued, 0);
    console.log('Eight Agenda tools against local PHP + MySQL including all three replays passed.');
} finally {
    await client.close();
}
