// Called from the disposable merchant HTTP fixture. Never use a real shop.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [host, key, draft, invoice, quote, sale] = JSON.parse(readFileSync(0, 'utf8'));
assert.match(host, /^127\.0\.0\.1:\d+$/);
assert.match(key, /^kash_[a-f0-9]{64}$/);
const client = new Client({ name: 'sales-lifecycle-e2e', version: '1' });
try {
    await client.connect(new StdioClientTransport({
        command: process.execPath, args: ['build/cli.js', '--env=tests/nonexistent-sales-lifecycle.env'],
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
    const read = async orderID => (await call('order_get', { orderID, include: ['lines'] })).data;
    const before = await read(draft);
    const removed = await apply('order_line_remove', {
        order_id: draft, line_id: Number(before.lines[1].id), expected_version: before.snapshot_version,
        expected_total: '12.00', confirm_stock: true,
    });
    const discarded = await apply('order_draft_discard', {
        order_id: draft, expected_version: removed.snapshot_version, expected_total: '12.00', confirm_stock: true,
    });
    assert.equal(discarded.state, 'discarded');
    const issued = await apply('order_transition', {
        order_id: invoice, action: 'validate', cash_register_id: 3, confirm_invoice: true, confirm_stock: true,
        expected_total: '24.00', expected_version: (await read(invoice)).snapshot_version,
    });
    assert.equal(issued.state, 'validated');
    const receipt = await apply('order_advance_record', {
        order_id: quote, cash_register_id: 3, payment_method_id: 13, amount: '6.00', external_id: 'mcp-advance-payment',
        expected_version: (await read(quote)).snapshot_version,
    });
    assert.equal(receipt.balance, '18.00');
    const payment = await call('payment_get', { payment_id: Number(receipt.payment_id) });
    assert.equal(payment.data.allocation.order_id, quote);
    const history = await call('order_return_list', { order_id: sale });
    assert.equal(history.data.remaining_amount, '12.00');
    const request = {
        order_id: sale, cash_register_id: 3, payment_method_id: 12,
        lines: [{ line_id: Number(history.data.lines[0].line_id), quantity: 1, restock: false }],
    };
    const plan = (await call('order_return_preview', request)).data;
    assert.equal(plan.amount, '12.00');
    const credit = await apply('order_return_create', {
        ...request, expected_version: plan.version, external_id: 'mcp-credit-payment',
    });
    assert.equal(credit.external_refund_initiated, false);
    assert.equal((await call('order_return_list', { order_id: sale })).data.remaining_amount, '0.00');
    console.log('Eight sales lifecycle tools and replays over MCP STDIO and PHP passed.');
} finally {
    await client.close();
}
