import { z } from 'zod';
import { definePartnerTool, partnerIdempotencyKey, partnerPaging, partnerPagination } from '../support/partnerDomainTools.js';

const recipes = '/production-recipes';
const batches = '/production-batches';
const errorMessages = {
    purchase_not_found: 'Recipe, batch, revision or stock reference unavailable in this shop.',
    version_conflict: 'Read the recipe or batch again and review the current quantities before proceeding.',
    idempotency_conflict: 'This request key has already been used with different details.',
    invalid_purchase: 'Check the recipe name, references, units and positive quantities.',
    purchase_conflict: 'Review the recipe name, stock, units and batch status. Cancellation requires enough finished stock.',
    purchase_unavailable: 'Check permissions and material and product tracking in purchase_capabilities.',
    invalid_cursor: 'Restart from the first page with the same filters.',
};
const read = { strict: true };
const create = { strict: true, mutation: true, destructive: false };
const change = { strict: true, mutation: true, destructive: true };
const stockScopes = ['production.write', 'materials.write', 'catalog.write'] as const;
const idText = z.string().regex(/^[1-9][0-9]{0,18}$/)
    .refine(value => value.length < 19 || value <= '9223372036854775807', 'ID is out of range.');
const id = z.union([idText, z.number().int().safe().positive()]);
const revision = z.union([idText, z.literal('0')]);
const token = z.string().regex(/^[a-f0-9]{64}$/);
const mutation = { idempotencyKey: partnerIdempotencyKey };
const confirmed = z.literal(true).describe('Only after the user confirms this exact operation and its quantities.');
const update = { ...mutation, expectedVersion: token.describe('Copy version from the latest record.'), confirmed };
const text = (length: number) => z.string().trim().min(1).max(length).regex(/^[^\x00-\x1f\x7f]+$/);
const unitID = z.number().int().min(0).max(4294967295).describe('Current unit ID of the finished product, including 0 for no unit.');
const quantity = (material: boolean) => {
    // Decimal stock columns return six places, even when the last product digit must be zero.
    const format = material ? /^[0-9]{1,9}(?:\.[0-9]{1,6})?$/ : /^[0-9]{1,9}(?:\.[0-9]{1,5}0?)?$/;
    return z.union([z.string().regex(format), z.number().positive()])
        .refine(value => format.test(String(value)) && Number(value) > 0, 'Use positive quantities within stock precision.')
        .describe(material ? 'Stock units consumed, up to 6 decimals.' : 'Units produced, up to 5 decimals.');
};
const materialInput = z.strictObject({ materialID: id, stockUnit: text(24), quantity: quantity(true) });
const productInput = z.strictObject({ productID: id, unitID, quantity: quantity(false) });
const materials = z.array(materialInput).min(1).max(499);
const products = z.array(productInput).min(1).max(499);
const recipeFields = { name: text(120), materials, products: z.array(productInput).length(1) };
const plan = {
    recipeID: id.optional(), recipeVersion: token.optional().describe('Required with recipeID. Copy version from production_recipe_get.'),
    materials: materials.optional(), products: products.optional(),
};

const issue = z.enum(['missing', 'unit_changed']).nullable();
const line = { quantity: z.string(), label: z.string() };
const product = z.object({ ...line, product_id: idText, unit_id: unitID });
const material = z.object({ ...line, material_id: idText, stock_unit: z.string() });
const reference = { label: z.string().nullable(), issue };
const recipe = z.object({
    id: idText, version: token, name: z.string(), available: z.boolean(),
    products: z.array(product.extend(reference)).length(1),
});
const status = z.enum(['active', 'cancelled']);
const batch = z.object({ id: idText, version: token, status, recorded_at: z.string(), revision_id: revision });
const cost = z.string().nullable().optional();
const consumption = material.extend({ material_cost: cost, cost_currency: cost });
const totals = { total_cost: cost, cost_currency: cost, unit_cost: cost };
const details = batch.extend({
    latest_revision_id: revision,
    versions: z.array(z.object({ revision_id: revision, action: z.enum(['create', 'correct', 'cancel']), recorded_at: z.string() })),
    materials: z.array(consumption), products: z.array(product), ...totals,
});
const projection = { before_stock: z.string(), after_stock: z.string() };
const preview = z.object({
    can_produce: z.boolean(),
    materials: z.array(consumption.extend({ ...projection, shortage: z.string() })),
    products: z.array(product.extend(projection)), ...totals,
});
const written = { data: z.object({ id: idText, version: token }), replayed: z.boolean() };

