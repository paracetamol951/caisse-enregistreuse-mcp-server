// Called from the disposable merchant HTTP fixture. Never use a real shop.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [host, key, suite, sample] = JSON.parse(readFileSync(0, 'utf8'));
assert.match(host, /^127\.0\.0\.1:\d+$/);
assert.match(key, /^kash_[a-f0-9]{64}$/);
const client = new Client({ name: 'webshop-e2e', version: '1' });
try {
    await client.connect(new StdioClientTransport({
        command: process.execPath, args: ['build/cli.js', '--env=tests/nonexistent-webshop.env'],
        env: { API_BASE: 'http://' + host, SHOPID: '1', KASH_PARTNER_API_KEY: key }, stderr: 'ignore',
    }));
    async function call(name, args) {
        const response = await client.callTool({ name, arguments: args });
        assert.ok(!response.isError, name + ' ' + response.content[0]?.text);
        return response.structuredContent;
    }

    if (suite === 'webshop') {
        const status = (await call('webshop_status_get', {})).data;
        assert.equal(status.accepting_orders, true);
        const hours = (await call('webshop_opening_hours_get', {})).data;
        assert.equal(hours.slot_minutes, 30);
        assert.equal(hours.timezone, status.timezone);
        const availability = (await call('fulfillment_availability', sample.availability)).data;
        assert.ok(availability.slots.length > 0);
        assert.equal(availability.reserved, false);
        assert.equal(availability.delivery_method_id, sample.availability.delivery_method_id);
        const quote = (await call('delivery_quote', sample.quote)).data;
        assert.equal(quote.eligible, true);
        assert.equal(quote.fee, '3.00');
        assert.equal(quote.total, '15.00');
        console.log('Webshop status, opening hours, available slots and delivery pricing over MCP STDIO passed.');
    } else if (suite === 'shipments') {
        const { order_id, line_id } = sample;
        const list = (await call('shipment_list', { limit: 200 })).data;
        assert.ok(list.some(row => row.order_id === String(order_id)));
        assert.ok(list.every(row => !('address' in row)));
        const read = async () => (await call('order_shipment_get', { order_id })).data;
        const before = await read();
        assert.equal(before.address, null);
        const args = {
            order_id, parcels: [{ weight_kg: '0.500', lines: [{ line_id, quantity: '1.00' }] }],
            expected_version: before.version, confirm: true, idempotency_key: 'e2e-shipment-save',
        };
        const first = await call('order_shipment_update', args);
        assert.equal(first.replayed, false);
        assert.deepEqual(await call('order_shipment_update', args), { ...first, replayed: true });
        assert.equal(first.data.address, null);
        assert.equal(first.data.progress, 'partial');
        assert.equal(first.data.parcel_count, 1);
        assert.equal(Number(first.data.lines.find(row => row.line_id === line_id).remaining_quantity), 1);
        assert.notEqual(first.data.version, before.version);
        assert.deepEqual(await read(), first.data);
        console.log('Shipment queue, parcel replacement, remaining quantity and replay over MCP STDIO passed.');
    } else {
        assert.equal(suite, 'cart');
        const result = await call('calculate_cart', sample.cart);
        assert.equal(result.totals.gross, sample.gross);
        assert.equal(result.totals.fees, sample.fees);
        assert.ok(result.applied_rules.length > 0);
        assert.ok(result.lines.every(line => sample.cart.lines.some(item => item.item_id === line.item_id)));
        console.log('Extended cart pricing with applied rules and fees over MCP STDIO passed.');
    }
} finally {
    await client.close();
}
