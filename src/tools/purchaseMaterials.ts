import { z } from 'zod';
import { definePartnerTool, partnerIdempotencyKey, partnerPaging, partnerPagination } from '../support/partnerDomainTools.js';

const errorMessages = {
    material_not_found: 'No matching raw material was found in the selected shop.',
    material_unit_locked: 'Stock, a supplier order, a recipe or a production batch prevents changing the stock unit.',
    material_already_started: 'Opening stock can be recorded only once, before the first movement.',
    duplicate_material: 'This material name is already in use. Check existing materials.',
    supplier_archived: 'Choose an active supplier.',
    version_conflict: 'Read the material again and review its unit, stock and costs before continuing.',
    idempotency_conflict: 'The request key has already been used with different details.',
    invalid_currency: 'Use the currency returned by purchase_capabilities.',
    purchase_conflict: 'Recheck the observed quantity and unit against the latest material record.',
    invalid_purchase: 'Check the material fields, supplier, packaging and reorder levels.',
    purchase_unavailable: 'Check the material tracking preference, licence and access rights.',
    invalid_cursor: 'Restart from the first page with the same filters.',
};
const read = { strict: true };
const create = { strict: true, mutation: true, destructive: false };
const change = { strict: true, mutation: true, destructive: true };
const path = '/purchase-materials';
const idText = z.string().regex(/^[1-9][0-9]{0,18}$/)
    .refine(value => value.length < 19 || value <= '9223372036854775807', 'ID is out of range.');
const id = z.union([idText, z.number().int().safe().positive()]);
const token = z.string().regex(/^[a-f0-9]{64}$/);
const mutation = { idempotencyKey: partnerIdempotencyKey };
const update = { materialID: id, expectedVersion: token.describe('Copy version from the latest purchase_material_get.'), ...mutation };
const confirm = z.literal(true).describe('Only after the user confirms this exact quantity, unit and optional valuation.');
const currency = z.string().regex(/^[A-Z]{3}$/).describe('Shop currency returned by purchase_capabilities.');
const text = (length: number) => z.string().trim().min(1).max(length).regex(/^[^\x00-\x1f\x7f]+$/);
const unit = text(24);
const name = text(160);
const decimals = (digits: number, allowZero = false) => {
    const format = new RegExp('^[0-9]{1,' + digits + '}(?:\\.[0-9]{1,6})?$');
    return z.union([z.string().regex(format), z.number().nonnegative()])
        .refine(value => format.test(String(value)) && (allowZero || Number(value) > 0),
            'Use a decimal with at most six fractional digits. Prefer text for precise quantities.');
};
const materialFields = {
    name: name.optional(), unit: unit.optional(), packName: z.string().trim().max(40).optional(),
    packSize: decimals(9).optional().describe('Stock units per pack. Default 1.'),
    supplierID: id.nullable().optional().describe('Active regular supplier ID, or null to unlink.'),
    reorderThreshold: decimals(9, true).nullable().optional().describe('Set both reorder levels together. Pass null for both to clear them.'),
    reorderTarget: decimals(9, true).nullable().optional().describe('Desired stock, at least the threshold.'),
};
const filters = {
    search: z.string().trim().min(1).max(250).optional(), supplierID: id.optional(), ...partnerPaging,
    needsReorder: z.boolean().optional().describe('Filter by projected shortage. Suggestions default to true.'),
};
const costs = { stock_value: z.string().nullable().optional(), cost_currency: z.string().nullable().optional() };
const material = z.object({
    id: idText, version: token, offer_version: token, name: z.string(), unit: z.string(), quantity: z.string(),
    pack_name: z.string(), pack_size: z.string(), supplier_id: idText.nullable(),
    supplier_status: z.enum(['active', 'archived', 'missing']), supplier_name: z.string().nullable().optional(),
    reorder_threshold: z.string().nullable(), reorder_target: z.string().nullable(),
    pending: z.string(), projected: z.string(), needs_reorder: z.boolean(),
    ...costs, unit_purchase_cost: z.string().nullable().optional(),
});
const detail = material.extend({
    unit_locked: z.boolean(), can_initialize: z.boolean(),
    opening_stock: z.object({ recorded_at: z.number().int(), unit: z.string(), quantity: z.string(), ...costs }).nullable(),
});
const suggestion = material.extend({
    suggestion_version: token, need: z.string(), packs: z.string(), order_quantity: z.string(),
    draft_order_ids: z.array(idText), orderable: z.boolean(), fits_order: z.boolean(),
});
const written = { data: z.object({ id: idText, version: token }), replayed: z.boolean() };

