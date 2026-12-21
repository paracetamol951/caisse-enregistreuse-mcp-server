import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
    definePartnerTool, partnerPagination, partnerPaging, registerOAuthPartnerTools,
    registerStdioPartnerTools, type PartnerOAuthOptions,
} from '../support/partnerDomainTools.js';
import { purchaseCapabilities } from './purchases.js';
import { detailedReportTools } from './detailedReports.js';
import { hostedOrderDocumentDownload, orderDocumentTools } from './orderDocuments.js';

export const paymentsReadScope = 'payments.read';
const sales = 'sales.read';
const customers = 'customers.read';
const invoices = 'invoices.read';
const read = { strict: true };
const errorMessages = {
    invalid_cursor: 'Start a fresh search or reuse the original shop and filters with the previous next_cursor.',
    invalid_parameter: 'Check the filter names, dates and identifiers.',
    not_found: 'No matching record was found in the connected shop.',
};
const int = z.number().int().safe();
const positive = int.positive();
const idText = z.string().regex(/^[1-9][0-9]{0,18}$/)
    .refine(value => value.length < 19 || value <= '9223372036854775807', 'ID is out of range.');
const id = z.union([positive, idText]);
const uint64 = z.string().regex(/^[1-9][0-9]{0,19}$/)
    .refine(value => value.length < 20 || value <= '18446744073709551615', 'ID is out of range.');
const text = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\x00-\x1f\x7f]+$/);
const date = z.iso.date().refine(value => value >= '0001-01-01');
const from = date.describe('First date to include, YYYY-MM-DD.');
const to = date.describe('First date to exclude, YYYY-MM-DD.');
const period = { from: from.optional(), to: to.optional() };
const amount = z.string().regex(/^-?[0-9]+\.[0-9]+$/);
const currency = z.string().regex(/^[A-Z]{3}$/);
const nullableText = z.string().nullable();
const version = z.string().regex(/^[a-f0-9]{64}$/);
const include = z.enum(['lines', 'taxes', 'discounts', 'customer', 'balance', 'documents']);
const settlement = z.enum(['unpaid', 'partial', 'paid', 'credit', 'refund', 'zero']);
const page = <T extends z.ZodType>(item: T) => ({ data: z.array(item).max(200), pagination: partnerPagination });

const shop = z.object({
    shop_id: idText, name: z.string(), siret: nullableText, currency, timezone: z.string(),
    business_day: date, opening_time: z.string(), profile: z.enum(['managed_key', 'merchant_mcp']),
    scopes: z.array(z.string()), options: z.record(z.string(), z.boolean()), limits: z.object({ page: positive }),
    actions: z.array(z.string()), unavailable: z.record(z.string(), z.string()), purchases: purchaseCapabilities.nullable(),
});

