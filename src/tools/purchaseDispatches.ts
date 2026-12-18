import { z } from 'zod';
import { definePartnerTool, dispatchReviewLink, partnerIdempotencyKey } from '../support/partnerDomainTools.js';

const read = { strict: true };
const send = { strict: true, mutation: true, destructive: true, openWorld: true };
const errorMessages = {
    merchant_approval_required: 'Stop. Each current preview must be approved personally in Kash. Never retry a declined or expired request.',
    invalid_confirmation: 'The approval is expired, used or belongs to another profile. Check prior sends before preparing a new preview.',
    idempotency_conflict: 'This key belongs to a different request. Check the original operation.',
    version_conflict: 'The order version does not match the preview. Check the order again.',
    purchase_conflict: 'Check the order state and outstanding deliveries before preparing a new preview.',
    invalid_purchase: 'Check the saved supplier address, channel, order IDs and preview confirmations.',
};
const idText = z.string().regex(/^[1-9][0-9]{0,18}$/)
    .refine(value => value.length < 19 || value <= '9223372036854775807', 'ID is out of range.');
const id = z.union([idText, z.number().int().safe().positive()]);
const token = z.string().regex(/^[a-f0-9]{64}$/);
const channel = z.enum(['email', 'postal']);
const timestamp = z.number().int();
const approval = {
    confirmed: z.literal(true).describe('Only after the user explicitly approves the exact recipients, documents, messages and charges.'),
    idempotencyKey: partnerIdempotencyKey,
};
const preview = {
    supplier_id: idText, supplier_name: z.string(), order_ids: z.array(idText), version: token,
    subject: z.string(), message: z.string(), fingerprint: token, confirmation: token, expires_at: timestamp,
};
const orderPreview = z.object({
    ...preview, order_id: idText, channel, cost_credits: z.number().int().nonnegative(),
    recipient: z.union([z.string(), z.object({
        nom: z.string(), adresseligne1: z.string(), adresseligne2: z.string(),
        codepostal: z.string(), ville: z.string(), pays: z.string(),
    })]),
    document: z.object({ type: z.string(), filename: z.string(), total: z.string(), currency: z.string(), version: token }),
});
const reminderPreview = z.object({
    ...preview, channel: z.literal('email'), recipient: z.string(), cost_credits: z.literal(0),
    orders: z.array(z.object({
        order_id: idText, version: token, expected_on: z.iso.date(),
        lines: z.array(z.object({ order_line_id: idText, label: z.string(), remaining: z.string(), unit: z.string() })),
    })),
});
const history = z.object({
    order_id: idText, history: z.array(z.object({ sent_at: timestamp, simulated: z.boolean() })),
    last_confirmed_at: timestamp.nullable(), next_eligible_at: timestamp.nullable(),
    next_eligible_on: z.iso.date().nullable(), eligible: z.boolean(),
});
const operation = z.object({
    id: idText, operation: z.enum(['order', 'reminder']), created_at: timestamp,
    recipients: z.array(z.object({
        id: idText, supplier_id: idText, reference: z.string().regex(/^[0-9a-f]{32}$/),
        order_ids: z.array(idText), channel, status: z.enum(['pending', 'confirmed', 'rejected', 'unknown']),
        reason: z.string().nullable(), simulated: z.boolean(), updated_at: timestamp,
    })),
});
const result = { data: operation, replayed: z.boolean() };
const followup = ' Inspect each status. For pending or unknown outcomes check purchase_dispatch_get and reconcile before any new send. Retry only with identical arguments and key.';
const orderPath = (orderID: number | string) => '/purchase-orders/' + orderID;
function unique(values: (string | number)[]) {
    return new Set(values.map(String)).size === values.length;
}

const privateFields = { recipient: true, subject: true, message: true } as const;
const hostedOrder = (issuer?: string) => orderPreview.omit(privateFields)
    .extend({ approval_url: dispatchReviewLink('p-', issuer), test_mode: z.boolean() });
