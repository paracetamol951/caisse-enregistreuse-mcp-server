import { z } from 'zod';

export const receiptBodyLimit = 65536;

// Same lossless price format for a product card and a direct receipt in stock units.
export const productBuyingPrice = z.string().regex(/^(?:0|[1-9]\d{0,8})(?:\.\d{1,4})?$/);

export const receiptPriceFields = {
    unitBuyingPriceHT: productBuyingPrice.optional().describe(
        'Price before tax per stock unit, in shop currency. Use a decimal string with up to 9 integer and 4 fractional digits. Zero is an explicit price. Requires purchase_costs.write.'),
    updateProductBuyingPrice: z.boolean().optional().describe(
        'Default false. Only set true after explicit approval to replace the product buying price with unitBuyingPriceHT. Also requires purchase_costs.read and catalog.read.'),
};

// Hosted receipts must not double as an unversioned edit of the product card.
export const hostedReceiptPriceFields = {
    unitBuyingPriceHT: receiptPriceFields.unitBuyingPriceHT,
    updateProductBuyingPrice: z.literal(false).optional().describe('Leave the product price unchanged. Edit the product separately.'),
};

export function priceProvidedForUpdate(line: { unitBuyingPriceHT?: string; updateProductBuyingPrice?: boolean }) {
    return !line.updateProductBuyingPrice || line.unitBuyingPriceHT !== undefined;
}

export const priceRequired = {
    message: 'Provide unitBuyingPriceHT when updating the product buying price.',
    path: ['unitBuyingPriceHT'],
};

// Used both before parsing the request (Claude) and on the validated arguments (other OAuth clients).
export function receiptPriceScopes(line: unknown) {
    if (!line || typeof line !== 'object' || !('unitBuyingPriceHT' in line)) return [];
    // A hosted receipt cannot edit the product. Never request additional
    // product or cost read scopes for that unsupported option on a stale client.
    return ['purchase_costs.write'] as const;
}