function write(path: string, idempotencyKey: string, body: Record<string, unknown>, method?: 'PUT') {
    return { path, idempotencyKey, method, body, captureReplay: true, errorMessages };
}
function lines({ materials, products }: z.infer<z.ZodObject<typeof plan>>) {
    return {
        materials: materials?.map(row => ({
            material_id: String(row.materialID), stock_unit: row.stockUnit, quantity: String(row.quantity),
        })),
        products: products?.map(row => ({
            product_id: String(row.productID), unit_id: row.unitID, quantity: String(row.quantity),
        })),
    };
}
function production(args: z.infer<z.ZodObject<typeof plan>>, key?: string) {
    const { recipeID, recipeVersion, materials, products } = args;
    if ((recipeID === undefined) !== (recipeVersion === undefined)) return { error: 'Supply recipeID and recipeVersion together.' };
    if (Boolean(materials) !== Boolean(products) || (!recipeID && !materials)) {
        return { error: 'Supply a recipe or both materials and products. Overrides replace both sets of quantities.' };
    }
    if (materials && products && materials.length + products.length > 500) return { error: 'Use at most 500 lines.' };
    const body = { recipe_id: recipeID?.toString(), recipe_version: recipeVersion, ...lines(args) };
    return key ? write(batches, key, body) : { path: batches + '/preview', body, errorMessages };
}

export const purchaseProductionTools = [
    definePartnerTool('production_recipe_list', 'List production recipes',
        'Search reusable recipes by recipe or product name. Availability checks references and units. Use a batch preview for live stock.',
        ['production.read'], { search: text(250).optional(), productID: id.optional(), ...partnerPaging },
        { data: z.array(recipe).max(200), pagination: partnerPagination },
        ({ search, productID, ...page }) => ({ path: recipes, page, query: { search, product_id: productID }, errorMessages }), read),
    definePartnerTool('production_recipe_get', 'Read a production recipe',
        'Check the planned materials, units, output, version and any missing or changed references before production.',
        ['production.read'], { recipeID: id }, { data: recipe.extend({ materials: z.array(material.extend(reference)) }) },
        ({ recipeID }) => ({ path: recipes + '/' + recipeID, errorMessages }), read),
    definePartnerTool('production_recipe_create', 'Create a production recipe',
        'Save a unique name, materials and exactly one planned finished product. Stock stays unchanged.',
        ['production.write'], { ...recipeFields, ...mutation }, written,
        args => write(recipes, args.idempotencyKey, { name: args.name, ...lines(args) }), create),
    definePartnerTool('production_recipe_replace', 'Replace a production recipe',
        'After confirmation, replace the complete recipe from its current version. Existing batches and stock stay unchanged.',
        ['production.write'], { recipeID: id, ...recipeFields, ...update }, written,
        args => write(recipes + '/' + args.recipeID, args.idempotencyKey, {
            name: args.name, expected_version: args.expectedVersion, ...lines(args),
        }, 'PUT'), change),
    definePartnerTool('production_batch_list', 'List production batches',
        'Browse production history by current product, status and shop date. The start date is inclusive and the end date is exclusive.',
        ['production.read'], { from: z.iso.date().optional(), to: z.iso.date().optional(), productID: id.optional(), status: status.optional(), ...partnerPaging },
        { data: z.array(batch).max(200), pagination: partnerPagination },
        ({ from, to, productID, status, ...page }) => from && to && from >= to ? { error: 'from must precede to.' }
            : { path: batches, page, query: { from, to, product_id: productID, status }, errorMessages }, read),
    definePartnerTool('production_batch_get', 'Read a production batch',
        'Read quantities, revisions and permitted costs. Omit revisionID for the latest record. Revision 0 is the original. Cancellation retains the quantities reversed.',
        ['production.read'], { batchID: id, revisionID: z.union([revision, z.number().int().safe().nonnegative()]).optional() }, { data: details },
        ({ batchID, revisionID }) => ({ path: batches + '/' + batchID, query: { revision_id: revisionID }, errorMessages }), read),
    definePartnerTool('production_batch_preview', 'Preview a production batch',
        'Check stock, shortages and permitted costs without reserving stock. Supply a recipe with its version or both actual input and output lists. Actual lists override the recipe.',
        ['production.read', 'materials.read', 'catalog.read'], plan, { data: preview }, args => production(args), read),
    definePartnerTool('production_batch_create', 'Record a production batch',
        'After confirmation, consume materials and credit finished stock together. Supply the same recipe and version or actual quantities used for the preview.',
        stockScopes, { ...plan, ...mutation, confirmed }, written, args => production(args, args.idempotencyKey), change),
    definePartnerTool('production_batch_correct', 'Correct a production batch',
        'After confirmation, submit all corrected quantities against the latest version. Only stock differences are applied. Omitted lines are removed.',
        stockScopes, { batchID: id, ...update, materials, products }, written,
        args => args.materials.length + args.products.length > 500 ? { error: 'Use at most 500 lines.' }
            : write(batches + '/' + args.batchID + '/corrections', args.idempotencyKey, {
                expected_version: args.expectedVersion, ...lines(args),
            }), change),
    definePartnerTool('production_batch_cancel', 'Cancel a production batch',
        'After confirmation, return materials and withdraw finished products if stock is sufficient. A batch can be cancelled only once.',
        stockScopes, { batchID: id, ...update }, written,
        ({ batchID, expectedVersion, idempotencyKey }) => write(batches + '/' + batchID + '/cancel', idempotencyKey, {
            expected_version: expectedVersion,
        }), change),
];
