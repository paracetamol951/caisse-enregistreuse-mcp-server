import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { merchantFileFields } from '../support/merchantWorkerPrivacy.js';
import { purchaseMaterialTools } from './purchaseMaterials.js';
import { purchaseExpenseTools } from './purchaseExpenses.js';
import { purchaseProductionTools } from './purchaseProduction.js';
import { purchaseDispatchTools } from './purchaseDispatches.js';
import { purchaseSupplierFileTools } from './purchaseSupplierFiles.js';
import { hostedReceiptPriceFields, priceProvidedForUpdate, priceRequired, receiptBodyLimit, receiptPriceFields, receiptPriceScopes } from './productCosts.js';
import {
    definePartnerTool, partnerIdempotencyKey, partnerPaging, partnerPagination, registerOAuthPartnerTools,
    registerStdioPartnerTools, type PartnerOAuthOptions,
} from '../support/partnerDomainTools.js';

export const purchaseScopes = [
    'purchase_orders.read', 'purchase_orders.write', 'receipts.read', 'receipts.write', 'receipts.correct',
    'suppliers.read', 'suppliers.write', 'purchase_costs.read',
    'purchase_costs.write', 'materials.read', 'materials.write', 'expenses.read', 'expenses.write',
    'expenses.settle', 'expense_files.read', 'expense_files.write',
    'production.read', 'production.write', 'purchase_orders.send',
] as const;

const errorMessages = {
    supplier_not_found: 'No supplier was found in the connected shop.',
    duplicate_supplier: 'A similar supplier already exists. Review the matching records before authorizing a duplicate.',
    invalid_supplier: 'Check the supplier name, contact details and lead time.',
    archive_unavailable: 'This shop cannot archive or reactivate suppliers at present.',
    supplier_archived: 'This supplier is archived. Review its status before continuing.',
    lead_days_required: 'Provide the delivery lead time in whole days.',
    idempotency_conflict: 'This key was already used with different details. Check the original operation.',
    version_conflict: 'This record has changed. Read the current version and review the operation again.',
    stock_disabled: 'Article stock tracking is disabled in this shop.',
    invalid_cursor: 'Request a fresh first page with the same filters.',
    purchase_conflict: 'This action conflicts with the current purchase state. Review the record before continuing.',
    purchase_unavailable: 'This purchase feature is unavailable in the connected shop.',
    invalid_purchase: 'Check the supplier, product IDs, prices and quantities.',
    purchase_not_found: 'No matching purchase was found in the connected shop.',
    product_not_found: 'No matching product was found in the connected shop.',
    exceeds_remaining: 'A quantity exceeds the amount still expected on this purchase order.',
    invalid_order_status: 'The current purchase order status does not allow this action.',
    unsupported_destination: 'Choose a supported destination. For a supplier order it must match the order line.',
    material_not_found: 'No matching raw material was found for this shop or supplier.',
    materials_disabled: 'Raw material tracking is disabled in this shop.',
    suppliers_disabled: 'Supplier management is disabled in this shop.',
    unsupported_receipt: 'This receipt cannot be changed through the connector.',
    invalid_parameter: 'Check the request fields, dates, units and references.',
    invalid_receipt: 'Check the delivery quantities, stock units, pre-tax unit prices and purchase order lines.',
    costs_unavailable: 'Check purchase price tracking, shop currency and licence before submitting a priced receipt.',
    receipt_conflict: 'Check available stock, quantities already sold and the balance remaining on the purchase order.',
    insufficient_stock: 'The available stock is too low to reverse this quantity.',
    order_not_found: 'No such purchase order was found in this shop.',
    receipt_not_found: 'No such receipt was found in this shop.',
};
const unavailable = 'Kash could not confirm the result. Retry writes only with the original idempotencyKey and identical arguments.';

const read = { strict: true };
const add = { strict: true, mutation: true, destructive: false };
const change = { strict: true, mutation: true, destructive: true };
const key = { idempotencyKey: partnerIdempotencyKey };
const confirm = {
    confirmed: z.literal(true).describe('Use only after the user has confirmed this exact action on the current version.'),
};
const idText = z.string().regex(/^[1-9][0-9]{0,18}$/)
    .refine(value => value.length < 19 || value <= '9223372036854775807', 'ID is out of range.');