// Retain the directory's v1 column names. Managed keys may receive pieceID from
// the legacy API projection. Omit it from both MCP transports, as in customer_get.
const customerRow = z.object({
    id: positive, datecreation: z.string(), nom: z.string(), prenom: z.string(), email: z.string(),
    telephone: z.string(), telephone2: z.string().optional(), adresseligne1: z.string(), adresseligne2: z.string(),
    commentaireadresse: z.string(), codepostal: z.string(), ville: z.string(), pays: z.string(), numtva: z.string(),
    rcs: z.string(), dateNaissance: z.string().optional(), blacklist: z.string(), lat: z.string(),
    lng: z.string(), codeBarre: z.string(), smsaccord: z.string(), smsmarketingaccord: z.string(), emailaccord: z.string(),
    emailMarketingaccord: z.string(), idgroupeclient: z.string().optional(), codeComptable: z.string().optional(),
    Position: z.string(),
});
const address = z.object({
    adresseligne1: nullableText, adresseligne2: nullableText, commentaireadresse: nullableText, codepostal: nullableText,
    ville: nullableText, pays: nullableText, lat: nullableText, lng: nullableText,
}).partial();
export const customer = z.object({
    id: positive, version,
    fields: z.object({
        datecreation: nullableText, civilite: nullableText, nom: nullableText, prenom: nullableText, email: nullableText,
        telephone: nullableText, telephone2: nullableText, numtva: nullableText, rcs: nullableText, dateNaissance: nullableText,
        blacklist: nullableText, codeBarre: nullableText, smsaccord: nullableText, smsmarketingaccord: nullableText,
        emailaccord: nullableText, emailMarketingaccord: nullableText, idgroupeclient: nullableText, group_name: nullableText,
        codeComptable: nullableText, electronic_billing_address: nullableText,
    }).partial(),
    billing_address: address, delivery_address: address,
    delivery_same_as_billing: z.boolean(), masked_fields: z.array(z.string()),
});
// The managed-key STDIO contract stays intact. The hosted assistant needs
// contact and billing details, not a customer's precise position or profile.
const hostedAddress = address.omit({ lat: true, lng: true, commentaireadresse: true });
export const hostedCustomer = customer.extend({
    fields: customer.shape.fields.omit({ dateNaissance: true, blacklist: true }),
    billing_address: hostedAddress, delivery_address: hostedAddress,
});
const hostedCustomerRow = customerRow.omit({ dateNaissance: true, blacklist: true, lat: true, lng: true, commentaireadresse: true });
const orderRow = z.object({
    id: positive, cashbox_id: int, invoice_number: positive.nullable(), status: z.enum(['open', 'validated']),
    completed: z.boolean(), delivery_method_id: int, created_at: nullableText, validated_at: nullableText,
    value_at: nullableText, business_day: date.nullable(), timezone: z.string(), total: amount, paid: amount, currency,
});
export const order = z.object({
    id: uint64, archived: z.boolean(), state: z.enum(['open', 'quote', 'validated', 'paid']),
    preparation_status: z.enum(['in_preparation', 'pending', 'ready', 'sent', 'unknown']),
    scheduled_at: nullableText, timezone: z.string(), version, allowed_transitions: z.array(z.string()),
    history: z.array(z.object({
        action: z.string(), previous_state: nullableText, next_state: z.string(), occurred_at: z.string(),
        actor: z.object({ type: z.string(), id: nullableText }),
        previous_scheduled_at: nullableText.optional(), scheduled_at: nullableText.optional(), timezone: z.string().optional(),
    })),
    snapshot_version: version.optional(), order: orderRow.extend({ id: uint64, seller_id: int }).optional(),
    lines: z.array(z.object({
        id: positive, product_id: int, department_id: int, label: z.string(), quantity: amount,
        unit_price: amount, stored_total: amount, total: amount,
    })).optional(),
    taxes: z.object({ total: amount, lines: z.array(z.object({ line_id: positive, rate: amount, secondary_rate: amount })) }).optional(),
    discounts: z.object({ total: amount, lines: z.array(z.object({ line_id: positive, rate: amount, amount })) }).optional(),
    customer: z.object({ id: positive, first_name: z.string(), last_name: z.string(), email: z.string(), phone: z.string() }).nullish(),
    balance: z.object({
        total: amount, paid: amount, remaining: amount, settlement: z.union([settlement, z.enum(['cashin', 'cashout', 'casherror'])]),
    }).optional(),
    documents: z.array(z.object({
        id: uint64, type: z.enum(['invoice', 'credit_note']), reference: z.string(), issued_at: nullableText,
        documents_path: z.string().regex(/^\/api\/partner\/v1\/invoices\/[1-9][0-9]*\/documents\?shop_id=[1-9][0-9]*$/),
    })).optional(),
});
export const payment = z.object({
    id: positive, order_id: int, invoice_number: positive.nullable(), customer_id: positive.nullable(), cashbox_id: int,
    payment_method_id: int, payment_type_id: int, paid_at: nullableText,
    kind: z.enum(['payment', 'refund', 'store_credit', 'advance', 'deposit_offset', 'tip', 'reversal']),
    amount, tendered_amount: amount, change_amount: amount, tip_amount: amount, parent_payment_id: positive.nullable(),
    reference: z.string().regex(/^\*{4}(?:[A-Za-z0-9_-]{4})?$/).nullable(),
    original_payment_id: positive.nullable(), reversed_by_payment_id: positive.nullable(), currency,
});
const receivable = z.object({
    order_id: positive, invoice_number: positive, customer_id: positive.nullable(), issue_date: date.nullable(),
    due_date: date.nullable(), due_basis: z.enum(['current_shop_terms', 'unavailable']),
    overdue: z.boolean().nullable(), days_overdue: int.nullable(), total: amount, paid: amount,
    allocated_payments: amount, applied_store_credit: amount, remaining_due: amount, currency,
});
const statementItem = z.object({
    date, kind: z.enum(['invoice', 'credit_note', 'payment', 'refund', 'store_credit', 'advance', 'deposit_offset']),
    order_id: positive, invoice_number: positive.nullable(), payment_id: positive.nullable(), payment_method_id: int.nullable(),
    amount, balance_effect: amount, currency,
});
const summary = z.object({
    customer_id: positive, from: date, to: date, currency, opening_balance: amount, invoices: amount,
    credit_notes: amount, payments: amount, advances: amount, applied_store_credit: amount, deposit_offsets: amount,
    closing_balance: amount, store_credit_now: amount.nullable(), undated_count: int.nonnegative(),
    unreconciled_order_count: int.nonnegative(), complete: z.boolean(),
});

