import { z } from 'zod';
import { definePartnerTool } from '../support/partnerDomainTools.js';
import { productBuyingPrice } from './productCosts.js';

const read = ['catalog.read'] as const;
const write = ['catalog.write', 'catalog.read'] as const;
const cost = ['purchase_costs.read', 'purchase_costs.write'] as const;

export function productWriteAdditionalScopes(name: string, args: unknown) {
    if ((name === 'product_create' || name === 'product_update') && args && typeof args === 'object'
        && 'fields' in args && args.fields && typeof args.fields === 'object' && 'buying_price' in args.fields) return cost;
    return [];
}

const id = z.number().int().positive().safe();
const relation = z.number().int().min(0).max(2147483647);
const version = z.string().regex(/^[a-f0-9]{64}$/);
const selection = { product_id: id };
const snapshot = { id, version };
const confirmed = {
    confirm: z.literal(true).describe('Only after the user confirms this exact operation in the selected shop.'),
    idempotency_key: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{7,127}$/)
        .describe('Use a new key for each operation. Repeat the same key and arguments on retry.'),
};
const targeted = {
    ...confirmed, ...selection,
    expected_version: version.describe('Copy data.version from product_dependencies or product_options.'),
};
// JSON Schema carries the pattern but no JS Unicode flag. Spell out the C0,
// DEL and C1 ranges so readers without Unicode property escapes agree.
const noControls = /^[^\x00-\x1F\x7F-\x9F]*$/;
const code = z.string().max(64).regex(noControls).refine(v => v.trim() === v);
const input = z.strictObject({
    name: z.string().min(1).max(100).regex(noControls).refine(v => v.trim() === v),
    price: z.string().regex(/^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/).describe('Sale price in the shop currency.'),
    department_id: relation.describe('Shop department ID, or 0 for none.'),
    vat_id: relation.describe('Shop VAT rate ID, or 0 to use the catalogue default.'),
    unit_id: id.optional().describe('From product_unit_list. Defaults to 53 (piece) for a new product.'),
    barcode: code.optional().describe('Keep leading zeroes. An empty string clears the code.'),
    internal_reference: code.optional(),
    shop_hidden: z.boolean().optional().describe('Hide from the online shop.'),
    buying_price: productBuyingPrice.optional()
        .describe('Requires purchase_costs.read and purchase_costs.write. Never returned in this receipt.'),
});
const decimal = z.string().regex(/^-?\d+(?:\.\d+)?$/);
const unit = z.object({ id, name: z.string(), symbol: z.string(), precision: z.number().int().nonnegative(),
    fractional: z.boolean(), context: z.literal('product_inventory') });
const choice = z.object({ id, name: z.string(), unit_supplement: decimal, ending: z.boolean() });
const options = z.object({ ...snapshot, enabled: z.boolean(), groups: z.array(z.object({
    id, name: z.string(), slot: z.number().int().min(0).max(4), source: z.enum(['department', 'product']),
    required_if_reached: z.literal(true), choices: z.array(choice).min(1),
})) });
const dependencies = z.object({ ...snapshot, can_archive: z.boolean(), blockers: z.array(z.enum([
    'stock_remaining', 'pack', 'purchase_order', 'open_order', 'production_recipe', 'restricted_dependency',
])) });
const saved = z.object({ ...snapshot, changed_fields: z.array(input.keyof()), fields: z.object({
    name: z.string(), price: decimal.optional(), vat_id: relation.optional(), department_id: relation.optional(),
    unit_id: id.optional(), barcode: z.string().optional(), internal_reference: z.string().optional(),
    shop_hidden: z.boolean().optional(),
}) });
const archived = z.object({ id, archived: z.literal(true) });
const receipt = { data: saved, replayed: z.boolean() };
const errorMessages = {
    version_conflict: 'Review the latest product and copy its current version from product_dependencies.',
    duplicate_barcode: 'Look up the existing product by barcode before continuing.',
    duplicate_internal_reference: 'Look up the existing product by internal reference before continuing.',
    product_in_use: 'Use product_dependencies and resolve active uses in Kash before trying again.',
    product_dependencies_unavailable: 'Ask the administrator to verify the Purchases installation before changing the product.',
    product_visibility_conflict: 'Restore availability in Kash before changing online shop visibility.',
    costs_unavailable: 'Check the shop’s licence and purchase cost settings.',
    items_quota: 'The shop has reached its product quota.',
    quota_busy: 'The catalogue is busy. Retry with the identical key and arguments.',
    idempotency_conflict: 'The key is already associated with another request. Reconcile the original operation.',
};
const mutation = { mutation: true, strict: true };

export const productWriteTools = [
    definePartnerTool('product_unit_list', 'List product inventory units',
        'Find unit IDs, symbols and decimal precision for product inventory. Sales may use a different precision.',
        read, {}, { data: z.array(unit) }, () => ({ path: '/product-units' }), { strict: true }),
    definePartnerTool('product_options', 'Resolve product options',
        'Read ordered product or department choices. Pick one choice per reached group and stop on ending. Use choice IDs in calculate_cart.',
        read, selection, { data: options }, ({ product_id }) => ({
            path: '/products/' + product_id + '/options',
            projection: z.object({ data: options.refine(row => row.id === product_id) }),
        }), { strict: true }),
    definePartnerTool('product_dependencies', 'Check product dependencies',
        'Check active uses, archive eligibility and current product version. Some reasons are masked without additional permissions.',
        read, selection, { data: dependencies }, ({ product_id }) => ({
            path: '/products/' + product_id + '/dependencies',
            projection: z.object({ data: dependencies.refine(row => row.id === product_id) }),
        }), { strict: true }),
    definePartnerTool('product_create', 'Create a product in Kash',
        'Check for duplicates and confirm the sale price, tax, department and unit. Stock starts untracked. Record stock separately.',
        write, { ...confirmed, fields: input }, receipt, ({ idempotency_key, ...body }) => ({
            path: '/products', body, idempotencyKey: idempotency_key, errorMessages,
        }), { ...mutation, destructive: false }),
    definePartnerTool('product_update', 'Update selected product fields',
        'Read product_dependencies and confirm only the fields to change. Omit other fields. Use purchase receipts for supplier deliveries.',
        write, { ...targeted, fields: input.partial().refine(fields => Object.keys(fields).length > 0) },
        receipt, ({ product_id, idempotency_key, ...body }) => ({
            path: '/products/' + product_id, method: 'PATCH', body, idempotencyKey: idempotency_key, errorMessages,
            projection: z.object({ ...receipt, data: saved.refine(row => row.id === product_id) }),
        }), mutation),
    definePartnerTool('product_archive', 'Archive a product in Kash',
        'Check product_dependencies first. Confirm withdrawal from sale. Historical orders and stock records are retained.',
        write, targeted, { data: archived, replayed: z.boolean() }, ({ product_id, idempotency_key, ...body }) => ({
            path: '/products/' + product_id + '/archive', body, idempotencyKey: idempotency_key, errorMessages,
            projection: z.object({ data: archived.refine(row => row.id === product_id), replayed: z.boolean() }),
        }), { ...mutation, destructive: true }),
];