const id = z.union([idText, z.number().int().safe().positive()]);
const version = { expectedVersion: z.string().regex(/^[a-f0-9]{64}$/).describe('Exact version returned by the latest read.') };
const revision = { expectedVersion: z.string().regex(/^(0|[1-9][0-9]{0,18})$/).describe('Version from stock_receipt_get, initially "0".') };
const leadDays = z.number().int().min(1).max(2147483647);
const period = {
    from: z.iso.date().optional().describe('First local date to include, YYYY-MM-DD.'),
    to: z.iso.date().optional().describe('First local date to exclude, YYYY-MM-DD.'),
};
const reason = { reason: z.string().max(500).optional() };
const orderStatus = z.enum(['Precommande', 'Commande', 'PartiellementRecue', 'Recu', 'ReliquatClos', 'SansLivraison', 'Canceled', 'Epuise']);
const receiptStatus = z.enum(['active', 'corrected', 'cancelled']);

function decimal(format: RegExp, allowZero = false) {
    return z.union([z.string().regex(format), z.number().nonnegative()])
        .refine(value => format.test(String(value)) && (allowZero || Number(value) > 0),
            'Use a decimal within the supported range and precision. Send small quantities as text.');
}
function uniqueLines<T extends z.ZodType>(line: T, ref: (row: z.infer<T>) => string | number) {
    return z.array(line).min(1).max(500).refine(rows =>
        new Set(rows.map(row => String(ref(row)))).size === rows.length, 'Duplicate line ID. Combine the quantities.');
}
const draftValues = {
    quantity: decimal(/^[0-9]{1,5}(?:\.[0-9]{1,5})?$/),
    unitPrice: decimal(/^[0-9]{1,10}(?:\.[0-9]{1,5})?$/, true).describe('Price before tax per article unit or per material pack.'),
};
const materialDraft = {
    ...draftValues, materialID: id,
    quantity: draftValues.quantity.describe('Number of packs ordered, using the current supplier offer.'),
};
const draftLines = uniqueLines(z.union([
    z.strictObject({ ...draftValues, productID: id }),
    z.strictObject({ ...materialDraft, offerVersion: version.expectedVersion.describe('offer_version from the current material.') }),
    z.strictObject({ ...materialDraft, suggestionVersion: version.expectedVersion.describe('suggestion_version from material_reorder_suggest.') }),
]), row => 'productID' in row ? 'article:' + row.productID : 'material:' + row.materialID);
const packFormat = /^[0-9]{1,9}(?:\.[0-9]{1,6})?$/;
const packSize = decimal(packFormat).optional().describe('Stock units per pack. Defaults to the material order pack, current receipt pack on correction, otherwise one.');
const packs = { packs: decimal(packFormat), packSize, packName: z.string().max(40).optional() };
const directReceiptLines = (prices: typeof receiptPriceFields | typeof hostedReceiptPriceFields) => z.array(z.discriminatedUnion('destination', [
    z.strictObject({ ...packs, destination: z.literal('article'), productID: id, ...prices })
        .refine(priceProvidedForUpdate, priceRequired),
    z.strictObject({
        ...packs, destination: z.literal('material'), materialID: id,
        stockUnit: z.string().trim().min(1).max(24).describe('Exact stock unit of the material.'),
        purchaseCost: decimal(/^[0-9]{1,12}(?:\.[0-9]{1,6})?$/, true).optional()
            .describe('Total before tax for this entire line, in shop currency. Omission makes the material valuation unknown.'),
    }),
    z.strictObject({ ...packs, destination: z.literal('none'), label: z.string().trim().min(1).max(200) }),
])).min(1).max(500).refine(lines => {
    const refs = lines.flatMap(line => line.destination === 'none' ? []
        : [line.destination === 'article' ? 'article:' + line.productID : 'material:' + line.materialID]);
    return new Set(refs).size === refs.length;
}, 'Combine quantities for the same product or material.');
const directLines = directReceiptLines(receiptPriceFields);
const receiptInput = {
    orderID: id, ...version,
    lines: uniqueLines(z.strictObject({
        orderLineID: id.describe('Line ID from purchase_order_get, distinct from the product ID.'),
        ...packs, destination: z.enum(['article', 'material']).optional().describe('Set material for a material order line. Defaults to article.'),
    }), row => row.orderLineID).describe('Use whole totals for items sold by the piece.'),
};
const correctionLines = uniqueLines(z.strictObject({
    lineID: id, packs: decimal(packFormat, true), packSize,
}), row => row.lineID).refine(lines => lines.some(line => Number(line.packs) > 0),
    'Keep at least one nonzero line, or use stock_receipt_cancel.');

