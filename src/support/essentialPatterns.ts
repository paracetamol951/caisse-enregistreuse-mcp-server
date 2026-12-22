import { z } from 'zod';
import type { essentialSales } from '../tools/detailedReports.js';
import type { salesOutput } from '../tools/partnerReads.js';
import { addDecimal, compareDecimal, divideDecimal, multiplyDecimal, subtractDecimal } from './essentialDecimal.js';

const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;
const weekday = z.enum(days);
const hour = z.string().regex(/^(?:[01]\d|2[0-3])$/);
const count = z.number().int().safe().nonnegative();
const amount = z.string().regex(/^-?\d+(?:\.\d+)?$/);
const perDay = z.object({
    weekday, occurrences: count.positive(), days_with_orders: count, sale_count: count, refund_count: count,
    net_sales_amount: amount, average_net_sales_amount: amount.describe('Per calendar occurrence, including days without orders.'),
});
const perHour = z.object({
    hour, order_count: count.describe('Orders including refunds, not unique visitors.'), net_sales_amount: amount,
});
export const salesPatternsOutput = z.object({
    weekdays: z.object({
        status: z.enum(['complete', 'incomplete']),
        by_weekday: z.array(perDay).max(7),
        best_by_average_net_sales: z.array(weekday).max(7).describe('All ties for the highest positive daily average.'),
        net_sales_difference: amount.nullable().describe('Sum of daily net amounts minus report total. Rounding can affect the sum.'),
    }),
    hours: z.object({
        status: z.enum(['complete', 'incomplete', 'unavailable']),
        by_local_hour: z.array(perHour).max(24),
        best_by_net_sales: z.array(hour).max(24).describe('Local hours tied for the highest positive net sales total.'),
        busiest_by_order_count: z.array(hour).max(24),
    }),
    totals_match: z.boolean().nullable().describe('Whether the two reports agree on order count and net sales. Their accounting bases can differ.'),
});

type Patterns = z.infer<typeof salesPatternsOutput>;
type Sales = z.infer<typeof salesOutput>;
type Hours = z.infer<z.ZodObject<typeof essentialSales>>;

function leaders<T>(rows: T[], compare: (a: T, b: T) => number) {
    const best: T[] = [];
    for (const row of rows) {
        const order = best.length ? compare(row, best[0]) : 1;
        if (order > 0) best.length = 0;
        if (order >= 0) best.push(row);
    }
    return best;
}

function groupDays({ period, totals, by_business_day: rows }: Sales): Patterns['weekdays'] {
    const incomplete: Patterns['weekdays'] = {
        status: 'incomplete', by_weekday: [], best_by_average_net_sales: [], net_sales_difference: null,
    };
    const start = Date.parse(period.from), end = Date.parse(period.to), day = 86_400_000;
    if (!(start <= end && end - start < 360 * day)) return incomplete;
    const byDate = new Map(rows.map(row => [row.date, row]));
    if (byDate.size !== rows.length || rows.some(row => row.date < period.from || row.date > period.to)) return incomplete;

    // The SQL summary groups only dates with orders. A missing date contributes
    // zero only if the daily counts reconcile with the full-period counts.
    if (rows.reduce((n, row) => n + row.sale_count, 0) !== totals.sale_count ||
        rows.reduce((n, row) => n + row.refund_count, 0) !== totals.refund_count) return incomplete;
    const groups = days.map(weekday => ({ weekday, occurrences: 0, days_with_orders: 0, sale_count: 0,
        refund_count: 0, net_sales_amount: '0.00' }));
    // These are already local business dates. Use UTC for calendar arithmetic
    // so the host time zone and DST do not change the weekday or denominator.
    for (let t = start; t <= end; t += day) {
        const date = new Date(t);
        const group = groups[(date.getUTCDay() + 6) % 7];
        group.occurrences++;
        const row = byDate.get(date.toISOString().slice(0, 10));
        if (!row) continue;
        if (row.sale_count || row.refund_count) group.days_with_orders++;
        else if (compareDecimal(row.net_sales_amount, '0') !== 0) return incomplete;
        group.sale_count += row.sale_count;
        group.refund_count += row.refund_count;
        group.net_sales_amount = addDecimal(group.net_sales_amount, row.net_sales_amount);
    }
    const sum = groups.reduce((s, row) => addDecimal(s, row.net_sales_amount), '0.00');
    const difference = subtractDecimal(sum, totals.net_sales_amount);
    if (compareDecimal(difference, '0') !== 0) return { ...incomplete, net_sales_difference: difference };
    const by_weekday = groups.filter(g => g.occurrences > 0).map(g => ({
        ...g, average_net_sales_amount: divideDecimal(g.net_sales_amount, g.occurrences),
    }));
    // Compare exact averages before rounding their display values.
    const best = leaders(by_weekday.filter(g => compareDecimal(g.net_sales_amount, '0') > 0), (a, b) =>
        compareDecimal(multiplyDecimal(a.net_sales_amount, b.occurrences), multiplyDecimal(b.net_sales_amount, a.occurrences)));
    return { status: 'complete', by_weekday, best_by_average_net_sales: best.map(g => g.weekday), net_sales_difference: difference };
}

function groupHours(period: Sales['period'], hourly?: Hours): Patterns['hours'] {
    const incomplete: Patterns['hours'] = {
        status: hourly ? 'incomplete' : 'unavailable', by_local_hour: [], best_by_net_sales: [], busiest_by_order_count: [],
    };
    if (!hourly) return incomplete;
    const { summary, data, pagination } = hourly;
    if (summary.axis !== 'hour' || summary.period.from !== period.from || summary.period.to !== period.to ||
        !summary.complete || summary.unallocated_order_count > 0 || pagination.next_cursor !== null || summary.group_count !== data.length ||
        new Set(data.map(row => row.key)).size !== data.length) return incomplete;
    const by_local_hour: Patterns['hours']['by_local_hour'] = [];
    let orders = 0, net = '0.00';
    for (const { key, order_count, net_sales_amount } of data) {
        if (key === null || !hour.safeParse(key).success || order_count <= 0) return incomplete;
        by_local_hour.push({ hour: key, order_count, net_sales_amount });
        orders += order_count;
        net = addDecimal(net, net_sales_amount);
    }
    if (orders !== summary.order_count || compareDecimal(net, summary.totals.net_sales_amount) !== 0) return incomplete;
    by_local_hour.sort((a, b) => Number(a.hour) - Number(b.hour));
    const best = leaders(by_local_hour.filter(g => compareDecimal(g.net_sales_amount, '0') > 0),
        (a, b) => compareDecimal(a.net_sales_amount, b.net_sales_amount));
    const busiest = leaders(by_local_hour, (a, b) => a.order_count - b.order_count);
    return { status: 'complete', by_local_hour, best_by_net_sales: best.map(g => g.hour),
        busiest_by_order_count: busiest.map(g => g.hour) };
}

export function salesPatterns(sales: Sales, hourly?: Hours): Patterns {
    const weekdays = groupDays(sales);
    const hours = groupHours(sales.period, hourly);
    const totals_match = weekdays.status === 'complete' && hours.status === 'complete' && hourly
        ? sales.totals.sale_count + sales.totals.refund_count === hourly.summary.order_count &&
          compareDecimal(sales.totals.net_sales_amount, hourly.summary.totals.net_sales_amount) === 0
        : null;
    return { weekdays, hours, totals_match };
}
