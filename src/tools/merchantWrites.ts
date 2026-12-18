import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
    definePartnerTool, registerOAuthPartnerTools, registerStdioPartnerTools, type PartnerOAuthOptions,
} from '../support/partnerDomainTools.js';
import { cartQuoteInputSchema } from './cartQuote.js';
import { customer, hostedCustomer, order } from './merchantReads.js';
import {
    amount, change, confirmed, decimal, errorMessages, expectedTotal, external_id, id, normalize, numericId,
    orderScopes, paymentScopes, reference, replayed, version, write,
} from './merchantWriteContract.js';
import { salesLifecycleTools } from './salesLifecycle.js';
import { operationsTools } from './operations.js';
import { webshopTools } from './webshop.js';
import { shipmentTools } from './shipments.js';
import { productWriteAdditionalScopes, productWriteTools } from './productWrites.js';
import { documentDispatchTools } from './documentDispatches.js';

const customerScopes = ['customers.write', 'customers.read'] as const;
const create = { strict: true, mutation: true, destructive: false };
const unavailable = 'Kash could not confirm the result. For writes, check the record and retry only with the same key and arguments.';

const text = (max: number) => z.string().min(1).max(max).regex(/^[^\x00-\x1f\x7f<>]+$/)
    .refine(value => value.trim() !== '', 'Use a nonempty value or null to clear a field.');
const phone = text(40).refine(v => /^\+?[0-9]+$/.test(v.replace(/[\s().\/-]/g, '')), 'Check the phone number.');
const customerFields = z.strictObject({
    nom: text(100), prenom: text(100), email: text(150).regex(/^[^\s@]+@[^\s@]+$/),
    telephone: phone, telephone2: phone, rcs: text(40), numtva: text(40), codeBarre: text(64),
    adresseligne1: text(150), adresseligne2: text(150), commentaireadresse: text(200),
    codepostal: text(30), ville: text(100), pays: text(80),
});
const hostedFields = customerFields.omit({ commentaireadresse: true });
const hasIdentifier = (fields: Partial<z.infer<typeof customerFields>>) =>
    [fields.nom, fields.prenom, fields.email, fields.telephone, fields.telephone2, fields.rcs, fields.codeBarre].some(Boolean);
const identifierMessage = 'Provide at least one customer identifier.';
const createFields = customerFields.partial().refine(hasIdentifier, identifierMessage);
const hostedCreateFields = hostedFields.partial().refine(hasIdentifier, identifierMessage);
function updateFieldsFor(shape: Record<string, z.ZodType>) {
    return z.strictObject(Object.fromEntries(
        Object.entries(shape).map(([field, schema]) => [field, schema.nullable().optional()]),
    )).refine(fields => Object.keys(fields).length > 0, 'Provide at least one field to update.');
}
const updateFields = updateFieldsFor(customerFields.shape);

const { lines, context } = cartQuoteInputSchema.shape;
const { quantity } = lines.element.shape;
const addLine = lines.element.extend({ op: z.literal('add') });
const setQuantity = z.strictObject({ op: z.literal('set_quantity'), line_id: id, quantity });
const removeLine = z.strictObject({ op: z.literal('remove'), line_id: id });
const operation = z.discriminatedUnion('op', [addLine, setQuantity, removeLine]);
// Hosted line removals use the dedicated action with stock confirmation.
const hostedOperation = z.discriminatedUnion('op', [addLine, setQuantity]);
const operationsFor = (schema: typeof operation | typeof hostedOperation) => z.array(schema).min(1).max(100).refine(items => {
    const ids = items.flatMap(item => item.op === 'add' ? [] : [item.line_id]);
    return new Set(ids).size === ids.length;
}, 'Change each existing line at most once.');
const pricing = {
    expected_total: expectedTotal
        .describe('Expected gross total of the entire resulting cart from calculate_cart, as a decimal string.'),
    customer_id: id.nullable().optional().describe('Link an existing customer with customers.read. Use null to unlink on update.'),
};
const writtenOrder = order.omit({ taxes: true, discounts: true, customer: true, documents: true, balance: true })
    .required({ snapshot_version: true, lines: true, order: true });

const payment = {
    order_id: id, cash_register_id: reference,
    payments: z.array(z.strictObject({ payment_method_id: reference, amount })).min(1).max(10)
        .refine(items => new Set(items.map(item => item.payment_method_id)).size === items.length,
            'Combine amounts by payment method.'),
};
const balance = z.object({ paid_amount: decimal, balance: decimal, validated: z.boolean(), closed: z.boolean() });
const result = z.object({
    version, order_id: numericId, cash_register_id: numericId, total_amount: decimal,
    before: balance, after: balance,
});
const paidLine = z.object({ payment_method_id: numericId, amount: decimal });
const preview = result.extend({ preview: z.literal(true), payments: z.array(paidLine.extend({ payment_id: z.null() })).min(1).max(10) });
const recorded = result.extend({ preview: z.literal(false), external_id, payments: z.array(paidLine.extend({ payment_id: numericId })).min(1).max(10) });