function draftBody(lines: z.infer<typeof draftLines>) {
    return lines.map(line => ({
        ...('productID' in line ? { product_id: String(line.productID) } : {
            material_id: String(line.materialID),
            ...('offerVersion' in line ? { offer_version: line.offerVersion } : { suggestion_version: line.suggestionVersion }),
        }),
        quantity: String(line.quantity), unit_price: String(line.unitPrice),
    }));
}
function directBody(lines: z.infer<typeof directLines>) {
    return lines.map(line => ({
        destination: line.destination, packs: String(line.packs), pack_size: line.packSize?.toString(), pack_name: line.packName,
        ...(line.destination === 'none' ? { label: line.label }
            : line.destination === 'article' ? {
                product_id: String(line.productID), unit_buying_price_ht: line.unitBuyingPriceHT,
                update_product_buying_price: line.updateProductBuyingPrice,
            }
            : { material_id: String(line.materialID), stock_unit: line.stockUnit, purchase_cost: line.purchaseCost?.toString() }),
    }));
}
function receiptBody({ expectedVersion, lines }: z.infer<z.ZodObject<typeof receiptInput>>) {
    return {
        expected_version: expectedVersion,
        lines: lines.map(line => ({
            order_line_id: String(line.orderLineID), packs: String(line.packs), pack_size: line.packSize?.toString(),
            destination: line.destination, pack_name: line.packName,
        })),
    };
}

const supplierFields = {
    name: z.string().trim().min(1).max(120).optional(),
    address1: z.string().max(120).optional(), address2: z.string().max(120).optional(),
    postalCode: z.string().max(10).optional(), city: z.string().max(120).optional(), country: z.string().max(10).optional(),
    email: z.string().max(100).optional(), phone: z.string().max(30).optional(),
    vatNumber: z.string().max(30).optional(), registrationNumber: z.string().max(30).optional(),
    leadDays: z.number().int().min(0).max(2147483647).optional(),
};
function supplierBody(fields: z.infer<z.ZodObject<typeof supplierFields>>) {
    return {
        name: fields.name, address1: fields.address1, address2: fields.address2, postal_code: fields.postalCode,
        city: fields.city, country: fields.country, email: fields.email, phone: fields.phone,
        vat_number: fields.vatNumber, registration_number: fields.registrationNumber, lead_days: fields.leadDays,
    };
}
const search = z.string().trim().min(1).max(250).optional();
const stockFilters = {
    supplierID: id.optional(), productID: id.optional(), orderID: id.optional(), ...partnerPaging,
};
function stockReport(path: string, { supplierID, productID, orderID, ...page }: z.infer<z.ZodObject<typeof stockFilters>>) {
    return { path, page, query: { supplier_id: supplierID, product_id: productID, order_id: orderID }, errorMessages };
}

function write(path: string, idempotencyKey: string, body: Record<string, unknown>, method?: 'PUT' | 'PATCH') {
    return { path, body, method, idempotencyKey, captureReplay: true, errorMessages };
}
function pageOf<T extends z.ZodType>(row: T) {
    return { data: z.array(row).max(200), pagination: partnerPagination };
}
function written<T extends z.ZodType>(row: T) {
    return { data: row, replayed: z.boolean() };
}

const supplier = z.object({
    id: idText, version: z.string(), name: z.string(), address1: z.string(), address2: z.string(),
    postal_code: z.string(), city: z.string(), country: z.string(), email: z.string(), phone: z.string(),
    vat_number: z.string(), registration_number: z.string(), lead_days: z.number().int(), archived: z.boolean(),
    dependencies: z.object({
        products: z.number().int().nonnegative().optional(), departments: z.number().int().nonnegative().optional(),
        orders: z.number().int().nonnegative().optional(), open_orders: z.number().int().nonnegative().optional(),
        orders_path: z.string().optional(),
    }).optional(),
});
const product = z.object({
    id: idText, name: z.string(), barcode: z.string(), unit_id: z.string(), stock: z.string(),
    threshold: z.string(), via_department: z.boolean(), buying_price: z.string().optional(),
});
const suggestion = product.extend({
    mode: z.enum(['sales', 'threshold', 'manual']), supplier_id: idText, lead_days: z.number().int(), month: z.string(),
    sales: z.string(), expected: z.string(), later: z.string(), draft_order_ids: z.array(idText),
    target: z.string(), suggested: z.string(), as_of: z.string(),
});
const lot = z.object({
    product_id: idText, name: z.string(), unit_id: z.string(), stock: z.string(), unallocated: z.string(),
    discrepancy: z.string(), unallocated_unit_cost: z.string().optional(), currency: z.string(),
    lots: z.array(z.object({
        order_id: idText.nullable(), line_id: idText, supplier_id: idText.nullable(),
        purchased_on: z.string().nullable(), received_on: z.string().nullable(), quantity: z.string(),
        unit_cost: z.string().optional(),
    })),
});
const valuation = z.object({
    product_id: idText, name: z.string(), unit_id: z.string(), quantity: z.string(), cost: z.string().nullable(),
    selling_value: z.string(), currency: z.string(), discrepancy: z.string(),
});

