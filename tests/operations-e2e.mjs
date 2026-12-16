// Called from the disposable merchant HTTP fixture. Never use a real shop.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [host, key, suite, sample] = JSON.parse(readFileSync(0, 'utf8'));
assert.match(host, /^127\.0\.0\.1:\d+$/);
assert.match(key, /^kash_[a-f0-9]{64}$/);
const client = new Client({ name: 'operations-e2e', version: '1' });
try {
    await client.connect(new StdioClientTransport({
        command: process.execPath, args: ['build/cli.js', '--env=tests/nonexistent-operations.env'],
        env: { API_BASE: 'http://' + host, SHOPID: '1', KASH_PARTNER_API_KEY: key }, stderr: 'ignore',
    }));
    async function call(name, args) {
        const response = await client.callTool({ name, arguments: args });
        assert.ok(!response.isError, name + ' ' + response.content[0]?.text);
        return response.structuredContent;
    }

    async function apply(name, args) {
        const input = { ...args, confirm: true, idempotency_key: 'e2e-' + name + (args.action ?? '') };
        const first = await call(name, input);
        assert.equal(first.replayed, false);
        assert.deepEqual(await call(name, input), { ...first, replayed: true });
        return first.data;
    }
    if (suite === 'preparation') {
        const { order_id, station_id, line_id } = sample;
        const stations = await call('preparation_station_list', {});
        assert.ok(stations.data.some(station => station.station_id === station_id));
        const pending = await call('preparation_order_list', { station_id, status: 'pending', limit: 200 });
        const order = pending.data.find(ticket => ticket.order_id === order_id);
        assert.ok(order?.lines.some(line => line.line_id === line_id && line.status === 'pending'));
        const result = await apply('order_line_preparation_update', {
            order_id, station_id, line_id, status: 'prepared', confirm_stock: true, expected_version: order.version,
        });
        assert.equal(result.status, 'prepared');
        assert.equal(result.line_id, line_id);
        assert.notEqual(result.version, order.version);
        const after = await call('preparation_order_list', { station_id, status: 'pending', limit: 200 });
        assert.ok(!after.data.some(ticket => ticket.order_id === order_id
            && ticket.lines.some(line => line.line_id === line_id && line.status === 'pending')));
        console.log('Preparation queue and line update with replay over MCP STDIO passed.');
    } else {
        assert.equal(suite, 'delivery');
        const { order_id, update, delivery_order_id, courier_id } = sample;
        const couriers = await call('courier_list', {});
        assert.ok(couriers.data.some(courier => Number(courier.id) === courier_id));
        const compatibility = await client.callTool({ name: 'data_list_delivery_men', arguments: {} });
        assert.ok(!compatibility.isError, 'Historical courier tool');
        const legacy = compatibility.structuredContent ?? JSON.parse(compatibility.content[0].text);
        assert.ok(legacy.data.some(courier => Number(courier.id) === courier_id));
        const read = async order_id => (await call('order_fulfillment_get', { order_id })).data;
        const before = await read(order_id);
        assert.equal(before.address, null);
        const quote = await client.callTool({ name: 'order_fulfillment_update', arguments: {
            order_id, ...update, expected_fee: '1.00', expected_total: '13.00', expected_version: before.version,
            confirm: true, idempotency_key: 'e2e-incorrect-fee',
        } });
        assert.equal(quote.isError, true);
        assert.match(quote.content[0].text, /New fee 0\.00 [A-Z]{3}, gross total 12\.00 [A-Z]{3}/);
        assert.deepEqual(await read(order_id), before);
        const planned = await apply('order_fulfillment_update', { order_id, ...update, expected_version: before.version });
        assert.equal(planned.delivery_method_id, update.delivery_method_id);
        assert.equal(Number(planned.total), Number(update.expected_total));
        assert.equal(planned.address, null);
        const detail = await call('order_fulfillment_get', { order_id, include_address: true });
        assert.equal(detail.data.address.line1, 'Separate');
        assert.equal(detail.data.instructions, 'Door');
        assert.equal(detail.data.version, planned.version);
        const queue = await call('delivery_list', { status: 'available', limit: 200 });
        assert.ok(queue.data.some(order => Number(order.order_id) === delivery_order_id && order.address === null));
        for (const [index, action] of ['claim', 'release', 'claim', 'complete'].entries()) {
            const current = await read(delivery_order_id);
            const input = {
                order_id: delivery_order_id, courier_id, action, confirm: true,
                expected_version: current.version, idempotency_key: 'e2e-transition-' + index,
            };
            const result = await call('delivery_transition', input);
            assert.equal(result.replayed, false);
            assert.deepEqual(await call('delivery_transition', input), { ...result, replayed: true });
            assert.equal(result.data.status, ['assigned', 'available', 'assigned', 'completed'][index]);
            assert.equal(result.data.address, null);
        }
        assert.equal((await read(delivery_order_id)).status, 'completed');
        console.log('Delivery queue, courier alias, fulfillment, transitions and replays over MCP STDIO passed.');
    }
} finally {
    await client.close();
}