// A response for another order, register or split must never look like a confirmation.
function matchesSplit(args: z.infer<z.ZodObject<typeof payment>>) {
    return (data: z.infer<typeof preview> | z.infer<typeof recorded>) =>
        data.order_id === String(args.order_id) && data.cash_register_id === String(args.cash_register_id)
        && data.payments.length === args.payments.length
        && data.payments.every((line, i) => line.payment_method_id === String(args.payments[i].payment_method_id)
            && normalize(line.amount) === normalize(args.payments[i].amount));
}

const tools = [
    ...salesLifecycleTools,
    ...operationsTools,
    ...webshopTools,
    ...shipmentTools,
    ...productWriteTools, ...documentDispatchTools,
    definePartnerTool('customer_create', 'Create a customer in Kash',
        'Search for duplicates with customer_list first. Confirm the identity and contact fields. This returns the saved customer and version.',
        customerScopes, { ...confirmed, external_id, fields: createFields },
        { data: customer.extend({ external_id }), replayed }, args => write('/customers', args),
        { ...create, oauthInput: { fields: hostedCreateFields }, oauthOutput: { data: hostedCustomer.extend({ external_id }), replayed } }),
    definePartnerTool('customer_update', 'Update selected customer fields',
        'Review the customer_get result and confirm each change. Omit fields to keep them and use null to clear them. Consent fields are excluded.',
        customerScopes, { ...confirmed, customer_id: id, expected_version: version.describe('Copy data.version from customer_get.'), fields: updateFields },
        { data: customer, replayed }, ({ customer_id, ...args }) => write('/customers/' + customer_id, args, 'PATCH'),
        { ...change, oauthInput: { fields: updateFieldsFor(hostedFields.shape) }, oauthOutput: { data: hostedCustomer, replayed } }),
    definePartnerTool('order_create_json', 'Create a quote or open order from a priced cart',
        'Confirm the type, customer, priced lines and gross total. Saving this unpaid document can immediately reserve stock. Payments are separate.',
        orderScopes, { ...confirmed, external_id, ...pricing, type: z.enum(['quote', 'open']), lines, context, cash_register_id: id.optional() },
        { data: writtenOrder.extend({ external_id }), replayed }, args => write('/orders', args), change),
    definePartnerTool('order_update', 'Update an unpaid quote or open order',
        'Read order_get with include ["lines"] only. Use its line IDs, recalculate the resulting cart and confirm changes before updating.',
        orderScopes, { ...confirmed, order_id: id, ...pricing, operations: operationsFor(operation).optional(),
            expected_version: version.describe('Copy data.snapshot_version from order_get with include ["lines"].') },
        { data: writtenOrder, replayed }, ({ order_id, ...args }) => {
            if (args.customer_id === undefined && args.operations === undefined) return { error: 'Supply operations or customer_id.' };
            return write('/orders/' + order_id, args, 'PATCH');
        }, { ...change, oauthInput: { operations: operationsFor(hostedOperation).optional() } }),
    definePartnerTool('order_payment_preview', 'Preview a payment in Kash',
        'Simulate one or more payment methods on this order. Review before, after and the effect on validation. No funds move and no payment is recorded.',
        paymentScopes, payment,
        { data: preview }, ({ order_id, ...body }) => ({
            path: '/orders/' + order_id + '/payments/preview', body, errorMessages,
            projection: z.object({ data: preview.refine(matchesSplit({ order_id, ...body })) }),
        }), { strict: true }),
    definePartnerTool('order_payment_record', 'Record a payment already received',
        'Use order_payment_preview first. Confirm the register, methods, actual amounts received and resulting balance. This records the payment in Kash without charging the customer.',
        ['sales.write', ...paymentScopes], { ...confirmed, ...payment, external_id,
            expected_version: version.describe('Use data.version from order_payment_preview with these exact payment lines.') },
        { data: recorded, replayed }, ({ order_id, ...args }) => ({
            ...write('/orders/' + order_id + '/payments', args),
            projection: z.object({ data: recorded.refine(matchesSplit({ order_id, ...args }))
                .refine(data => data.external_id === args.external_id && data.version === args.expected_version), replayed }),
        }), change),
];

function additionalScopes(name: string, args: unknown) {
    if ((name === 'order_fulfillment_get' || name === 'order_shipment_get') && args && typeof args === 'object'
        && 'include_address' in args && args.include_address === true) return ['customers.read' as const];
    if (name.startsWith('product_')) return productWriteAdditionalScopes(name, args);
    return (name === 'order_create_json' || name === 'order_update') && args && typeof args === 'object'
        && 'customer_id' in args && args.customer_id != null ? ['customers.read' as const] : [];
}

export function merchantWriteScopes(name: string, args?: unknown) {
    const tool = tools.find(t => t.name === name);
    return tool ? [...tool.scopes, ...additionalScopes(name, args)] : [];
}

export function registerStdioMerchantWrites(server: McpServer): string[] {
    return registerStdioPartnerTools(server, tools, unavailable);
}

export function registerOAuthMerchantWrites(server: McpServer, options: PartnerOAuthOptions): void {
    registerOAuthPartnerTools(server, tools, { ...options, operationScopes: additionalScopes }, unavailable);
}