const document = z.object({
    filename: z.string(), content_type: z.literal('application/pdf'),
    base64: z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/),
});


export const purchaseCapabilities = z.object({
    shop_id: idText, currency: z.string(), costs: z.boolean(), article_stock: z.boolean(), direct_receipts: z.boolean(),
    cost_write: z.boolean().optional(), material_tracking: z.boolean().optional(), expense_entry: z.boolean().optional(),
    actions: z.array(z.string()), unavailable: z.record(z.string(), z.string()), destinations: z.array(z.enum(['article', 'material', 'none'])),
    limits: z.object({ lines: z.number().int(), page: z.number().int() }),
});
const order = z.object({
    id: idText, supplier_id: idText, supplier: z.string(), status: orderStatus, remaining_lines: z.number().int().nonnegative(),
    ordered_on: z.string().nullable(), sent_on: z.string().nullable(), expected_on: z.string().nullable(),
    lead_days: z.number().int(), late: z.boolean(), remindable: z.boolean(), total: z.string().optional(), currency: z.string(),
});
const orderDetails = order.extend({
    version: z.string(), actions: z.array(z.string()), removed_line_ids: z.array(idText).optional(),
    lines: z.array(z.object({
        id: idText, product_id: idText.nullable(), material_id: idText.nullable(), label: z.string(),
        barcode: z.string(), unit_id: z.string(), unit: z.string(), pack_size: z.string(), ordered: z.string(),
        ordered_packs: z.string().optional(), pack_name: z.string().optional(),
        received: z.string(), received_in_stock: z.string(), received_outside_stock: z.string(),
        abandoned: z.string(), remaining: z.string(), unit_price: z.string().optional(),
    })),
});

const delivery = z.object({
    id: idText.nullable(), order_id: idText, status: orderStatus, version: z.string(), can_receive: z.boolean().optional(),
    lines: z.array(z.object({
        order_line_id: idText, product_id: idText.nullable(), material_id: idText.nullable().optional(),
        destination: z.enum(['article', 'material']).optional(), previous_stock: z.string().nullable(),
        added: z.string(), new_stock: z.string().nullable(), remaining: z.string(),
    })),
    remainder: z.array(z.object({ order_line_id: idText, quantity: z.string() })),
});
const receipt = z.object({
    id: idText, order_id: idText.nullable(), supplier_id: idText.nullable(), supplier: z.string(),
    origin: z.enum(['direct', 'order']), received_at: z.string(), closed_order: z.boolean(),
    status: receiptStatus, version: z.string(),
});
const receiptLine = z.object({
    id: idText, order_line_id: idText.nullable(), destination: z.string(), stock_id: idText.nullable(),
    label: z.string(), stock_unit: z.string(), pack_name: z.string(), packs: z.string(), pack_size: z.string(),
    quantity: z.string(), order_quantity: z.string().nullable(),
});
const receiptSchema = <Line extends z.ZodObject>(line: Line) => receipt.extend({
    lines: z.array(line),
    revisions: z.array(z.object({
        id: idText, action: z.string(), recorded_at: z.string(), reason: z.string(), order_reopened: z.boolean(),
        changes: z.array(z.object({ before: line, after: line })),
    })),
    closure: z.object({
        reason: z.string(), lines: z.array(z.object({
            label: z.string(), quantity: z.string(), unit: z.string().nullable(), article_unit: z.number(),
        })),
    }).nullable(),
});

const receiptWithoutCosts = z.object({ data: receiptSchema(receiptLine) });
const receiptWithCosts = z.object({ data: receiptSchema(receiptLine.extend({
    unit_buying_price_ht: z.string().optional(), purchase_cost: z.string().optional(), cost_currency: z.string().optional(),
})) });

