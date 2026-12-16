import { z } from 'zod';
import { definePartnerTool } from '../support/partnerDomainTools.js';
import { cartQuoteInputSchema } from './cartQuote.js';
import { order, payment } from './merchantReads.js';
import {
    amount, change, confirmed, decimal, errorMessages, expectedTotal, external_id, id, normalize, numericId,
    orderScopes, paymentScopes, reference, replayed, version, write,
} from './merchantWriteContract.js';

const read = { strict: true };
const currency = z.string().regex(/^[A-Z]{3}$/);
const currentOrder = {
    ...confirmed, order_id: id,
    expected_version: version.describe('Copy data.snapshot_version from order_get with include ["lines"] only.'),
};
const currentDraft = {
    ...currentOrder,
    expected_total: expectedTotal.describe('Current gross total of this order as a decimal string.'),
    confirm_stock: z.literal(true).describe('Only after the user approves the stock effects of this operation.'),
};
const transition = z.enum(['validate', 'send_to_preparation', 'recall', 'complete_preparation']);
const orderReceipt = z.object({
    id: numericId, action: transition.or(z.enum(['remove_line', 'discard'])),
    state: order.shape.state.or(z.literal('discarded')), preparation_status: order.shape.preparation_status.nullable(),
    snapshot_version: version.nullable(), total: decimal, line_id: numericId.nullable(), invoice_number: numericId.nullable(),
});
const orderResult = { data: orderReceipt, replayed };

function matchOrder(orderId: number, action: z.infer<typeof orderReceipt>['action'], total: string, lineId?: number) {
    return z.object({
        data: orderReceipt.refine(row => row.id === String(orderId) && row.action === action
            && normalize(row.total) === normalize(total)
            && row.line_id === (lineId === undefined ? null : String(lineId))
            && (action === 'discard') === (row.state === 'discarded')
            && (action === 'discard') === (row.snapshot_version === null)
            && (action === 'discard') === (row.preparation_status === null)
            && (action !== 'validate' || (row.state === 'validated' && row.invoice_number !== null))),
        replayed,
    });
}

const paymentDetail = payment.extend({
    status: z.enum(['recorded', 'reversed', 'reversal']), source: z.enum(['active', 'archive']),
    allocation: z.object({
        order_id: id, amount: decimal, currency, customer_credit_delta: decimal.nullable(),
        destination: z.enum(['legacy', 'none', 'cash', 'customer_credit', 'retained', 'unknown']),
    }),
});
const advance = z.object({
    order_id: numericId, payment_id: numericId, payment_method_id: numericId, cash_register_id: numericId,
    amount: decimal, paid_amount: decimal, balance: decimal, total_amount: decimal, currency, validated: z.literal(false), external_id,
});
const returnOrder = {
    order_id: id.describe('Original sale order ID.'), cash_register_id: reference,
    payment_method_id: reference.describe('Eligible local refund method. Kash does not initiate a bank refund.'),
    lines: z.array(z.strictObject({
        line_id: id, quantity: cartQuoteInputSchema.shape.lines.element.shape.quantity,
        restock: z.boolean().describe('Whether the returned quantity should go back into sellable stock.'),
    })).min(1).max(100).refine(rows => new Set(rows.map(row => row.line_id)).size === rows.length,
        'List each original line only once.'),
};
const returnSummary = z.object({
    order_id: numericId, currency, total: decimal, returned_amount: decimal, remaining_amount: decimal.nullable(),
    uncertain: z.boolean(), eligible: z.boolean(), reason: z.enum(['return_requires_review', 'return_unavailable']).nullable(),
    lines: z.array(z.object({
        line_id: numericId, product_id: numericId.nullable(), quantity: decimal, amount: decimal,
        returned_quantity: decimal.nullable(), remaining_quantity: decimal.nullable(), remaining_amount: decimal.nullable(),
    })),
    credits: z.array(z.object({ order_id: numericId, invoice_number: numericId.nullable(), amount: decimal, tracked: z.boolean() })),
});
const returnPlan = z.object({
    order_id: numericId, currency, cash_register_id: numericId, payment_method_id: numericId, version,
    amount: decimal, vat: decimal, discount: decimal, external_refund_initiated: z.literal(false),
    lines: z.array(z.object({
        line_id: numericId, quantity: decimal, amount: decimal, vat: decimal, discount: decimal,
        restock: z.boolean(), product_stock_delta: decimal, department_stock_delta: decimal,
    })).min(1).max(100),
});
const credit = returnPlan.extend({ id: numericId, invoice_number: numericId, payment_id: numericId, external_id });
const returnScopes = [...paymentScopes, 'catalog.read'] as const;

function matchesReturn(input: z.infer<z.ZodObject<typeof returnOrder>>) {
    return (row: z.infer<typeof returnPlan>) => row.order_id === String(input.order_id)
        && row.cash_register_id === String(input.cash_register_id) && row.payment_method_id === String(input.payment_method_id)
        && row.lines.length === input.lines.length && row.lines.every((line, i) =>
            line.line_id === String(input.lines[i].line_id) && line.restock === input.lines[i].restock
            && normalize(line.quantity) === String(input.lines[i].quantity));
}

