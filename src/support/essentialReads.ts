import { z } from 'zod';

// Derived fields never come from the upstream payload. Apply these projections
// only to rows already filtered by the tool's authorised response schema.
export const stockState = z.enum(['untracked', 'out', 'in_stock']);

export function withStockState<T extends Record<string, unknown>>(row: T, field: 'stock' | 'stock_quantity') {
    const raw = row[field];
    if (raw === undefined) return row;
    if (raw === null || row.stock_status === 'untracked') return { ...row, stock_state: 'untracked' };
    if (typeof raw !== 'string' || !/^-?\d+(?:\.\d+)?$/.test(raw)) return row;
    // Kash reserves exactly -1 for an untracked product. Other negatives are stockouts.
    const state = /^-1(?:\.0+)?$/.test(raw) ? 'untracked' : Number(raw) <= 0 ? 'out' : 'in_stock';
    return { ...row, stock_state: state };
}

export const productLabels = z.object({
    data: z.array(z.object({
        id: z.number().int().positive().safe(), name: z.string(), short_name: z.string(),
    })).max(200),
});

export type ReadProductLabels = (id?: string) => Promise<z.infer<typeof productLabels> | undefined>;

export async function withProductNames<T extends { key: string | null }>(rows: T[], read?: ReadProductLabels) {
    const keys = new Set(rows.map(row => row.key).filter((key): key is string =>
        key !== null && /^[1-9]\d*$/.test(key) && Number.isSafeInteger(Number(key))));
    const names = new Map<string, string>();
    if (keys.size && read) {
        // The existing catalogue supports one ID or one page. Never walk the catalogue
        // or make a separate request per row. Missing or deleted products keep their ID.
        const page = await read(keys.size === 1 ? keys.values().next().value : undefined);
        for (const product of page?.data ?? []) {
            const key = String(product.id);
            const name = product.name.trim() || product.short_name.trim();
            if (keys.has(key) && name) names.set(key, name);
        }
    }
    return rows.map(row => ({ ...row, product_name: row.key === null ? null : names.get(row.key) ?? null }));
}
