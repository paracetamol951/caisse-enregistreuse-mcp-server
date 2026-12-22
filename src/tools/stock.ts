import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { stockState, withStockState } from '../support/essentialReads.js';
import {
    definePartnerTool, partnerIdempotencyKey, registerOAuthPartnerTools,
    registerStdioPartnerTools, type PartnerOAuthOptions,
} from '../support/partnerDomainTools.js';
import {
    additionalInventoryScopes, inventoryID as productID, inventoryIdText as id, inventoryTools, productReference,
} from './inventory.js';
import { hostedReceiptPriceFields, priceProvidedForUpdate, priceRequired, receiptBodyLimit, receiptPriceFields, receiptPriceScopes } from './productCosts.js';

const candidates = z.object({ product_ids: z.array(id).min(1).max(200), truncated: z.boolean() });
const ambiguous = (field: string) => (error: unknown, status: number) => {
    const message = 'Several products share this ' + field + '. Identify the correct product and look it up by ID before receiving stock.';
    const result = candidates.safeParse(error);
    return status === 409 && result.success ? message + ' ' + JSON.stringify(result.data) : message;
};
const product = z.object({
    id, title: z.string(), price: z.string(), barcode: z.string(), stock: z.string().nullable(),
    buyingPrice: z.string().optional(), unitID: z.string(), internalID: z.string(),
    stockAlert: z.string().optional(), supplierID: z.string().optional(),
});

const decimal = /^[0-9]{1,9}(?:\.[0-9]{1,5})?$/;
const quantity = z.union([z.string().regex(decimal), z.number().positive().max(999999999)])
    .refine(value => Number(value) > 0 && Number(value) <= 999999999 && decimal.test(String(value)),
        'Use a positive quantity up to 999999999 with at most five decimal places.')
    .describe('Quantity to add in the product stock unit, up to five decimal places. Use whole numbers for pieces (unitID 53).');
const receiptLines = (prices: typeof receiptPriceFields | typeof hostedReceiptPriceFields) => z.array(z.strictObject({ productID, quantity, ...prices })
    .refine(priceProvidedForUpdate, priceRequired)).min(1).max(500)
    .refine(items => new Set(items.map(item => String(item.productID))).size === items.length,
        'Combine quantities for the same product into one line.');
const lines = receiptLines(receiptPriceFields);
const receipt = z.object({
    receiptID: id,
    items: z.array(z.object({
        productID: id, previousStock: z.string(), added: z.string(), newStock: z.string(),
    })).min(1).max(500),
});

const reads = [
    definePartnerTool('plu_get', 'Find a Kash product by ID, barcode or internal reference',
        'Read one product using a single identifier. Stock is null when tracking is disabled for this shop and -1 for an untracked product. The buying price depends on permissions, shop settings and licence.',
        ['catalog.read'], {
            id: productID.optional().describe('Product ID in this shop.'),
            barcode: productReference.optional().describe('Exact barcode as text, including any leading zeroes.'),
            internalReference: productReference.optional().describe('Exact internal reference as text, including any leading zeroes.'),
        }, { data: product }, ({ id, barcode, internalReference }) => {
            if ([id, barcode, internalReference].filter(value => value !== undefined).length !== 1) {
                return { error: 'Provide exactly one of id, barcode or internalReference.' };
            }
            return {
                path: '/product-lookup', query: { id, barcode, internal_reference: internalReference },
                errorMessages: {
                    product_not_found: 'No active product matches in this shop.',
                    ambiguous_barcode: ambiguous('barcode'),
                    ambiguous_internal_reference: ambiguous('internal reference'),
                },
            };
        }, { strict: true, merchantViewOutput: { data: product.extend({ stock_state: stockState.optional() }) }, essential: {
            description: 'Read one product by ID, barcode or internal reference. Stock is null when tracking is disabled and -1 for an untracked product.',
            output: { data: product.omit({ buyingPrice: true }) },
            view: {
                output: { data: product.omit({ buyingPrice: true }).extend({ stock_state: stockState.optional() }) },
                render({ data }) { return { data: withStockState(data as Record<string, unknown>, 'stock') }; },
            },
        } }),
    ...inventoryTools,
];

const receipts = [
    definePartnerTool('stock_receive', 'Receive a supplier delivery into Kash stock',
        'Use once for a delivery without a purchase order. Adds stock, starting at zero for an untracked product (-1). Optional unitBuyingPriceHT records a pre-tax price per stock unit. Only updateProductBuyingPrice=true also replaces the product price after explicit approval. Retry with the same key and arguments.',
        ['catalog.read', 'catalog.write'], {
            supplier: z.string().refine(value => Array.from(value).length <= 160,
                'Supplier name must be at most 160 characters.').optional().describe('Supplier name for the receipt journal.'),
            items: lines.describe('One to 500 unique products identified by ID. Use plu_get to resolve each barcode first.'),
            idempotencyKey: partnerIdempotencyKey,
        }, { data: receipt, replayed: z.boolean() }, ({ idempotencyKey, items, supplier }) => ({
            path: '/stock-receipts', body: { supplier, items }, idempotencyKey, maxBodyBytes: receiptBodyLimit,
            errorMessages: {
                product_not_found: 'One or more products are unavailable in this shop. Verify their IDs.',
                stock_disabled: 'Article stock tracking is disabled for this shop.',
                direct_receipt_disabled: 'Direct receipts without a purchase order are disabled in Purchases.',
                invalid_receipt: 'Check product IDs, quantities, stock units and any pre-tax unit prices.',
                costs_unavailable: 'Check purchase price tracking, shop currency and licence before submitting a priced receipt.',
                idempotency_conflict: 'This key was used with different delivery details. Check the original receipt before continuing.',
            },
        }), { strict: true, mutation: true, destructive: true, oauthInput: {
            items: receiptLines(hostedReceiptPriceFields).describe('One to 500 unique products identified by ID.'),
            confirmed: z.literal(true).describe('Only after the merchant confirms the shop, products, units, quantities and any costs.'),
        } }),
];

const unavailable = 'Kash could not confirm the result. Retry a stock receipt only with the same idempotencyKey and arguments.';

function additionalStockScopes(name: string, args: unknown) {
    if (name !== 'stock_receive') return additionalInventoryScopes(name, args);
    if (!args || typeof args !== 'object' || !('items' in args) || !Array.isArray(args.items)) return [];
    return [...new Set(args.items.flatMap(receiptPriceScopes))];
}

export function stockToolScopes(name: string, args?: unknown) {
    const tool = reads.find(tool => tool.name === name) ?? receipts.find(tool => tool.name === name);
    return tool ? [...new Set([...tool.scopes, ...additionalStockScopes(name, args)])] : [];
}

export function registerStdioStockTools(server: McpServer): string[] {
    return [...registerStdioPartnerTools(server, reads), ...registerStdioPartnerTools(server, receipts, unavailable)];
}

export function registerOAuthStockTools(server: McpServer, options: PartnerOAuthOptions): void {
    const scoped = { ...options, operationScopes: additionalStockScopes };
    registerOAuthPartnerTools(server, reads, scoped);
    registerOAuthPartnerTools(server, receipts, scoped, unavailable);
}
