import { test } from 'node:test';
import assert from 'node:assert/strict';
import { productPerformance, productPerformanceOutput } from '../src/support/essentialProductAnalysis.ts';

const row = (key, net_sales_amount, quantity = '1.00') => ({ key, net_sales_amount, quantity });
const period = (rows, complete = true) => ({ rows, complete });
function rank(current, previous, options = {}) {
    const result = productPerformance(current, previous, { metric: 'net_sales_amount', direction: 'all', limit: 50, ...options });
    assert.deepEqual(productPerformanceOutput.parse(result), result);
    return result;
}

test('Product ranks join by reference, distinguish activity from catalogue changes and preserve refund signs', () => {
    const current = period([row('2', '-2.50', '-0.125'), row('7', '15.00', '2.00'), row('9', '0.00', '0.00')]);
    const previous = period([row('6', '10.00', '1.00'), row('2', '5.00', '0.500'), row('9', '-2.00', '-1.00')]);
    const report = rank(current, previous);
    assert.equal(report.complete, true);
    assert.deepEqual(report.data.map(r => [r.key, r.presence, r.net_sales_amount.delta, r.net_sales_amount.change_percent]), [
        ['7', 'current_only', '15.00', null],
        ['6', 'previous_only', '-10.00', '-100.00'],
        ['2', 'both', '-7.50', '-150.00'],
        ['9', 'both', '2.00', null],
    ]);
    assert.deepEqual(report.data[2].quantity, { current: '-0.125', previous: '0.500', delta: '-0.625', change_percent: '-125.00' });
    assert.deepEqual(rank(current, previous, { direction: 'gains' }).data.map(r => r.key), ['7', '9']);
});

test('Quantity ranking changes the selection, filters before limiting and breaks equal changes by numeric ID', () => {
    const current = period([row('10', '50', '1'), row('2', '60', '0'), row('7', '1', '3'), row('9', '3', '1')]);
    const previous = period([row('7', '20', '1'), row('2', '20', '1'), row('10', '30', '2'), row('9', '3', '1')]);
    const report = rank(current, previous, { metric: 'quantity', direction: 'declines', limit: 1 });
    assert.deepEqual(report.data.map(r => r.key), ['2']);
    assert.equal(report.compared_count, 4);
    assert.equal(report.matching_count, 2);
    assert.equal(report.truncated, true);
    assert.equal(report.complete, true);
    assert.deepEqual(rank(current, previous, { direction: 'declines' }).data.map(r => r.key), ['7']);
});

test('A group missing on an incomplete side never becomes a zero or an inferred gain or loss', () => {
    const partial = period([row('1', '4.00')], false);
    const full = period([row('1', '5.00'), row('2', '100.00')]);
    for (const [left, right] of [[partial, full], [full, partial]]) {
        const report = rank(left, right);
        assert.deepEqual(report.data.map(r => r.key), ['1']);
        assert.equal(report.complete, false);
        assert.equal(report.unknown_count, 1);
        assert.equal(report.compared_count, 1);
        assert.equal(report.truncated, false);
    }
    assert.equal(rank(period([], false), period([])).complete, false);
    assert.equal(rank(period([]), period([])).complete, true);
});

test('Null quantities are unknown, money differences stay exact and only authorised fields are returned', () => {
    const current = period([{ ...row('4', '9007199254740993.00001', null), product_name: 'unverified', buying_price: 'secret' }]);
    const previous = period([row('4', '9007199254740993.00000', '2')]);
    const [item] = rank(current, previous).data;
    assert.equal(item.net_sales_amount.delta, '0.00001');
    assert.deepEqual(item.quantity, { current: null, previous: '2', delta: null, change_percent: null });
    assert.equal(item.product_name, null);
    assert.equal(item.buying_price, undefined);
    const units = rank(current, previous, { metric: 'quantity' });
    assert.equal(units.unknown_count, 1);
    assert.equal(units.complete, false);
    assert.deepEqual(units.data, []);
});

test('Unallocated lines, non-product groups and repeated rows cannot create a fictitious best seller', () => {
    const current = period([row(null, '100'), row('-1', '99'), row('0', '98'), row('8', '1'), row('8', '5'), row('7', '4')]);
    const previous = period([row('8', '3'), row('7', '5'), row('9', '2')]);
    const report = rank(current, previous);
    assert.equal(report.complete, false);
    assert.equal(report.unattributed_count, 3);
    assert.equal(report.unknown_count, 2);
    assert.deepEqual(report.data.map(r => r.key), ['7']);
});

test('Rank across report pages before applying the output cap', () => {
    const current = period(Array.from({ length: 205 }, (_, i) => row(String(i + 1), String(205 - i), String(i + 1))));
    const report = rank(current, period([]), { metric: 'quantity' });
    assert.equal(report.data.length, 50);
    assert.equal(report.data[0].key, '205');
    assert.equal(report.data[49].key, '156');
    assert.equal(report.matching_count, 205);
    assert.equal(report.truncated, true);
});