function list(path: string, query: Record<string, string | number | undefined>) {
    const start = query.from ?? query.due_from;
    const end = query.to ?? query.due_to;
    if (start !== undefined && end !== undefined && start >= end) {
        return { error: 'The first included date must precede the exclusive end date.' };
    }
    return { path, query, errorMessages };
}

const tools = [
    definePartnerTool('shop_get_capabilities', 'Check the selected shop and permissions',
        'Verify the connected shop, business day and currency before a write. Check available actions and reasons for missing access.',
        [], {}, { data: shop }, () => ({ path: '/capabilities', errorMessages }), { ...read, essential: {
            description: 'Check the selected shop, currency, business day and granted read permissions.',
            output: { data: shop.omit({ siret: true, options: true, actions: true, unavailable: true, purchases: true }) },
        } }),
    definePartnerTool('customer_list', 'Search customers',
        'Find possible duplicates before creating a customer. Combine filters, check all matching pages, then verify the customer with customer_get.',
        [customers], {
            q: text(120).optional().describe('Part of the customer’s first or last name.'),
            email: text(254).regex(/^[^\s@]+@[^\s@]+$/).optional().describe('Case-insensitive exact email address.'),
            phone: text(40).refine(value => /^\+?[0-9]+$/.test(value.replace(/[\s().\/-]/g, ''))).optional()
                .describe('Keep leading zeros and the original country prefix. Formatting separators are ignored.'),
            siret: text(40).refine(value => /^[0-9]{14}$/.test(value.replace(/[\s.-]/g, ''))).optional()
                .describe('Fourteen digits. Keep leading zeros. Spaces, dots and hyphens are accepted.'),
            barcode: text(128).optional().describe('Exact customer barcode, including leading zeros.'),
            groupID: id.optional(), ...partnerPaging,
        }, page(customerRow), ({ groupID, ...query }) => list('/customers', { ...query, group_id: groupID }),
        { ...read, oauthOutput: page(hostedCustomerRow) }),
    definePartnerTool('customer_get', 'Read a customer record',
        'Check the customer identity, billing and delivery addresses. A masked field may have a value the connection cannot read.',
        [customers], { customerID: id }, { data: customer },
        ({ customerID }) => ({ path: '/customers/' + customerID, errorMessages }),
        { ...read, oauthOutput: { data: hostedCustomer } }),
    definePartnerTool('order_list', 'Find sales and invoices',
        'Find orders in the connected shop, including archives. Filter by invoice, customer, product, payment or date. Use order_get for details.',
        [sales], {
            orderID: id.optional(), invoiceNumber: id.optional(), customerID: id.optional().describe('Requires customers.read.'),
            sellerID: int.nonnegative().optional(), productID: id.optional(), deliveryMethodID: int.nonnegative().optional(),
            paymentMethodID: id.optional().describe('Requires payments.read.'), cashboxID: int.optional(),
            status: z.enum(['open', 'validated']).optional(),
            settlement: settlement.optional(),
            dateBasis: z.enum(['business', 'created', 'planned', 'validated']).optional().describe('Defaults to the business date.'),
            ...period, ...partnerPaging,
        }, page(orderRow),
        ({ orderID, invoiceNumber, customerID, sellerID, productID, deliveryMethodID, paymentMethodID, cashboxID, dateBasis, ...query }) =>
            list('/orders', { ...query, id: orderID, invoice_number: invoiceNumber, customer_id: customerID, seller_id: sellerID,
                product_id: productID, delivery_method_id: deliveryMethodID, payment_method_id: paymentMethodID,
                cashbox_id: cashboxID, date_basis: dateBasis }), { ...read, essential: { omit: ['customerID', 'paymentMethodID'] } }),
    definePartnerTool('order_get', 'Read a sale and selected details',
        'Read the lifecycle and optional blocks of one order together. Request only the needed blocks. Use snapshot_version to compare the same selection.',
        [sales], {
            orderID: z.union([positive, uint64]).describe('Kash order ID, distinct from the invoice number.'),
            include: z.array(include).min(1).max(6).refine(items => new Set(items).size === items.length).optional()
                .describe('Unique blocks. customer requires customers.read and documents requires invoices.read.'),
        }, { data: order }, ({ orderID, include }) => ({
            path: '/orders/' + orderID, query: { include: include?.join(',') }, errorMessages,
            projection: (_shop, scopes) => z.object({
                data: !scopes ? order : order.omit({
                    ...(!include?.includes('customer') || !scopes.has(customers) ? { customer: true as const } : {}),
                    ...(!include?.includes('documents') || !scopes.has(invoices) ? { documents: true as const } : {}),
                }),
            }),
        }), { ...read, essential: {
            input: { include: z.array(include.exclude(['customer', 'documents'])).min(1).max(4)
                .refine(items => new Set(items).size === items.length).optional() },
            output: { data: order.omit({ customer: true, documents: true }) },
        } }),
    definePartnerTool('payment_list', 'List recorded payments',
        'Review signed payments by local payment date, including splits, change, tips and linked reversals where recorded.',
        [sales, paymentsReadScope], {
            ...period, orderID: id.optional(), customerID: id.optional(), paymentMethodID: int.optional(),
            cashboxID: int.optional(), ...partnerPaging,
        }, page(payment), ({ orderID, customerID, paymentMethodID, cashboxID, ...query }) =>
            list('/payments', { ...query, order_id: orderID, customer_id: customerID, payment_method_id: paymentMethodID, cashbox_id: cashboxID }), read),
    definePartnerTool('receivable_list', 'Find outstanding invoices',
        'Review amounts due after payments and applied credit. Check the due-date basis before treating an invoice as overdue.',
        [sales, paymentsReadScope], {
            customerID: id.optional(), dueFrom: from.optional(), dueTo: to.optional(), overdue: z.boolean().optional(), ...partnerPaging,
        }, page(receivable), ({ customerID, dueFrom, dueTo, overdue, ...query }) =>
            list('/receivables', { ...query, customer_id: customerID, due_from: dueFrom, due_to: dueTo, overdue: overdue?.toString() }), read),
    definePartnerTool('customer_statement', 'Read a customer statement',
        'Explain a customer balance for a local date range. Review summary.complete and unreconciled entries before a reminder. Current store credit is separate.',
        [sales, paymentsReadScope, customers], { customerID: id, from, to, ...partnerPaging },
        { ...page(statementItem), summary }, ({ customerID, ...query }) => list('/customers/' + customerID + '/statement', query), read),
    ...detailedReportTools,
    ...orderDocumentTools,
];

