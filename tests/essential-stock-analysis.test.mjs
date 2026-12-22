import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    stockBalancePage, stockRecommendations, stockRecommendationsOutput,
} from '../src/support/essentialStockAnalysis.ts';

const row = (quantity, stock_threshold, stock_status, changes = {}) => ({
    product_id: 1, unit_id: 0, name: 'Pain', tracked: true, quantity, stock_threshold, stock_status,
    alert: stock_status === 'out' || stock_status === 'low', ...changes,
});
const page = (data, next_cursor = null) => ({ data, pagination: { next_cursor } });
function review(source, hasPrevious = false) {
    const original = structuredClone(source);
    const result = stockRecommendations(stockBalancePage.parse(source), hasPrevious);
    assert.deepEqual(stockRecommendationsOutput.parse(result), result);
    assert.deepEqual(source, original);
    return result;
}

test('Stock review ranks stockouts, low balances and threshold equality without combining product units', () => {
    const source = page([
        row('4.0', '4.00', 'ok', { product_id: 1 }),
        row('3.50', '4.00', 'low', { product_id: 2, unit_id: 4, name: 'Café' }),
        row('10', '4', 'ok', { product_id: 3 }),
        row('0.00', '5', 'out', { product_id: 4 }),
        row('-0.125', '1.2', 'out', { product_id: 5, unit_id: 3 }),
        row('12.10', '0.00', 'ok', { product_id: 6 }),
    ]);
    const { data, summary } = review(source);
    assert.deepEqual(data.map(x => [x.product_id, x.unit_id, x.reason, x.gap_to_threshold, x.alert]), [
        [4, 0, 'out', '5.00', true], [5, 3, 'out', '1.325', true],
        [2, 4, 'low', '0.50', true], [1, 0, 'at_threshold', '0.00', false],
    ]);
    assert.equal(data[2].name, 'Café');
    assert.deepEqual(summary, {
        basis: 'stock_threshold_only', complete: true, products_examined: 6,
        out: 2, low: 1, at_threshold: 1, check_stock: 0, untracked: 0, above_threshold: 2,
    });
});

test('Zero and missing thresholds do not turn a stockout into an estimated order quantity', () => {
    const { data, summary } = review(page([
        row('0', '0.00', 'out'), row('-2', '0', 'out', { product_id: 2 }),
        row('0', null, 'out', { product_id: 3 }),
        row('4', null, 'ok', { product_id: 4 }),
    ]));
    assert.equal(summary.out, 3);
    assert.equal(data[3].reason, 'check_stock');
    assert.ok(data.every(item => item.gap_to_threshold === null));
});

test('Untracked and inconsistent records never trigger a recommendation or disclose unrelated fields', () => {
    const { data, summary } = review(page([
        row(null, null, 'untracked', { tracked: false, alert: null }),
        row('-1.0000', '9', 'out', { product_id: 2 }),
        row('0', '10', 'untracked', { product_id: 3, buying_price: 'secret' }),
        row(null, '4', 'low', { product_id: 4, expected_quantity: 'secret' }),
        row('4', '10', 'low', { product_id: 5, alert: false }),
        row('0', '4', 'ok', { product_id: 6 }),
        row('6', '-4', 'ok', { product_id: 7 }),
    ]));
    assert.equal(summary.untracked, 3);
    assert.equal(summary.check_stock, 4);
    assert.equal(summary.out + summary.low, 0);
    assert.ok(data.every(item => item.gap_to_threshold === null));
    for (const item of data.filter(x => x.reason === 'untracked')) {
        assert.deepEqual([item.quantity, item.stock_threshold, item.alert], [null, null, null]);
    }
    assert.doesNotMatch(JSON.stringify(data), /secret|expected_quantity|buying_price|order_quantity/);
});

test('Stock gaps keep the exact fractional difference even above the safe integer range', () => {
    const { data } = review(page([row('9007199254740993.000001', '9007199254740993.000002', 'low')]));
    assert.equal(data[0].gap_to_threshold, '0.000001');
    assert.equal(data[0].quantity, '9007199254740993.000001');
});

test('A page with no alerts keeps its cursor and never claims complete coverage in a paginated selection', () => {
    const cursor = 'demo.' + 'x'.repeat(43);
    const first = review(page([row('7', '6', 'ok')], cursor));
    assert.deepEqual(first.data, []);
    assert.equal(first.pagination.next_cursor, cursor);
    assert.equal(first.summary.complete, false);
    assert.equal(first.summary.above_threshold, 1);
    const last = review(page([row('0', '4', 'out')]), true);
    assert.equal(last.summary.complete, false);
    assert.equal(last.summary.products_examined, 1);
    assert.equal(last.pagination.next_cursor, null);
    assert.equal(review(page([])).summary.complete, true);
});

test('Catalogue read rejects malformed decimal strings, out-of-bounds pages and invalid cursors', () => {
    const item = row('0', '4', 'out');
    for (const invalid of ['1e-2', 'NaN', '1'.repeat(129), '', 4]) {
        assert.equal(stockBalancePage.safeParse(page([{ ...item, quantity: invalid }])).success, false);
    }
    assert.equal(stockBalancePage.safeParse(page(Array(201).fill(item))).success, false);
    assert.equal(stockBalancePage.safeParse(page([item], 'bad-cursor')).success, false);
});
