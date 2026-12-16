import { z } from 'zod';
import { paymentsReadScope } from './merchantReads.js';

export const orderScopes = ['sales.write', 'sales.read', 'catalog.read'] as const;
export const paymentScopes = ['sales.read', paymentsReadScope] as const;
export const change = { strict: true, mutation: true };
export const version = z.string().regex(/^[a-f0-9]{64}$/);
export const id = z.number().int().positive().safe();
export const reference = id.max(2147483647);
export const external_id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/)
    .describe('Stable unique reference for this customer, order or payment in the source system.');
export const confirmed = {
    confirm: z.literal(true).describe('Only after the user confirms this exact change in the selected shop.'),
    idempotency_key: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{7,127}$/)
        .describe('Save a new key for each operation. Retry with the identical key and arguments after a timeout.'),
};
export const replayed = z.boolean();
export const amount = z.string().regex(/^(?:0|[1-9]\d{0,8})(?:\.\d{1,5})?$/).refine(v => Number(v) > 0)
    .describe('Positive decimal string at shop precision. Use the amount actually received.');
export const decimal = z.string().regex(/^-?\d+(?:\.\d+)?$/);
export const numericId = z.string().regex(/^[1-9]\d*$/);
export const expectedTotal = z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,4})?$/);
export const normalize = (value: string) => value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value;

export const errorMessages = {
    version_conflict: 'Read the latest record or repeat the preview and review the result before confirming.',
    idempotency_conflict: 'The key is tied to a different request. Reconcile the original operation before proceeding.',
    external_id_conflict: 'This external reference is already used. Check the original operation.',
    insufficient_scope: 'Check the required permissions and the connected shop’s active administrator or manager.',
    duplicate_customer: 'Check the matching customers with customer_list and customer_get before creating another.',
    billing_address_conflict: 'Review the customer’s electronic billing address before changing the registration number.',
    required_customer_field: 'Check the mandatory customer fields in this shop.',
    invalid_customer_field: 'Check the customer fields and options enabled in the shop.',
    invalid_parameter: 'Check identifiers, fields, amounts and decimal precision in the connected shop.',
    price_changed: (error: unknown) => {
        const quote = z.object({ total: decimal, currency: z.string().regex(/^[A-Z]{3}$/) }).safeParse(error);
        const total = quote.success ? 'Current gross total ' + quote.data.total + ' ' + quote.data.currency + '. ' : '';
        return total + 'Recalculate the entire cart and ask the user to confirm the new total.';
    },
    insufficient_stock: 'Check the current quantities with inventory_balances and recalculate the cart.',
    stock_policy_conflict: 'Check the stock reservation settings and use the register for this order.',
    order_not_editable: 'Review the current order, payments and preparation status in Kash.',
    order_busy: 'The register is busy. Retry later using the same key and arguments.',
    order_storage_mismatch: 'The register could not preserve this cart. Review the order and its lines in Kash.',
    customer_unavailable: 'Check the customer in this shop before continuing.',
    cash_register_unavailable: 'Choose an open register of the connected shop.',
    method_unavailable: 'Choose an active payment method that supports this operation in the shop.',
    dedicated_flow: 'Use the cash register workflow for this order.',
    invalid_amount: 'Check the shop precision, the amount already received and the remaining balance.',
    balance_changed: 'Reconcile the order total and existing payments before confirming the revised amount.',
    quote_required: 'An advance requires an active, unvalidated order. Check its status with order_get.',
    payment_busy: 'The shop is busy. Keep the same key and arguments for any retry.',
    payment_unavailable: 'Review the shop configuration and sale maintenance status in Kash.',
    sale_quota_reached: 'Check the connected shop’s sales quota.',
    invalid_transition: 'Check the available actions and current order status with order_get.',
    draft_has_payment: 'Check the existing advance or payment and use the payment workflow for this draft.',
    draft_has_appointment: 'Check the linked appointment in Kash before changing this draft.',
    invalid_line: 'Choose an editable line ID from order_get with include ["lines"].',
    last_line: 'Removing the last line would discard this draft. Obtain separate approval for order_draft_discard.',
    confirmation_required: 'Ask the user to confirm this operation and its stock or invoicing effects.',
    return_requires_review: 'The previous returns are uncertain. Reconcile linked credits in Kash before proceeding.',
    return_unavailable: 'Check the original payment and the sale’s eligibility for a return in Kash.',
    return_exceeded: 'Check the remaining quantities and amounts with order_return_list.',
    invalid_return_lines: 'Check the original line IDs, remaining quantities and stock destinations.',
    return_busy: 'The shop is busy. Keep the same key and arguments for any retry.',
    transactional_storage_required: 'The shop requires transactional storage for this operation.',
};

export function write(path: string, { idempotency_key, ...body }: { idempotency_key: string; [name: string]: unknown }, method: 'POST' | 'PATCH' | 'DELETE' | 'PUT' = 'POST') {
    return { path, method, body, idempotencyKey: idempotency_key, errorMessages };
}
