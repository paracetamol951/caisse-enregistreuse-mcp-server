import { z } from 'zod';
import { compareDecimal, subtractDecimal } from './essentialDecimal.js';
import { partnerPagination } from './partnerDomainTools.js';

// Only retain the catalogue fields needed for a threshold review.
const decimal = z.string().max(128).regex(/^-?\d+(?:\.\d+)?$/);
const balance = z.object({
    product_id: z.number().int().positive(), name: z.string(), unit_id: z.number().int(),
    tracked: z.boolean(), stock_status: z.enum(['untracked', 'out', 'low', 'ok']),
    quantity: decimal.nullable(), stock_threshold: decimal.nullable(), alert: z.boolean().nullable(),
});
export const stockBalancePage = z.object({
    data: z.array(balance).max(200), pagination: partnerPagination,
});

const reasons = ['out', 'low', 'at_threshold', 'check_stock', 'untracked'] as const;
const recommendation = balance.omit({ tracked: true, stock_status: true }).extend({
    reason: z.enum(reasons),
    gap_to_threshold: z.string().regex(/^\d+(?:\.\d+)?$/).nullable()
        .describe('Shortfall to a positive stock threshold in the product unit. Not an order quantity.'),
});
const count = z.number().int().nonnegative();
export const stockRecommendationsOutput = z.object({
    data: z.array(recommendation).max(200),
    summary: z.object({
        basis: z.literal('stock_threshold_only'),
        complete: z.boolean().describe('True only if this page covers the entire selection. Counts refer to this page.'),
        products_examined: count, out: count, low: count, at_threshold: count, check_stock: count,
        untracked: count, above_threshold: count,
    }),
    pagination: partnerPagination,
});

function classify({ tracked, stock_status, quantity, stock_threshold, alert }: z.infer<typeof balance>) {
    // Kash reserves exactly -1 for untracked stock. Other negative balances can be genuine shortages.
    if (!tracked || stock_status === 'untracked' || (quantity !== null && compareDecimal(quantity, '-1') === 0)) {
        return 'untracked';
    }
    if (quantity === null || (stock_threshold !== null && compareDecimal(stock_threshold, '0') < 0)) {
        return 'check_stock';
    }
    if (compareDecimal(quantity, '0') <= 0) return stock_status === 'out' && alert === true ? 'out' : 'check_stock';
    if (stock_threshold === null) return 'check_stock';
    const level = compareDecimal(quantity, stock_threshold);
    if (level < 0) return stock_status === 'low' && alert === true ? 'low' : 'check_stock';
    if (stock_status !== 'ok' || alert !== false) return 'check_stock';
    return level === 0 ? 'at_threshold' : 'above_threshold';
}

export function stockRecommendations(page: z.infer<typeof stockBalancePage>, hasPrevious = false)
    : z.infer<typeof stockRecommendationsOutput> {
    const summary = {
        basis: 'stock_threshold_only' as const,
        complete: !hasPrevious && page.pagination.next_cursor === null,
        products_examined: page.data.length, out: 0, low: 0, at_threshold: 0,
        check_stock: 0, untracked: 0, above_threshold: 0,
    };
    const data: z.infer<typeof recommendation>[] = [];
    for (const row of page.data) {
        const reason = classify(row);
        summary[reason]++;
        if (reason === 'above_threshold') continue;
        const { product_id, name, unit_id } = row;
        const { quantity, stock_threshold, alert } = reason === 'untracked'
            ? { quantity: null, stock_threshold: null, alert: null } : row;
        const gap_to_threshold = reason !== 'check_stock' && quantity !== null &&
            stock_threshold !== null && compareDecimal(stock_threshold, '0') > 0
            ? subtractDecimal(stock_threshold, quantity) : null;
        data.push({ product_id, name, unit_id, quantity, stock_threshold, alert, reason, gap_to_threshold });
    }
    // Preserve catalogue order within each priority. Quantities in different units are not comparable.
    data.sort((a, b) => reasons.indexOf(a.reason) - reasons.indexOf(b.reason));
    return { data, summary, pagination: page.pagination };
}
