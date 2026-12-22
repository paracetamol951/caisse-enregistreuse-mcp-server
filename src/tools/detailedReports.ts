import { z } from 'zod';
import { definePartnerTool, partnerPagination, partnerPaging } from '../support/partnerDomainTools.js';
import { withProductNames } from '../support/essentialReads.js';

// The HTTP API builds the exclusive upper bound from the day after "to".
const day = z.iso.date().refine(value => value >= '1000-01-01' && value < '9999-12-31');
const integer = z.number().int().safe();
const count = integer.nonnegative();
const decimal = z.string().regex(/^-?[0-9]+(?:\.[0-9]+)?$/);
const axis = z.enum(['product', 'department', 'seller', 'channel', 'hour']);
const top = integer.min(1).max(1000);
const dates = {
    from: day.describe('First business date to include, YYYY-MM-DD.'),
    to: day.describe('Last business date to include, YYYY-MM-DD. Up to 360 days including both dates.'),
    cashRegisterID: integer.optional().describe('Limit the report to this cash register ID.'),
};
const summary = z.object({
    currency: z.string().regex(/^[A-Z]{3}$/), timezone: z.string(),
    period: z.object({ from: day, to: day, start_at: z.string(), end_at_exclusive: z.string() }),
    business_day: z.object({ opening_time: z.string(), date_field: z.literal('datevaleur') }),
    cash_register_id: integer.nullable(), order_count: count, complete: z.boolean(), unallocated_order_count: count,
});
const taxAmounts = { net_amount: decimal, vat_amount: decimal, gross_amount: decimal };
const vatLine = z.object({
    kind: z.enum(['standard', 'margin', 'unallocated']), rate: decimal.nullable(),
    taxable_amount: decimal.nullable(), order_count: count, ...taxAmounts,
});
const vat = {
    data: z.array(vatLine),
    summary: summary.extend({ totals: z.object(taxAmounts), rounding_adjustment: decimal }),
};
const essentialAxis = axis.exclude(['seller']);
const saleAmounts = { gross_sales_amount: decimal, refund_amount: decimal, net_sales_amount: decimal };
const sales = {
    data: z.array(z.object({
        key: z.string().nullable(), quantity: decimal.nullable(), order_count: count, ...saleAmounts,
    })).max(200),
    summary: summary.extend({ axis, top: top.nullable(), group_count: count, totals: z.object(saleAmounts) }),
    pagination: partnerPagination,
};
export const essentialSales = { ...sales, summary: sales.summary.extend({ axis: essentialAxis }) };
const errorMessages = {
    invalid_cursor: 'Reuse the cursor with the same report filters or start a fresh report.',
    invalid_parameter: 'Check the business dates, cash register ID and report options.',
    report_maintenance: 'The report is temporarily unavailable. Retry later.',
};
const invalidPeriod = { error: 'Select 1 to 360 consecutive business dates, including both endpoints.' };

export function validReportPeriod(from: string, to: string) {
    // ISO dates here denote business days, independent of DST or the server time zone.
    return from <= to && Date.parse(to) - Date.parse(from) < 360 * 86400000;
}

export const detailedReportTools = [
    definePartnerTool('report_vat', 'Review VAT by rate',
        'Read signed VAT totals and bases for inclusive business dates. Check summary.complete, unallocated rows and the rounding adjustment before interpreting historical totals.',
        ['reports.read'], dates, vat, ({ from, to, cashRegisterID }) => {
            if (!validReportPeriod(from, to)) return invalidPeriod;
            return { path: '/reports/vat', query: { from, to, cash_register_id: cashRegisterID }, errorMessages };
        }, { strict: true }),
    definePartnerTool('report_sales_breakdown', 'Break down sales by business dimension',
        'Group net sales by product, department, seller, channel or local hour for inclusive business dates. Summary totals cover the whole report. Check completeness and follow next_cursor for more groups.',
        ['reports.read'], {
            ...dates, axis: axis.describe('Group by this dimension. The seller axis also requires settings.read.'),
            top: top.optional().describe('Return at most this many groups ranked by net sales, across all pages.'),
            ...partnerPaging,
        }, sales, ({ from, to, cashRegisterID, axis, top, ...page }) => {
            if (!validReportPeriod(from, to)) return invalidPeriod;
            return { path: '/reports/sales-breakdown', query: { from, to, cash_register_id: cashRegisterID, axis, top }, page, errorMessages };
        }, { strict: true,
            merchantViewOutput: { ...sales, data: z.array(sales.data.element.extend({ product_name: z.string().nullable().optional() })).max(200) },
            essential: {
            description: 'Group net sales by product, department, channel or local hour. Check completeness and follow next_cursor for more groups.',
            input: { axis: essentialAxis },
            output: essentialSales,
            view: {
                output: { ...essentialSales, data: z.array(sales.data.element.extend({
                    product_name: z.string().nullable().optional(),
                })).max(200) },
                async render(report, read) {
                    const { summary, data } = report as z.infer<z.ZodObject<typeof essentialSales>>;
                    return summary.axis === 'product' ? { ...report, data: await withProductNames(data, read) } : report;
                },
            },
        } }),
];
