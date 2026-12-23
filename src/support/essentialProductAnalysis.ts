import { z } from 'zod';
import { compareDecimal, percentChange, subtractDecimal } from './essentialDecimal.js';

export const productMetric = z.enum(['net_sales_amount', 'quantity']);
export const productDirection = z.enum(['declines', 'gains', 'all']);
const productKey = /^[1-9]\d{0,18}$/;
const decimal = z.string().regex(/^-?\d+(?:\.\d+)?$/);
const change = z.object({
    current: decimal, previous: decimal, delta: decimal, change_percent: decimal.nullable(),
});
const productChange = z.object({
    key: z.string().regex(productKey), product_name: z.string().nullable(),
    presence: z.enum(['both', 'current_only', 'previous_only']),
    net_sales_amount: change,
    quantity: change.extend({ current: decimal.nullable(), previous: decimal.nullable(), delta: decimal.nullable() }),
});
const count = z.number().int().nonnegative();
export const productPerformanceOutput = z.object({
    metric: productMetric, direction: productDirection, data: z.array(productChange).max(50),
    complete: z.boolean(), compared_count: count, matching_count: count, unknown_count: count,
    unattributed_count: count, truncated: z.boolean(),
});

type ProductRow = { key: string | null; net_sales_amount: string; quantity: string | null };
type ProductPeriod = { rows: readonly ProductRow[]; complete: boolean };
type Options = { metric: z.infer<typeof productMetric>; direction: z.infer<typeof productDirection>; limit: number };

function indexPeriod({ rows, complete }: ProductPeriod) {
    const products = new Map<string, ProductRow | null>();
    let unattributed = 0;
    for (const row of rows) {
        if (row.key === null || !productKey.test(row.key)) {
            unattributed++;
            complete = false;
        } else if (products.has(row.key)) {
            // The API groups once by product. A repeated key is not a second sale.
            products.set(row.key, null);
            complete = false;
        } else products.set(row.key, row);
    }
    return { products, complete, unattributed };
}

function movement(current: string, previous: string) {
    return { current, previous, delta: subtractDecimal(current, previous), change_percent: percentChange(current, previous) };
}

// Both inputs are sales breakdowns without a top filter. A missing group implies
// zero only if the corresponding report is fully allocated and all pages were read.
export function productPerformance(current: ProductPeriod, previous: ProductPeriod, { metric, direction, limit }: Options) {
    const now = indexPeriod(current), before = indexPeriod(previous);
    const keys = new Set([...now.products.keys(), ...before.products.keys()]);
    const zero = { net_sales_amount: '0.00', quantity: '0.00' };
    const matches: { row: z.infer<typeof productChange>; magnitude: string }[] = [];
    let unknown = 0;
    for (const key of keys) {
        const a = now.products.get(key), b = before.products.get(key);
        if (a === null || b === null || (!a && !now.complete) || (!b && !before.complete)) {
            unknown++;
            continue;
        }
        // The source has already signed quantities and amounts for refunds.
        const left = a ?? zero, right = b ?? zero;
        const amount = movement(left.net_sales_amount, right.net_sales_amount);
        const quantity = left.quantity === null || right.quantity === null
            ? { current: left.quantity, previous: right.quantity, delta: null, change_percent: null }
            : movement(left.quantity, right.quantity);
        const delta = metric === 'quantity' ? quantity.delta : amount.delta;
        if (delta === null) {
            unknown++;
            continue;
        }
        const sign = compareDecimal(delta, '0');
        if ((direction === 'declines' && sign >= 0) || (direction === 'gains' && sign <= 0)) continue;
        matches.push({
            magnitude: delta.replace(/^-/, ''),
            row: {
                key, product_name: null, presence: !a ? 'previous_only' : !b ? 'current_only' : 'both',
                net_sales_amount: amount, quantity,
            },
        });
    }
    // Rank the selected metric across all observed groups before limiting rows.
    matches.sort((a, b) => compareDecimal(b.magnitude, a.magnitude) || compareDecimal(a.row.key, b.row.key));
    return {
        metric, direction, data: matches.slice(0, limit).map(entry => entry.row),
        complete: now.complete && before.complete && unknown === 0,
        compared_count: keys.size - unknown, matching_count: matches.length, unknown_count: unknown,
        unattributed_count: now.unattributed + before.unattributed, truncated: matches.length > limit,
    };
}