const tools = [
    ...purchaseMaterialTools,
    ...purchaseExpenseTools,
    ...purchaseProductionTools,
    ...purchaseDispatchTools,
    ...purchaseSupplierFileTools,
    definePartnerTool('purchase_capabilities', 'Check available purchasing actions',
        'Check the current shop and operator before handling suppliers, purchase orders or receipts. Returns permitted actions, restrictions and limits.',
        [], {}, { data: purchaseCapabilities }, () => ({ path: '/purchase-capabilities', errorMessages }), read),

    definePartnerTool('purchase_order_list', 'List purchase orders',
        'Find supplier orders by ID, supplier, product, material, status, dates, lateness or reminder eligibility. Copy pagination.next_cursor for the next page.',
        ['purchase_orders.read'], {
            orderID: id.optional(), supplierID: id.optional(), productID: id.optional(), materialID: id.optional(), status: orderStatus.optional(),
            ...period, late: z.boolean().optional(), remindable: z.boolean().optional(), ...partnerPaging,
        }, pageOf(order), ({ orderID, supplierID, productID, materialID, status, from, to, late, remindable, ...page }) => ({
            path: '/purchase-orders', page, errorMessages,
            query: {
                id: orderID, supplier_id: supplierID, product_id: productID, material_id: materialID, status, from, to,
                late: late === undefined ? undefined : Number(late),
                remindable: remindable === undefined ? undefined : Number(remindable),
            },
        }), read),
    definePartnerTool('purchase_order_get', 'Read a purchase order',
        'Get the latest version, available actions, line IDs and quantities ordered, received, abandoned and still expected. Resolve ambiguous product matches before receiving.',
        ['purchase_orders.read'], { orderID: id }, { data: orderDetails }, ({ orderID }) => ({
            path: '/purchase-orders/' + orderID, errorMessages,
        }), read),
    definePartnerTool('purchase_order_create_draft', 'Create a purchase order draft',
        'Prepare a draft for an active supplier. For materials, enter packs and the price per pack with the latest offerVersion or suggestionVersion. Leaves stock and catalog prices unchanged and sends nothing.',
        ['purchase_orders.write'], { supplierID: id, leadDays, lines: draftLines, ...key }, written(orderDetails),
        ({ supplierID, leadDays, lines, idempotencyKey }) => write('/purchase-orders', idempotencyKey, {
            supplier_id: String(supplierID), lead_days: leadDays, lines: draftBody(lines),
        }), add),
    definePartnerTool('purchase_order_replace_draft', 'Replace all lines of a purchase order draft',
        'Confirm the complete replacement with the user, including removals. For materials, verify the current supplier offer and enter the pack count and price per pack.',
        ['purchase_orders.write'], { orderID: id, ...version, lines: draftLines, ...key, ...confirm }, written(orderDetails),
        ({ orderID, expectedVersion, lines, idempotencyKey }) => write('/purchase-orders/' + orderID + '/draft',
            idempotencyKey, { expected_version: expectedVersion, lines: draftBody(lines) }, 'PUT'), change),
    definePartnerTool('purchase_order_pdf', 'Download a purchase order PDF',
        'Get the private PDF as Base64, including purchase costs. Downloading leaves the order status unchanged.',
        ['purchase_orders.read', 'purchase_costs.read'], { orderID: id }, { data: document }, ({ orderID }) => ({
            path: '/purchase-orders/' + orderID + '/pdf', errorMessages,
        }), read),
    definePartnerTool('purchase_order_mark_sent', 'Record an external purchase order dispatch',
        'After confirmation that the supplier order was sent outside Kash, mark it as sent to start tracking delivery. Sends no email or postal mail.',
        ['purchase_orders.write'], { orderID: id, ...version, ...key, ...confirm }, written(orderDetails),
        ({ orderID, expectedVersion, idempotencyKey }) => write('/purchase-orders/' + orderID + '/mark-sent',
            idempotencyKey, { expected_version: expectedVersion }), change),
    definePartnerTool('purchase_order_cancel', 'Cancel an unreceived purchase order',
        'Cancel a purchase order only after user confirmation and before any receipt. Review outstanding quantities separately if a partial delivery was recorded.',
        ['purchase_orders.write'], { orderID: id, ...version, ...key, ...confirm }, written(orderDetails),
        ({ orderID, expectedVersion, idempotencyKey }) => write('/purchase-orders/' + orderID + '/cancel',
            idempotencyKey, { expected_version: expectedVersion }), change),

    definePartnerTool('purchase_order_receipt_preview', 'Preview a delivery against a purchase order',
        'Check article and raw material line IDs, packs and quantities before recording a delivery. Set destination to material for a material line. The preview makes no reservations.',
        ['purchase_orders.read', 'receipts.read'], receiptInput, { data: delivery }, args => ({
            path: '/purchase-orders/' + args.orderID + '/receipt-preview', body: receiptBody(args), errorMessages,
        }), read),
    definePartnerTool('purchase_order_receive', 'Receive a delivery against a purchase order',
        'Record the reviewed delivery once against its order lines. Adds article or material stock and keeps outstanding quantities open. Never also record a direct receipt. Retry only with identical arguments and key.',
        ['purchase_orders.read', 'receipts.write'], { ...receiptInput, ...key }, written(delivery),
        args => write('/purchase-orders/' + args.orderID + '/receipts', args.idempotencyKey, receiptBody(args)), { ...change, oauthInput: {
            confirmed: z.literal(true).describe('Only after the merchant confirms the preview for this order version and these exact lines.'),
        } }),
    definePartnerTool('purchase_order_close_remainder', 'Close the outstanding purchase order quantities',
        'After the user confirms that the remaining quantities will never arrive, close the outstanding balance of a partially received order. Adds no stock.',
        ['purchase_orders.write', 'receipts.write'], { orderID: id, ...version, ...reason, ...key, ...confirm }, written(delivery),
        ({ orderID, expectedVersion, reason, idempotencyKey }) => write('/purchase-orders/' + orderID + '/close-remainder',
            idempotencyKey, { expected_version: expectedVersion, reason }), change),
    definePartnerTool('purchase_order_reopen_remainder', 'Reopen the outstanding purchase order quantities',
        'After user confirmation, restore the abandoned quantities to the expected deliveries. Record an actual delivery separately.',
        ['purchase_orders.write', 'receipts.write'], { orderID: id, ...version, ...key, ...confirm }, written(delivery),
        ({ orderID, expectedVersion, idempotencyKey }) => write('/purchase-orders/' + orderID + '/reopen-remainder',
            idempotencyKey, { expected_version: expectedVersion }), change),
    definePartnerTool('purchase_direct_receive', 'Receive a delivery without a purchase order',
        'Only for deliveries without a Kash order. Confirm destinations and packs. Article unitBuyingPriceHT is per stock unit. Only set updateProductBuyingPrice=true with explicit approval. Material purchaseCost is the line total and omission leaves its valuation unknown. A none line records a label only. Never also call stock_receive. Retry with the same key and data.',
        ['receipts.write'], { supplier: z.string().max(160).optional(), lines: directLines, ...key, ...confirm }, written(receipt),
        ({ supplier, lines, idempotencyKey }) => ({
            ...write('/stock-receipts', idempotencyKey, { supplier, lines: directBody(lines) }), maxBodyBytes: receiptBodyLimit,
        }), { ...change, oauthInput: { lines: directReceiptLines(hostedReceiptPriceFields) } }),
    definePartnerTool('stock_receipt_list', 'List supplier deliveries',
        'Find direct and purchase order receipts, including corrected or cancelled records. Use the exact supplier name for text matching. Copy pagination.next_cursor to continue.',
        ['receipts.read'], {
            ...stockFilters, supplier: z.string().min(1).max(160).optional(), materialID: id.optional(), ...period,
            origin: z.enum(['direct', 'order']).optional(), status: receiptStatus.optional(),
        }, pageOf(receipt), ({ orderID, supplierID, productID, materialID, supplier, from, to, origin, status, ...page }) => ({
            path: '/stock-receipts', page, errorMessages,
            query: { order_id: orderID, supplier_id: supplierID, product_id: productID, material_id: materialID, supplier, from, to, origin, status },
        }), read),
    definePartnerTool('stock_receipt_get', 'Read a supplier delivery',
        'Read receipt lines, corrections and the current version. Purchase costs and article unit prices require purchase_costs.read.',
        ['receipts.read'], { receiptID: id }, receiptWithCosts.shape, ({ receiptID }) => ({
            path: '/stock-receipts/' + receiptID, errorMessages,
            projection: (_shop, scopes) => scopes && !scopes.has('purchase_costs.read') ? receiptWithoutCosts : receiptWithCosts,
        }), read),
    definePartnerTool('stock_receipt_correct', 'Correct a supplier delivery',
        'After confirmation, submit all active receipt lines with corrected totals. Use zero packs to remove a line. Kash applies the differences to stock and the linked order.',
        ['receipts.read', 'receipts.correct'], {
            receiptID: id, ...revision, lines: correctionLines, ...reason, ...key, ...confirm,
        }, written(receipt), ({ receiptID, expectedVersion, lines, reason, idempotencyKey }) => write('/stock-receipts/' + receiptID + '/corrections',
            idempotencyKey, {
                expected_version: expectedVersion, reason,
                lines: lines.map(line => ({
                    line_id: String(line.lineID), packs: String(line.packs), pack_size: line.packSize?.toString(),
                })),
            }), change),
    definePartnerTool('stock_receipt_cancel', 'Reverse a supplier delivery',
        'After confirmation, reverse all quantities of this receipt if still available. Kash retains the receipt history and adjusts the linked order.',
        ['receipts.read', 'receipts.correct'], { receiptID: id, ...revision, ...reason, ...key, ...confirm }, written(receipt),
        ({ receiptID, expectedVersion, reason, idempotencyKey }) => write('/stock-receipts/' + receiptID + '/cancel',
            idempotencyKey, { expected_version: expectedVersion, reason }), change),

    definePartnerTool('supplier_list', 'Find suppliers',
        'Find suppliers by name or contact details. Defaults to active suppliers. Check for possible duplicates before creating a supplier.',
        ['suppliers.read'], { search, archived: z.enum(['0', '1', 'all']).optional(), ...partnerPaging },
        pageOf(supplier), ({ search, archived, ...page }) => ({ path: '/suppliers', query: { search, archived }, page, errorMessages }), read),
    definePartnerTool('supplier_get', 'Read a supplier',
        'Read supplier details, delivery lead time, archive status and current version.',
        ['suppliers.read'], { supplierID: id }, { data: supplier }, ({ supplierID }) => ({
            path: '/suppliers/' + supplierID, errorMessages,
        }), read),
    definePartnerTool('supplier_create', 'Create a supplier',
        'Create an active supplier. Check the existing records first. Only set allowDuplicate after the user confirms a distinct supplier.',
        ['suppliers.write'], {
            ...supplierFields, name: supplierFields.name.unwrap(), allowDuplicate: z.boolean().optional(), ...key,
        }, written(supplier), ({ allowDuplicate, idempotencyKey, ...fields }) => write('/suppliers',
            idempotencyKey, { ...supplierBody(fields), allow_duplicate: allowDuplicate }), add),
    definePartnerTool('supplier_update', 'Edit a supplier',
        'Update only the provided fields after reading the current supplier version. Verify any recipient changes with the user.',
        ['suppliers.write'], { supplierID: id, ...version, ...supplierFields, ...key }, written(supplier),
        ({ supplierID, expectedVersion, idempotencyKey, ...fields }) => {
            if (!Object.keys(fields).length) return { error: 'Supply at least one field to update.' };
            return write('/suppliers/' + supplierID, idempotencyKey, { ...supplierBody(fields), expected_version: expectedVersion }, 'PATCH');
        }, change),
    definePartnerTool('supplier_archive', 'Archive a supplier',
        'After user confirmation, remove a supplier from new orders while retaining existing records.',
        ['suppliers.write'], { supplierID: id, ...version, ...key, ...confirm }, written(supplier),
        ({ supplierID, expectedVersion, idempotencyKey }) => write('/suppliers/' + supplierID + '/archive',
            idempotencyKey, { expected_version: expectedVersion }), change),
    definePartnerTool('supplier_restore', 'Reactivate a supplier',
        'Restore an archived supplier for future orders.',
        ['suppliers.write'], { supplierID: id, ...version, ...key }, written(supplier),
        ({ supplierID, expectedVersion, idempotencyKey }) => write('/suppliers/' + supplierID + '/restore',
            idempotencyKey, { expected_version: expectedVersion }), change),
    definePartnerTool('supplier_product_list', 'List sale articles for a supplier',
        'Find tracked products supplied directly or through their department, including purchase prices when available.',
        ['suppliers.read', 'catalog.read'], { supplierID: id, search, productID: id.optional(), ...partnerPaging },
        pageOf(product), ({ supplierID, search, productID, ...page }) => ({
            path: '/suppliers/' + supplierID + '/products', query: { search, product_id: productID }, page, errorMessages,
        }), read),
    definePartnerTool('product_reorder_suggest', 'Suggest quantities for a supplier order',
        'Estimate reorder quantities using stock, thresholds, delivery lead time and expected arrivals. Check existing drafts before creating another one.',
        ['purchase_orders.read', 'catalog.read'], { supplierID: id, leadDays: leadDays.optional(), productID: id.optional(), ...partnerPaging },
        pageOf(suggestion), ({ supplierID, leadDays, productID, ...page }) => ({
            path: '/product-reorder-suggestions', page, errorMessages,
            query: { supplier_id: supplierID, lead_days: leadDays, product_id: productID },
        }), read),

    definePartnerTool('purchase_stock_lot_list', 'Review supplier lots and unallocated stock',
        'Read stock available in each purchase lot, unallocated quantities and discrepancies. Purchase costs depend on permissions.',
        ['purchase_orders.read', 'catalog.read'], stockFilters, pageOf(lot),
        filters => stockReport('/purchase-stock-lots', filters), read),
    definePartnerTool('purchase_stock_valuation', 'Read purchase stock valuation',
        'Review stock, purchase costs and selling values for the selection. Missing costs are unknown. Totals cover all pages.',
        ['purchase_orders.read', 'purchase_costs.read'], stockFilters, {
            ...pageOf(valuation), totals: z.object({ currency: z.string(), cost: z.string().nullable(), selling_value: z.string() }),
        }, filters => stockReport('/purchase-stock-valuation', filters), read),
];

