import { z } from 'zod';
import { stockState, withStockState } from '../support/essentialReads.js';
import { definePartnerTool, partnerPagination, partnerPaging } from '../support/partnerDomainTools.js';

const positive = z.number().int().positive();
export const inventoryIdText = z.string().regex(/^[1-9][0-9]{0,18}$/).refine(value =>
    value.length < 19 || value <= '9223372036854775807', 'ID is out of range.');
export const inventoryID = z.union([inventoryIdText, positive]);
const department = z.number().int().nonnegative();
const decimal = z.string().regex(/^-?[0-9]+(?:\.[0-9]+)?$/);
const date = z.iso.date().refine(value => value >= '0001-01-01');
const from = date.optional().describe('First local date to include, YYYY-MM-DD.');
const to = date.optional().describe('First local date to exclude, YYYY-MM-DD.');
const timestamp = z.iso.datetime({ offset: true });
const text = (max: number) => z.string().min(1).refine(value =>
    value.trim() !== '' && !/[\x00-\x1f\x7f]/.test(value) && Array.from(value).length <= max);
export const productReference = text(255);
const status = z.enum(['untracked', 'out', 'low', 'ok']);
const filters = {
    productID: inventoryID.optional(), departmentID: department.optional(), supplierID: inventoryID.optional(),
    stockStatus: status.optional().describe('Untracked, out at zero or below, low above zero and below the alert threshold, or ok.'),
    atOrBelowThreshold: z.boolean().optional().describe('True selects tracked products at or below their effective threshold, including zero and negative stock. False or omitted adds no restriction. Combined with every other filter.'),
};
const page = <T extends z.ZodType>(item: T) => ({ data: z.array(item).max(200), pagination: partnerPagination });
const errorMessages = {
    invalid_cursor: 'Reuse the original shop, filters and field selection with the previous next_cursor, or start a fresh search.',
    invalid_parameter: 'Check the filter names, dates, identifiers and enabled shop options.',
};
const read = { strict: true };

const defaultFields = {
    id: positive, department_id: z.number().int(), vat_id: z.number().int(), unit_id: z.number().int(),
    name: z.string(), short_name: z.string(), barcode: z.string(), price: decimal, stock_quantity: decimal.nullable(),
    currency: z.string(), unavailable: z.boolean(), shop_hidden: z.boolean(),
};
// Bulk base responses can come from older servers. Missing fields are distinct from explicit nulls.
export const departmentAndThreshold = z.object({
    department_name: z.string().nullable(),
    stock_threshold: decimal.nullable(),
    stock_threshold_source: z.enum(['product', 'default']).nullable(),
    stock_threshold_override: decimal.nullable(),
});
const product = z.object({
    ...defaultFields, ...departmentAndThreshold.shape,
    internal_reference: z.string(), supplier_id: z.number().int().nullable(),
    stock_status: status, expiry_date: date.nullable(), buying_price: decimal.optional(),
});
const essentialProduct = product.omit({ buying_price: true });
const fields = z.array(product.keyof()).min(1).max(Object.keys(product.shape).length)
    .refine(keys => keys.length === new Set(keys).size, 'Select each field only once.');

const balance = z.object({
    ...departmentAndThreshold.partial().shape,
    product_id: positive, department_id: z.number().int(), supplier_id: z.number().int().nullable(),
    unit_id: z.number().int(), name: z.string(), tracked: z.boolean(), quantity: decimal.nullable(),
    stock_threshold: decimal.nullable(), stock_status: status, alert: z.boolean().nullable(),
    observed_at: timestamp, version: z.string().regex(/^[a-f0-9]{64}$/),
    stock_version: z.string().regex(/^[a-f0-9]{64}$/).nullable().optional(),
});