function list(route: string, { search, supplierID, needsReorder, ...page }: z.infer<z.ZodObject<typeof filters>>) {
    return {
        path: route, page, errorMessages,
        query: { search, supplier_id: supplierID, needs_reorder: needsReorder === undefined ? undefined : Number(needsReorder) },
    };
}
function write(route: string, idempotencyKey: string, body: Record<string, unknown>, method?: 'PATCH') {
    return { path: route, idempotencyKey, body, method, captureReplay: true, errorMessages };
}
function edit(fields: z.infer<z.ZodObject<typeof materialFields>>, key: string, materialID?: string | number, version?: string) {
    if (!Object.keys(fields).length) return { error: 'Supply at least one field to update.' };
    const { supplierID, reorderThreshold, reorderTarget } = fields;
    if ((reorderThreshold === undefined) !== (reorderTarget === undefined)
        || (reorderThreshold === null) !== (reorderTarget === null) || Number(reorderThreshold) > Number(reorderTarget)) {
        return { error: 'Supply the threshold and target together. The target must be at least the threshold.' };
    }
    return write(materialID ? path + '/' + materialID : path, key, {
        expected_version: version, name: fields.name, unit: fields.unit, pack_name: fields.packName,
        pack_size: fields.packSize?.toString(), supplier_id: supplierID === null ? null : supplierID?.toString(),
        reorder_threshold: reorderThreshold === null ? null : reorderThreshold?.toString(),
        reorder_target: reorderTarget === null ? null : reorderTarget?.toString(),
    }, materialID ? 'PATCH' : undefined);
}

export const purchaseMaterialTools = [
    definePartnerTool('purchase_material_list', 'List raw materials',
        'Search raw materials by name, unit, packaging, supplier or projected shortage. Costs depend on permission.',
        ['materials.read'], filters, { data: z.array(material).max(200), pagination: partnerPagination },
        args => list(path, args), read),
    definePartnerTool('purchase_material_get', 'Read a raw material',
        'Read current stock, unit restrictions, opening stock and permitted costs. A null value means unknown. Use offer_version for manual draft lines.',
        ['materials.read'], { materialID: id }, { data: detail },
        ({ materialID }) => ({ path: path + '/' + materialID, errorMessages }), read),
    definePartnerTool('purchase_material_create', 'Create a raw material',
        'Create a uniquely named material with zero stock. Use purchase_material_initialize separately for opening stock.',
        ['materials.write'], { ...materialFields, name, unit, ...mutation }, written,
        ({ idempotencyKey, ...fields }) => edit(fields, idempotencyKey), create),
    definePartnerTool('purchase_material_update', 'Edit a raw material',
        'Update only the selected fields after checking the latest version. Stock is unchanged. Check unit_locked before changing the unit.',
        ['materials.write'], { ...update, ...materialFields }, written,
        ({ idempotencyKey, materialID, expectedVersion, ...fields }) => edit(fields, idempotencyKey, materialID, expectedVersion), change),
    definePartnerTool('purchase_material_initialize', 'Record opening material stock',
        'After confirmation, set opening stock once before any movement. Optional stockValue is the total before tax and requires purchase_costs.write. Omit for an unknown cost.',
        ['materials.write'], { ...update, unit, quantity: decimals(9), stockValue: decimals(12, true).optional(),
            currency: currency.optional(), confirmed: confirm }, written,
        ({ materialID, expectedVersion, idempotencyKey, unit, quantity, stockValue, currency }) => {
            if ((stockValue === undefined) !== (currency === undefined)) return { error: 'Provide stockValue and currency together.' };
            return write(path + '/' + materialID + '/opening-stock', idempotencyKey, {
                expected_version: expectedVersion, unit, quantity: String(quantity), stock_value: stockValue?.toString(), currency,
            });
        }, change),
    definePartnerTool('purchase_material_value', 'Value existing material stock',
        'After confirmation, set the average purchase price before tax per stock unit. Copy the observed quantity and unit from purchase_material_get. Stock is unchanged.',
        ['materials.write', 'purchase_costs.write'], { ...update, unit, quantity: decimals(10),
            unitPurchaseCost: decimals(12, true), currency, confirmed: confirm }, written,
        ({ materialID, expectedVersion, idempotencyKey, unit, quantity, unitPurchaseCost, currency }) =>
            write(path + '/' + materialID + '/valuation', idempotencyKey, {
                expected_version: expectedVersion, unit, quantity: String(quantity), unit_purchase_cost: String(unitPurchaseCost), currency,
            }), change),
    definePartnerTool('material_reorder_suggest', 'Suggest raw material orders',
        'Count remaining deliveries, including overdue ones, then round the shortage up to whole packs. Check orderable and draft_order_ids before preparing a supplier draft with suggestion_version.',
        ['materials.read', 'purchase_orders.read'], filters, { data: z.array(suggestion).max(200), pagination: partnerPagination },
        args => list('/material-reorder-suggestions', args), read),
];