// Keep tool discovery at the minimum grant. Challenge for conditional rights
// only on calls that actually settle a bill, set a cost or move that stock.
function additionalScopes(name: string, args: unknown) {
    const needed = new Set<typeof purchaseScopes[number] | 'catalog.write' | 'catalog.read'>();
    if (!args || typeof args !== 'object') return [...needed];
    if (name === 'purchase_expense_create' && 'payment' in args && args.payment === 'paid') needed.add('expenses.settle');
    if (name === 'purchase_material_initialize' && 'stockValue' in args) needed.add('purchase_costs.write');
    if ('lines' in args && Array.isArray(args.lines)) {
        for (const line of args.lines) {
            if (!line || typeof line !== 'object') continue;
            if (name === 'purchase_direct_receive') {
                if (line.destination === 'article') {
                    needed.add('catalog.write');
                    for (const scope of receiptPriceScopes(line)) needed.add(scope);
                }
                if (line.destination === 'material') needed.add('materials.write');
                if ('purchaseCost' in line) needed.add('purchase_costs.write');
            }
            if ((name === 'purchase_order_create_draft' || name === 'purchase_order_replace_draft') && 'materialID' in line) {
                needed.add('materials.read');
                if ('suggestionVersion' in line) needed.add('purchase_orders.read');
            }
            if (line.destination === 'material') {
                if (name === 'purchase_order_receipt_preview') needed.add('materials.read');
                if (name === 'purchase_order_receive') needed.add('materials.write');
            }
        }
    }
    return [...needed];
}

