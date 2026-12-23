import { z } from 'zod';
import { salesOutput } from '../tools/partnerReads.js';
import { averageChange, compareDecimal, divideDecimal, percentChange, subtractDecimal } from './essentialDecimal.js';
import { analysisContext, comparisonContext } from './essentialPeriods.js';

type Report = z.infer<typeof salesOutput>;
const amount = z.string().regex(/^-?\d+(?:\.\d+)?$/);
const indicators = salesOutput.shape.totals.extend({
    average_gross_ticket: amount.nullable().describe('Gross sales per sale, excluding refunds. Null without sales.'),
    net_per_business_day: amount.describe('Net sales per calendar business date, including days without sales.'),
});
export const overviewOutput = analysisContext.extend({
    totals: indicators,
    by_cash_register: salesOutput.shape.by_cash_register.max(10),
    register_count: z.number().int().nonnegative(),
    registers_truncated: z.boolean(),
});
const movement = z.object({ delta: amount.nullable(), change_percent: amount.nullable() });
const counts = movement.extend({ delta: z.number().int() });
export const compareOutput = comparisonContext.extend({
    current_totals: indicators, previous_totals: indicators,
    changes: z.object({
        net_sales_amount: movement, gross_sales_amount: movement, refund_amount: movement,
        sale_count: counts, refund_count: counts, average_gross_ticket: movement, net_per_business_day: movement,
    }),
});

function measures({ totals }: Report, days: number) {
    return {
        ...totals,
        average_gross_ticket: totals.sale_count ? divideDecimal(totals.gross_sales_amount, totals.sale_count) : null,
        net_per_business_day: divideDecimal(totals.net_sales_amount, days),
    };
}

export function overview(context: z.infer<typeof analysisContext>, report: Report) {
    const registers = [...report.by_cash_register].sort((a, b) => compareDecimal(b.net_sales_amount, a.net_sales_amount));
    return {
        ...context, totals: measures(report, context.current.days),
        by_cash_register: registers.slice(0, 10), register_count: registers.length, registers_truncated: registers.length > 10,
    };
}

function difference(current: string, previous: string) {
    return { delta: subtractDecimal(current, previous), change_percent: percentChange(current, previous) };
}

function countChange(current: number, previous: number) {
    return { delta: current - previous, change_percent: percentChange(String(current), String(previous)) };
}

export function compareSales(context: z.infer<typeof comparisonContext>, current: Report, previous: Report) {
    const now = measures(current, context.current.days);
    const before = measures(previous, context.previous.days);
    return {
        ...context, current_totals: now, previous_totals: before,
        changes: {
            net_sales_amount: difference(now.net_sales_amount, before.net_sales_amount),
            gross_sales_amount: difference(now.gross_sales_amount, before.gross_sales_amount),
            // Refunds are signed. A more negative delta reduces net sales.
            refund_amount: difference(now.refund_amount, before.refund_amount),
            sale_count: countChange(now.sale_count, before.sale_count),
            refund_count: countChange(now.refund_count, before.refund_count),
            average_gross_ticket: averageChange(now.gross_sales_amount, now.sale_count, before.gross_sales_amount, before.sale_count),
            net_per_business_day: averageChange(now.net_sales_amount, context.current.days, before.net_sales_amount, context.previous.days),
        },
    };
}