const hostedReminders = (issuer?: string) => z.object({
    groups: z.array(reminderPreview.omit(privateFields)
        .extend({ approval_url: dispatchReviewLink('r-', issuer), test_mode: z.boolean() })),
    excluded: z.array(z.object({ order_id: idText, reason: z.string() })),
});

export const purchaseDispatchTools = [
    definePartnerTool('purchase_order_dispatch_preview', 'Preview a supplier order dispatch',
        'Prepare the supplier document and show the saved destination, channel, credit cost and message. No delivery. The confirmation expires after 15 minutes.',
        ['purchase_orders.read', 'suppliers.read', 'purchase_costs.read'], { orderID: id, channel }, { data: orderPreview },
        ({ orderID, channel }, issuer) => ({
            path: orderPath(orderID) + '/dispatch-preview', body: { channel }, errorMessages,
            projection: issuer ? z.object({ data: hostedOrder(issuer).refine(row =>
                row.order_id === String(orderID) && row.channel === channel) }) : undefined,
        }), { ...read, oauthOutput: { data: hostedOrder() } }),
    definePartnerTool('purchase_order_dispatch', 'Send the approved supplier document',
        'Send the purchase order or receipt to the previewed supplier. Postal dispatch consumes credits. A confirmed draft becomes an order.' + followup,
        ['purchase_orders.send', 'purchase_orders.write', 'purchase_costs.read'],
        { orderID: id, channel, expectedVersion: token.describe('Order version from the dispatch preview.'),
            confirmation: token.describe('Single-use confirmation from purchase_order_dispatch_preview.'), ...approval }, result,
        ({ orderID, channel, expectedVersion, confirmation, idempotencyKey }, issuer) => ({
            path: orderPath(orderID) + '/dispatch',
            body: { channel, expected_version: expectedVersion, confirmation, ...(issuer && { merchant_review: true }) },
            idempotencyKey, captureReplay: true, errorMessages,
        }), send),
    definePartnerTool('purchase_order_reminder_list', 'Check purchase order reminders',
        'Check reminder history, eligibility and next possible date. Timestamps are Unix seconds. Contact details and message bodies are omitted.',
        ['purchase_orders.read'], { orderID: id }, { data: history },
        ({ orderID }) => ({ path: orderPath(orderID) + '/reminders', errorMessages }), read),
    definePartnerTool('purchase_reminder_preview', 'Preview supplier reminders',
        'Group up to 100 overdue orders by supplier. Review each email address, outstanding quantities, exact message and exclusions. No delivery.',
        ['purchase_orders.read', 'suppliers.read'], { orderIDs: z.array(id).min(1).max(100).refine(unique, 'Duplicate order ID.') },
        { data: z.object({ groups: z.array(reminderPreview), excluded: z.array(z.object({ order_id: idText, reason: z.string() })) }) },
        ({ orderIDs }, issuer) => ({
            path: '/purchase-reminders/preview', body: { order_ids: orderIDs.map(String) }, errorMessages,
            projection: issuer ? z.object({ data: hostedReminders(issuer) }) : undefined,
        }), { ...read, oauthOutput: { data: hostedReminders() } }),
    definePartnerTool('purchase_reminder_send', 'Send approved supplier reminders',
        'Send one email per approved supplier group. The server rechecks eligibility. Only include confirmations explicitly approved by the user.' + followup,
        ['purchase_orders.read', 'purchase_orders.send'],
        { confirmations: z.array(token).min(1).max(100).refine(unique, 'Duplicate confirmation.')
            .describe('One single-use confirmation per approved group from purchase_reminder_preview.'), ...approval }, result,
        ({ confirmations, idempotencyKey }, issuer) => ({
            path: '/purchase-reminders/send', body: { confirmations, ...(issuer && { merchant_review: true }) },
            idempotencyKey, captureReplay: true, errorMessages }), send),
    definePartnerTool('purchase_dispatch_get', 'Check a supplier dispatch',
        'Read each recipient status and reference. Unknown or pending results must be reconciled, never automatically resent.',
        ['purchase_orders.read'], { dispatchID: id }, { data: operation },
        ({ dispatchID }) => ({ path: '/purchase-dispatches/' + dispatchID, errorMessages }), read),
];