export const salesLifecycleTools = [
    definePartnerTool('order_transition', 'Validate a quote or change preparation status',
        'Check order_get and confirm the current total and stock effects. Only validate issues an invoice and requires cash_register_id and confirm_invoice. No payment is collected.',
        orderScopes, {
            ...currentDraft, action: transition, cash_register_id: reference.optional(), confirm_invoice: z.literal(true).optional(),
        }, orderResult, ({ order_id, action, ...args }) => {
            if (action === 'validate') {
                if (!args.cash_register_id || !args.confirm_invoice) return { error: 'Confirm invoice issuance and select an open register.' };
            } else if (args.cash_register_id !== undefined || args.confirm_invoice !== undefined) {
                return { error: 'Only validate accepts cash_register_id and confirm_invoice.' };
            }
            return {
                ...write('/orders/' + order_id + '/transitions/' + action, args),
                projection: matchOrder(order_id, action, args.expected_total),
            };
        }, change),
    definePartnerTool('order_line_remove', 'Remove a line from an unpaid draft',
        'Choose an editable line from order_get. Recalculate the remaining cart and confirm its total and stock effects. At least one line must remain.',
        orderScopes, { ...currentDraft, line_id: id, expected_total: expectedTotal.describe('Gross total after removing the line.') },
        orderResult, ({ order_id, line_id, ...args }) => ({
            ...write('/orders/' + order_id + '/lines/' + line_id, args, 'DELETE'),
            projection: matchOrder(order_id, 'remove_line', args.expected_total, line_id),
        }), change),
    definePartnerTool('order_draft_discard', 'Discard an unpaid draft',
        'Check the entire draft, payments and appointments. Confirm abandoning this draft and releasing reserved stock. An invoice cannot be discarded.',
        orderScopes, currentDraft, orderResult, ({ order_id, ...args }) => ({
            ...write('/orders/' + order_id, args, 'DELETE'),
            projection: matchOrder(order_id, 'discard', args.expected_total),
        }), change),
    definePartnerTool('payment_get', 'Inspect a recorded payment',
        'Check the linked sale, payment allocation, masked reference and any linked reversal. Start with a payment ID from payment_list.',
        paymentScopes, { payment_id: id }, { data: paymentDetail }, ({ payment_id }) => ({
            path: '/payments/' + payment_id, errorMessages,
            projection: z.object({ data: paymentDetail.refine(row => row.id === payment_id
                && row.order_id === row.allocation.order_id && row.currency === row.allocation.currency
                && normalize(row.amount) === normalize(row.allocation.amount)
                && row.status === (row.original_payment_id ? 'reversal' : row.reversed_by_payment_id ? 'reversed' : 'recorded')) }),
        }), read),
    definePartnerTool('order_advance_record', 'Record an advance already received',
        'Keep the order unvalidated. Confirm an amount below the remaining balance, an open register and an advance method of type 80 through 83. No external charge.',
        ['sales.write', ...paymentScopes], { ...currentOrder, cash_register_id: reference, payment_method_id: reference, amount, external_id },
        { data: advance, replayed }, ({ order_id, ...args }) => ({
            ...write('/orders/' + order_id + '/advances', args),
            projection: z.object({ data: advance.refine(row => row.order_id === String(order_id)
                && row.payment_method_id === String(args.payment_method_id) && row.cash_register_id === String(args.cash_register_id)
                && row.external_id === args.external_id && normalize(row.amount) === normalize(args.amount) && Number(row.balance) > 0),
                replayed }),
        }), change),
    definePartnerTool('order_return_list', 'Check returns and refundable quantities',
        'Read linked credit notes and remaining amounts on the original sale. Reconcile uncertain links in Kash before proceeding.',
        paymentScopes, { order_id: id }, { data: returnSummary }, ({ order_id }) => ({
            path: '/orders/' + order_id + '/returns', errorMessages,
            projection: z.object({ data: returnSummary.refine(row => row.order_id === String(order_id)
                && row.eligible === (row.reason === null) && row.uncertain === (row.reason === 'return_requires_review')) }),
        }), read),
    definePartnerTool('order_return_preview', 'Preview a full or partial return',
        'Select original line IDs, quantities and restocking choices. Review the credit, VAT, discounts and inventory effects. No changes are made.',
        returnScopes, returnOrder, { data: returnPlan }, ({ order_id, ...body }) => ({
            path: '/orders/' + order_id + '/returns/preview', body, errorMessages,
            projection: z.object({ data: returnPlan.refine(matchesReturn({ order_id, ...body })) }),
        }), read),
    definePartnerTool('order_return_create', 'Issue a credit note for a confirmed return',
        'Use order_return_preview first. Confirm the exact credit, local refund record and restocking effects. No bank or terminal refund is initiated.',
        ['sales.write', ...returnScopes, 'catalog.write'],
        { ...confirmed, ...returnOrder, expected_version: version.describe('Copy data.version from the exact order_return_preview.'), external_id },
        { data: credit, replayed }, ({ order_id, ...args }) => ({
            ...write('/orders/' + order_id + '/returns', args),
            projection: z.object({ data: credit.refine(matchesReturn({ order_id, ...args }))
                .refine(row => row.external_id === args.external_id && row.version === args.expected_version && row.id !== row.order_id),
                replayed }),
        }), change),
];
