import { z } from 'zod';
import { definePartnerTool, dispatchReviewLink } from '../support/partnerDomainTools.js';

const scopes = ['sales.read', 'invoices.read', 'customers.read'] as const;
const id = z.number().int().positive().safe();
const token = z.string().regex(/^[a-f0-9]{64}$/);
const channel = z.literal('email');
const document_id = z.enum(['pdf', 'quote', 'order_form', 'delivery_note', 'priceless_receipt', 'expense_note']);
const preview = z.object({
    order_id: id, channel, document_id, document_type: z.string(), customer_id: id, recipient: z.string(),
    subject: z.string(), message: z.string(), quota: z.enum(['exempt', 'available', 'email_quota', 'unavailable']),
    cost_credits: z.literal(0), test_mode: z.boolean(), version: token, preview_token: token, expires_at: z.iso.datetime(),
});
const outcome = {
    status: z.enum(['unknown', 'accepted', 'delivered', 'failed', 'rejected', 'simulated']),
    reason: z.string().nullable(),
};
const receipt = z.object({
    id, order_id: id, document_id, channel, reference: z.string(), attempted_at: z.iso.datetime(), ...outcome,
    recipients: z.array(z.object({ customer_id: id, ...outcome })).length(1),
}).refine(row => row.recipients[0]?.status === row.status && row.recipients[0]?.reason === row.reason);
const hostedPreview = (issuer?: string) => preview.omit({ recipient: true, subject: true, message: true })
    .extend({ approval_url: dispatchReviewLink('d-', issuer) });
const errorMessages = {
    merchant_approval_required: 'Stop. Each current preview must be approved personally in Kash. Never retry a declined or expired request.',
    recipient_unavailable: 'Check the linked customer, email address and consent in Kash.',
    email_quota: 'Check the shop’s email allowance before requesting another preview.',
    invalid_preview: 'Review a new preview in the same shop and ask for approval again.',
    version_conflict: 'The document or recipient changed. Preview it again before asking for approval.',
    dispatch_unconfirmed: 'An earlier submission is unresolved. Check the mailbox and dispatch status. Do not send again.',
    idempotency_conflict: 'Check the earlier dispatch. Do not change the key or submit another message.',
};

export const documentDispatchTools = [
    definePartnerTool('order_dispatch_preview', 'Preview an email to the order customer',
        'Select an available PDF from order_document_list. Show the recipient, document, subject, text, quota and test mode before requesting explicit approval. The token expires in ten minutes.',
        scopes, { order_id: id, channel, document_id }, { data: preview }, ({ order_id, ...body }, issuer) => ({
            path: '/orders/' + order_id + '/dispatch-preview', body, errorMessages,
            projection: z.object({ data: issuer ? hostedPreview(issuer) : preview })
                .refine(({ data }) => data.order_id === order_id && data.document_id === body.document_id),
        }), { strict: true, oauthOutput: { data: hostedPreview() } }),
    definePartnerTool('order_dispatch', 'Email a confirmed order document',
        'Only after the user approves the exact preview. Accepted means submitted for delivery. Never automatically resend an unknown outcome or use a new key after a timeout.',
        [...scopes, 'invoices.send'], {
            order_id: id, preview_token: token, expected_version: token.describe('Copy data.version from the same preview.'),
            confirm: z.literal(true), idempotency_key: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{7,127}$/),
        }, { data: receipt, replayed: z.boolean() }, ({ order_id, idempotency_key, ...body }, issuer) => ({
            // Older PHP rejects this unknown field instead of sending without a browser decision.
            path: '/orders/' + order_id + '/dispatch', body: issuer ? { ...body, merchant_review: true } : body,
            idempotencyKey: idempotency_key, errorMessages,
            projection: z.object({ data: receipt.refine(row => row.order_id === order_id), replayed: z.boolean() }),
        }), { strict: true, mutation: true, destructive: true, openWorld: true }),
    definePartnerTool('document_dispatch_get', 'Check a document email submission',
        'Check the original dispatch ID. Accepted does not establish delivery. Check the mailbox before acting on unknown outcomes.',
        scopes, { dispatch_id: id }, { data: receipt }, ({ dispatch_id }) => ({
            path: '/document-dispatches/' + dispatch_id, errorMessages,
            projection: z.object({ data: receipt.refine(row => row.id === dispatch_id) }),
        }), { strict: true }),
];