export function purchaseToolScopes(name: string, args?: unknown) {
    const tool = tools.find(tool => tool.name === name);
    return tool ? [...tool.scopes, ...additionalScopes(name, args)] : [];
}

export function registerStdioPurchaseTools(server: McpServer): string[] {
    return registerStdioPartnerTools(server, tools, unavailable);
}

export function registerOAuthPurchaseTools(server: McpServer, options: PartnerOAuthOptions): void {
    const fields = merchantFileFields(options.issuer);
    const order = z.object({ kind: z.literal('purchase_order'), id: idText, ...fields });
    const expense = z.object({ kind: z.literal('expense'), id: idText, ...fields });
    const hosted = tools.map(tool => {
        if (tool.name === 'purchase_order_pdf') {
            return definePartnerTool(tool.name, 'Open a supplier order PDF in Kash',
                'Give the merchant a private Kash link valid for up to 10 minutes. Never fetch or forward it. Leaves the order unchanged.',
                ['purchase_orders.read', 'purchase_costs.read'], { orderID: id }, { data: order }, ({ orderID }) => ({
                    path: '/purchase-orders/' + orderID + '/pdf', query: { delivery: 'browser' }, errorMessages,
                    projection: z.object({ data: order.refine(value => value.id === String(orderID)) }),
                }), read);
        }
        if (tool.name === 'purchase_expense_attachment_get') {
            return definePartnerTool(tool.name, 'Open an expense attachment in Kash',
                'Give the merchant a private Kash link valid for up to 10 minutes. Never fetch or forward it.',
                ['expenses.read', 'expense_files.read'], { expenseID: id }, { data: expense }, ({ expenseID }) => ({
                    path: '/purchase-expenses/' + expenseID + '/attachment', query: { delivery: 'browser' }, errorMessages,
                    projection: z.object({ data: expense.refine(value => value.id === String(expenseID)) }),
                }), read);
        }
        return tool;
    });
    registerOAuthPartnerTools(server, hosted, { ...options, operationScopes: additionalScopes }, unavailable);
}
