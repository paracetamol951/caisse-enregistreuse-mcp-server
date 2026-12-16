// Run from the local PHP test harness against its synthetic shop only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [address, key] = JSON.parse(readFileSync(0, 'utf8'));
assert.ok(typeof address === 'string' && /^127\.0\.0\.1:\d+$/.test(address));
assert.ok(typeof key === 'string' && /^kash_[a-f0-9]{64}$/.test(key));
const client = new Client({ name: 'merchant-writes-e2e', version: '1' });
const transport = new StdioClientTransport({
    command: process.execPath, args: ['build/cli.js', '--env=tests/nonexistent-merchant-writes.env'],
    env: { API_BASE: 'http://' + address, SHOPID: '1', KASH_PARTNER_API_KEY: key },
    stderr: 'ignore',
});
async function call(name, args) {
    const reply = await client.callTool({ name, arguments: args });
    assert.ok(!reply.isError, name + ' failed: ' + reply.content[0]?.text);
    assert.deepEqual(JSON.parse(reply.content[0].text), reply.structuredContent);
    return reply.structuredContent;
}
async function write(name, args) {
    const confirmed = { ...args, confirm: true, idempotency_key: randomUUID() };
    const first = await call(name, confirmed);
    assert.equal(first.replayed, false, name);
    if (args.external_id) assert.equal(first.data.external_id, args.external_id);
    assert.deepEqual(await call(name, confirmed), { ...first, replayed: true }, name + ' replay');
    return first.data;
}
try {
    await client.connect(transport);
    const email = 'mcp-' + randomUUID() + '@example.test';
    const customer = await write('customer_create', {
        external_id: randomUUID(), fields: { email, nom: 'Durand' },
    });
    assert.equal(customer.fields.email, email);
    const changed = await write('customer_update', {
        customer_id: customer.id, expected_version: customer.version, fields: { prenom: 'Camille' },
    });
    assert.equal(changed.fields.prenom, 'Camille');
    assert.equal(changed.fields.email, email);
    assert.notEqual(changed.version, customer.version);

    const opened = await write('order_create_json', {
        external_id: randomUUID(), type: 'open', cash_register_id: 3, customer_id: customer.id,
        lines: [{ item_id: 1, quantity: 1 }], expected_total: '12.00',
    });
    assert.equal(opened.state, 'open');
    assert.equal(Number(opened.order.total), 12);
    const order_id = Number(opened.id);
    const updated = await write('order_update', {
        order_id, expected_version: opened.snapshot_version,
        operations: [{ op: 'set_quantity', line_id: opened.lines[0].id, quantity: 2 }],
        expected_total: '24.00',
    });
    assert.notEqual(updated.snapshot_version, opened.snapshot_version);
    assert.equal(Number(updated.order.total), 24);
    const split = { order_id, cash_register_id: 3, payments: [{ payment_method_id: 7, amount: '5.00' }] };
    const { data: preview } = await call('order_payment_preview', split);
    assert.equal(preview.preview, true);
    assert.equal(Number(preview.before.balance), 24);
    assert.equal(Number(preview.after.balance), 19);
    const settled = await write('order_payment_record', { ...split, expected_version: preview.version, external_id: randomUUID() });
    assert.equal(settled.preview, false);
    assert.equal(Number(settled.after.balance), 19);
    assert.equal(Number(settled.after.paid_amount), 5);
    assert.ok(settled.payments[0].payment_id);
    console.log('PASS 6 merchant JSON tools through managed-key MCP to PHP including 5 replays and a partial payment.');
} finally {
    await client.close();
}