function additionalScopes(name: string, args: unknown) {
    const required: (typeof customers | typeof paymentsReadScope | typeof invoices | 'settings.read')[] = [];
    if (!args || typeof args !== 'object') return required;
    if (name === 'report_sales_breakdown' && 'axis' in args && args.axis === 'seller') required.push('settings.read');
    if (name === 'order_list') {
        if ('customerID' in args) required.push(customers);
        if ('paymentMethodID' in args) required.push(paymentsReadScope);
    }
    if (name === 'order_get' && 'include' in args && Array.isArray(args.include)) {
        if (args.include.includes('customer')) required.push(customers);
        if (args.include.includes('documents')) required.push(invoices);
    }
    return required;
}

export function merchantReadScopes(name: string, args?: unknown) {
    const tool = tools.find(tool => tool.name === name);
    return tool ? [...tool.scopes, ...additionalScopes(name, args)] : [];
}

export function registerStdioMerchantReads(server: McpServer): string[] {
    return registerStdioPartnerTools(server, tools);
}

export function registerOAuthMerchantReads(server: McpServer, options: PartnerOAuthOptions): void {
    const hosted = tools.map(tool => tool.name === 'order_document_download' ? hostedOrderDocumentDownload(options.issuer) : tool);
    registerOAuthPartnerTools(server, hosted, { ...options, operationScopes: additionalScopes });
}
