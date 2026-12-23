// Fictional bakery. All five results describe the same shop on Monday 23 November.
const clock = {
    business_day: '2026-11-23', opening_time: '05:00:00', timezone: 'Europe/Paris',
    cash_register_id: null, currency: 'EUR',
};
const week = { from: '2026-11-16', to: '2026-11-22', days: 7, includes_open_day: false };
const previous = { from: '2026-11-09', to: '2026-11-15', days: 7, includes_open_day: false };
const amounts = (gross_sales_amount, refund_amount, net_sales_amount) =>
    ({ gross_sales_amount, refund_amount, net_sales_amount });
const weekSales = amounts('8288.50', '-28.00', '8260.50');
const day = n => '2026-11-' + String(n).padStart(2, '0');
const daily = [
    '723.50', '908.00', '769.50', '851.00', '1108.50', '1504.50', '1410.00',
    '815.00', '985.50', '760.00', '1082.50', '1355.00', '1618.50', '1644.00',
];
const product = (key, product_name, quantity, order_count, net) =>
    ({ key, product_name, quantity, order_count, ...amounts(net, '0.00', net) });
const item = (product_id, name, reason, quantity, stock_threshold, gap_to_threshold) => ({
    product_id, name, unit_id: 0, reason, quantity, stock_threshold, gap_to_threshold,
    alert: reason === 'untracked' ? null : reason === 'out' || reason === 'low',
});

export const fixtures = {
    overview: {
        ...clock,
        current: { from: week.to, to: week.to, days: 1, includes_open_day: false },
        totals: {
            ...amounts('1650.00', '-6.00', '1644.00'), sale_count: 220, refund_count: 1,
            average_gross_ticket: '7.50', net_per_business_day: '1644.00',
        },
        by_cash_register: [
            { cash_register_id: 1, ...amounts('894.50', '-6.00', '888.50'), sale_count: 129, refund_count: 1 },
            { cash_register_id: 2, ...amounts('538.00', '0.00', '538.00'), sale_count: 76, refund_count: 0 },
            { cash_register_id: -9, ...amounts('217.50', '0.00', '217.50'), sale_count: 15, refund_count: 0 },
        ],
        register_count: 3, registers_truncated: false,
    },
    compare: {
        ...clock, current: week, previous, comparison_basis: 'previous_days', equal_duration: true,
        current_totals: {
            ...weekSales, sale_count: 1150, refund_count: 5, average_gross_ticket: '7.21', net_per_business_day: '1180.07',
        },
        previous_totals: {
            ...amounts('7307.00', '-32.00', '7275.00'), sale_count: 1040, refund_count: 6,
            average_gross_ticket: '7.03', net_per_business_day: '1039.29',
        },
        changes: {
            net_sales_amount: { delta: '985.50', change_percent: '13.55' },
            gross_sales_amount: { delta: '981.50', change_percent: '13.43' },
            refund_amount: { delta: '4.00', change_percent: null },
            sale_count: { delta: 110, change_percent: '10.58' },
            refund_count: { delta: -1, change_percent: '-16.67' },
            average_gross_ticket: { delta: '0.18', change_percent: '2.58' },
            net_per_business_day: { delta: '140.79', change_percent: '13.55' },
        },
    },
    timeline: {
        from: previous.from, to: clock.business_day, cashbox_id: null, currency: clock.currency,
        granularity: 'day', covered_days: daily.length,
        data: daily.map((amount, i) => ({
            from: day(9 + i), to: day(10 + i), days: 1, covered_days: 1, net_sales: amount + '000',
        })),
    },
    ranking: {
        summary: {
            axis: 'product', top: 5, group_count: 24, currency: clock.currency, timezone: clock.timezone,
            period: {
                from: week.from, to: week.to,
                start_at: '2026-11-16T05:00:00+01:00', end_at_exclusive: '2026-11-23T05:00:00+01:00',
            },
            business_day: { opening_time: clock.opening_time, date_field: 'datevaleur' },
            cash_register_id: null, order_count: 1155, complete: true, unallocated_order_count: 0,
            totals: { ...weekSales },
        },
        data: [
            product('101', 'Baguette tradition', '1250.00', 812, '1625.00'),
            product('102', 'Pain de campagne', '308.00', 276, '1108.80'),
            product('103', 'Croissant au beurre', '620.00', 305, '868.00'),
            product('104', 'Pain au chocolat', '435.00', 247, '696.00'),
            product('105', 'Tartelette au citron', '120.00', 90, '456.00'),
        ],
        pagination: { next_cursor: null },
    },
    stock: {
        alerts_only: false,
        summary: {
            basis: 'stock_threshold_only', complete: true, products_examined: 24, out: 1, low: 2,
            at_threshold: 2, check_stock: 0, untracked: 1, above_threshold: 18,
        },
        data: [
            item(105, 'Tartelette au citron', 'out', '0.00', '6.00', '6.00'),
            item(102, 'Pain de campagne', 'low', '3.00', '12.00', '9.00'),
            item(103, 'Croissant au beurre', 'low', '8.00', '20.00', '12.00'),
            item(101, 'Baguette tradition', 'at_threshold', '30.00', '30.00', '0.00'),
            item(104, 'Pain au chocolat', 'at_threshold', '15.00', '15.00', '0.00'),
            item(106, 'Café allongé', 'untracked', null, null, null),
        ],
        pagination: { next_cursor: null },
    },
};
