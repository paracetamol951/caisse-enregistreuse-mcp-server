import { test } from 'node:test';
import assert from 'node:assert/strict';
import { salesPatterns, salesPatternsOutput } from '../src/support/essentialPatterns.ts';

const period = { from: '2026-10-19', to: '2026-10-26' }; // 8 business dates across the autumn clock change.
const sales = {
    period, totals: { sale_count: 5, refund_count: 1, net_sales_amount: '28.50' },
    by_business_day: [
        { date: '2026-10-19', sale_count: 1, refund_count: 0, net_sales_amount: '12.00' },
        { date: '2026-10-20', sale_count: 1, refund_count: 0, net_sales_amount: '9.00' },
        { date: '2026-10-23', sale_count: 0, refund_count: 1, net_sales_amount: '-1.50' },
        { date: '2026-10-25', sale_count: 3, refund_count: 0, net_sales_amount: '9.00' },
    ],
};
const hourly = {
    summary: { period, axis: 'hour', complete: true, unallocated_order_count: 0,
        group_count: 4, order_count: 6, totals: { net_sales_amount: '28.500' } },
    data: [
        { key: '14', order_count: 1, net_sales_amount: '12.00', private: 'redacted' },
        { key: '10', order_count: 1, net_sales_amount: '9.00' },
        { key: '08', order_count: 3, net_sales_amount: '9.00' },
        { key: '23', order_count: 1, net_sales_amount: '-1.50' },
    ],
    pagination: { next_cursor: null },
};

test('patterns count inclusive calendar occurrences, distinguish orders from turnover and preserve ties', () => {
    const result = salesPatterns(sales, hourly);
    assert.deepEqual(salesPatternsOutput.parse(result), result);
    const { weekdays, hours, totals_match } = result;
    assert.equal(totals_match, true);
    assert.equal(weekdays.status, 'complete');
    assert.equal(weekdays.by_weekday.length, 7);
    assert.deepEqual(weekdays.by_weekday[0], { weekday: 'monday', occurrences: 2, days_with_orders: 1,
        sale_count: 1, refund_count: 0, net_sales_amount: '12.00', average_net_sales_amount: '6.00' });
    assert.equal(weekdays.by_weekday[4].refund_count, 1);
    assert.equal(weekdays.by_weekday[4].net_sales_amount, '-1.50');
    assert.deepEqual(weekdays.best_by_average_net_sales, ['tuesday', 'sunday']);
    assert.deepEqual(hours.by_local_hour.map(row => row.hour), ['08', '10', '14', '23']);
    assert.deepEqual(hours.best_by_net_sales, ['14']);
    assert.deepEqual(hours.busiest_by_order_count, ['08']);
    assert.ok(!JSON.stringify(result).includes('redacted'));
    assert.equal(hourly.data[0].key, '14');
});

test('day ranking compares exact fractions before rounding displayed averages', () => {
    const tiny = {
        period, totals: { sale_count: 2, refund_count: 0, net_sales_amount: '0.02' },
        by_business_day: sales.by_business_day.slice(0, 2).map(row => ({ ...row, net_sales_amount: '0.01' })),
    };
    const tied = { ...hourly,
        summary: { ...hourly.summary, group_count: 2, order_count: 2, totals: { net_sales_amount: '0.02' } },
        data: hourly.data.slice(0, 2).map(row => ({ ...row, net_sales_amount: '0.01' })),
    };
    const { weekdays, hours } = salesPatterns(tiny, tied);
    assert.deepEqual(weekdays.by_weekday.slice(0, 2).map(x => x.average_net_sales_amount), ['0.01', '0.01']);
    assert.deepEqual(weekdays.best_by_average_net_sales, ['tuesday']);
    assert.deepEqual(hours.best_by_net_sales, ['10', '14']);
    assert.deepEqual(hours.busiest_by_order_count, ['10', '14']);
});

test('a zero day, a refund and an unavailable hourly report never imply a top selling weekday', () => {
    const leap = { from: '2024-02-29', to: '2024-02-29' };
    const empty = { period: leap, totals: { sale_count: 0, refund_count: 0, net_sales_amount: '0.00' }, by_business_day: [] };
    const noOrders = { ...hourly, data: [],
        summary: { ...hourly.summary, period: leap, group_count: 0, order_count: 0, totals: { net_sales_amount: '0' } } };
    const zero = salesPatterns(empty, noOrders);
    assert.equal(zero.totals_match, true);
    assert.deepEqual(zero.weekdays.by_weekday.map(x => x.weekday), ['thursday']);
    assert.deepEqual(zero.weekdays.best_by_average_net_sales, []);
    assert.deepEqual(zero.hours.busiest_by_order_count, []);
    const refund = { sale_count: 0, refund_count: 1, net_sales_amount: '-3.05' };
    const result = salesPatterns({ period: leap, totals: refund, by_business_day: [{ date: leap.from, ...refund }] });
    assert.equal(result.hours.status, 'unavailable');
    assert.equal(result.totals_match, null);
    assert.deepEqual(result.weekdays.best_by_average_net_sales, []);
    assert.equal(result.weekdays.by_weekday[0].average_net_sales_amount, '-3.05');
});

test('incoherent or missing day rows never become invented zero sales', () => {
    const rows = sales.by_business_day;
    for (const by_business_day of [
        rows.slice(0, 3),
        [...rows, rows[1]],
        [{ ...rows[0], date: '2026-10-18' }, ...rows.slice(1)],
        [{ ...rows[0], net_sales_amount: '11.99' }, ...rows.slice(1)],
        [{ ...rows[0], sale_count: 0, refund_count: 1 }, ...rows.slice(1)],
    ]) {
        const result = salesPatterns({ ...sales, by_business_day }, hourly);
        assert.equal(result.weekdays.status, 'incomplete');
        assert.deepEqual(result.weekdays.best_by_average_net_sales, []);
        assert.equal(result.hours.status, 'complete');
        assert.equal(result.totals_match, null);
    }
});

test('partial, malformed and unrelated hour groups do not produce a busiest hour', () => {
    for (const override of [
        { pagination: { next_cursor: 'more' } },
        ...[ { axis: 'channel' }, { complete: false }, { group_count: 5 }, { order_count: 7 }, { unallocated_order_count: 1 },
            { period: { ...period, to: '2026-10-27' } }, { totals: { net_sales_amount: '30.00' } },
        ].map(fields => ({ summary: { ...hourly.summary, ...fields } })),
        ...[null, '10', '24', '9'].map(key => ({ data: [{ ...hourly.data[0], key }, ...hourly.data.slice(1)] })),
    ]) {
        const result = salesPatterns(sales, { ...hourly, ...override });
        assert.equal(result.hours.status, 'incomplete');
        assert.deepEqual(result.hours.busiest_by_order_count, []);
        assert.equal(result.weekdays.status, 'complete');
        assert.equal(result.totals_match, null);
    }
});

test('reconciled reports on different accounting bases flag mismatched totals independently', () => {
    const rows = sales.by_business_day;
    const result = salesPatterns({
        ...sales, totals: { ...sales.totals, net_sales_amount: '28.51' },
        by_business_day: [{ ...rows[0], net_sales_amount: '12.01' }, ...rows.slice(1)],
    }, hourly);
    assert.equal(result.weekdays.status, 'complete');
    assert.equal(result.hours.status, 'complete');
    assert.equal(result.totals_match, false);
});
