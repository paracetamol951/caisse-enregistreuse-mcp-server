import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
    definePartnerTool, partnerIdempotencyKey, registerOAuthPartnerTools,
    registerStdioPartnerTools, type PartnerOAuthOptions,
} from '../support/partnerDomainTools.js';

const id = z.string().regex(/^[1-9][0-9]{0,18}$/).refine(value =>
    value.length < 19 || value <= '9223372036854775807', 'ID is out of range.');
const productID = z.union([id, z.number().int().safe().positive()]);
const barcode = z.string().min(1).refine(value => value.trim() !== '' && Array.from(value).length <= 255,
    'Provide an exact barcode of up to 255 characters.');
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
const lines = z.array(z.object({ productID, quantity }).strict()).min(1).max(500)
    .refine(items => new Set(items.map(item => String(item.productID))).size === items.length,
        'Combine quantities for the same product into one line.');
const receipt = z.object({
    receiptID: id,
    items: z.array(z.object({
        productID: id, previousStock: z.string(), added: z.string(), newStock: z.string(),
    })).min(1).max(500),
});

const tools = [
    definePartnerTool('plu_get', 'Find a Kash product by ID or barcode',
        'Read one product by exactly one of id or barcode. Stock is null when tracking is disabled for this shop and -1 for an untracked product. The buying price depends on shop settings and licence.',
        ['catalog.read'], {
            id: productID.optional().describe('Product ID in this shop. Omit when using barcode.'),
            barcode: barcode.optional().describe('Exact barcode as text, including any leading zeroes. Omit when using id.'),
        }, { data: product }, ({ id, barcode }) => {
            if ((id === undefined) === (barcode === undefined)) return { error: 'Provide exactly one of id or barcode.' };
            return {
                path: '/product-lookup', query: { id, barcode },
                errorMessages: {
                    product_not_found: 'No active product matches in this shop.',
                    ambiguous_barcode: 'Several products share this barcode. Identify the correct product and look it up by ID before receiving stock.',
                },
            };
        }, { strict: true }),
    definePartnerTool('stock_receive', 'Receive a supplier delivery into Kash stock',
        'Record a direct receipt in Purchases and add quantities to stock. An untracked product (-1) starts at zero and becomes tracked. Purchase orders and buying prices stay unchanged. Use one key per delivery and keep the same key and arguments on retries.',
        ['catalog.read', 'catalog.write'], {
            supplier: z.string().refine(value => Array.from(value).length <= 160,
                'Supplier name must be at most 160 characters.').optional().describe('Supplier name for the receipt journal.'),
            items: lines.describe('One to 500 unique products identified by ID. Use plu_get to resolve each barcode first.'),
            idempotencyKey: partnerIdempotencyKey,
        }, { data: receipt, replayed: z.boolean() }, ({ idempotencyKey, ...body }) => ({
            path: '/stock-receipts', body, idempotencyKey,
            errorMessages: {
                product_not_found: 'One or more products are unavailable in this shop. Verify their IDs.',
                stock_disabled: 'Article stock tracking is disabled for this shop.',
                direct_receipt_disabled: 'Direct receipts without a purchase order are disabled in Purchases.',
                invalid_receipt: 'Kash rejected the delivery. Check product IDs, quantities and stock units.',
                idempotency_conflict: 'This key was used with different delivery details. Check the original receipt before continuing.',
            },
        }), { strict: true, mutation: true, destructive: false }),
];

const unavailable = 'Kash could not confirm the result. Retry a stock receipt only with the same idempotencyKey and arguments.';

export function stockToolScopes(name: string) {
    return [...(tools.find(tool => tool.name === name)?.scopes ?? [])];
}

export function registerStdioStockTools(server: McpServer): string[] {
    return registerStdioPartnerTools(server, tools, unavailable);
}

export function registerOAuthStockTools(server: McpServer, options: PartnerOAuthOptions): void {
    registerOAuthPartnerTools(server, tools, options, unavailable);
}