export const inventoryTools = [
    definePartnerTool('product_list', 'Search the Kash product catalogue',
        'Filter products by name, exact codes, supplier, department, stock or expiry. Choose the fields to return. The product ID is always included.',
        ['catalog.read'], {
            ...filters, q: text(120).optional().describe('Search the product name or short name with up to 120 characters.'),
            internalReference: productReference.optional().describe('Exact internal reference up to 255 characters, including leading zeroes.'),
            barcode: productReference.optional().describe('Exact barcode up to 255 characters, including leading zeroes.'),
            expiryFrom: from, expiryTo: to,
            fields: fields.optional().describe('Select unique output fields. stock_threshold is the effective threshold. Select stock_threshold_source and stock_threshold_override to distinguish a product value from the shop default. buying_price requires purchase_costs.read and an eligible shop.'),
            ...partnerPaging,
        }, page(product.partial().extend({ id: positive })),
        ({ productID, departmentID, supplierID, q, internalReference, barcode, stockStatus, atOrBelowThreshold, expiryFrom, expiryTo, fields, ...paging }) => {
            if (expiryFrom && expiryTo && expiryFrom >= expiryTo) return { error: 'expiryFrom must precede expiryTo.' };
            // Always specify a projection. The legacy catalogue may otherwise include buying prices.
            const selected = fields ?? Object.keys(defaultFields);
            const mask: Partial<Record<keyof typeof product.shape, true>> =
                Object.fromEntries([...selected, 'id'].map(field => [field, true as const]));
            return {
                path: '/products', query: {
                    id: productID, department_id: departmentID, supplier_id: supplierID, q, internal_reference: internalReference,
                    barcode, stock_status: stockStatus, at_or_below_threshold: atOrBelowThreshold?.toString(),
                    expiry_from: expiryFrom, expiry_to: expiryTo, fields: selected.join(','),
                }, page: paging, projection: z.object(page(product.pick(mask))), errorMessages,
            };
        }, { ...read,
            merchantViewOutput: page(product.partial().extend({ id: positive, stock_state: stockState.optional() })),
            essential: {
            input: { fields: z.array(essentialProduct.keyof()).min(1).max(Object.keys(essentialProduct.shape).length)
                .refine(keys => keys.length === new Set(keys).size, 'Select each field only once.').optional() },
            output: page(essentialProduct.partial().extend({ id: positive })),
            view: {
                output: page(essentialProduct.partial().extend({ id: positive, stock_state: stockState.optional() })),
                render(page) {
                    const rows = page.data as Record<string, unknown>[];
                    return { ...page, data: rows.map(row => withStockState(row, 'stock_quantity')) };
                },
            },
        } }),
    definePartnerTool('inventory_balances', 'Read current Kash product stock',
        'Read current quantities, tracking, alerts and the version of each balance. Optionally include outstanding quantities from purchase orders separately.',
        ['catalog.read'], {
            ...filters, includeExpected: z.boolean().optional().describe('Include expected_quantity. Requires purchase_orders.read and active restocking.'),
            ...partnerPaging,
        }, page(balance.extend({ expected_quantity: decimal.optional() })),
        ({ productID, departmentID, supplierID, stockStatus, atOrBelowThreshold, includeExpected, ...paging }) => ({
            path: '/inventory/balances', query: {
                product_id: productID, department_id: departmentID, supplier_id: supplierID,
                stock_status: stockStatus, at_or_below_threshold: atOrBelowThreshold?.toString(),
                include_expected: includeExpected?.toString(),
            }, page: paging, errorMessages,
            projection: z.object(page(includeExpected ? balance.extend({ expected_quantity: decimal }) : balance)),
        }), { ...read, essential: {
            description: 'Read current quantities, tracking, alerts and the version of each balance.',
            omit: ['includeExpected'], output: page(balance),
        } }),
];

export function additionalInventoryScopes(name: string, args: unknown) {
    const input = args && typeof args === 'object' ? args : {};
    if (name === 'product_list' && 'fields' in input && Array.isArray(input.fields) && input.fields.includes('buying_price')) {
        return ['purchase_costs.read'] as const;
    }
    if (name === 'inventory_balances' && 'includeExpected' in input && input.includeExpected === true) {
        return ['purchase_orders.read'] as const;
    }
    return [];
}
