import { checkedWorkerResult, workerOutput } from './workerOutputs.js';
import { essentialPendingOrders, protectedList } from './merchantWorkerPrivacy.js';
import { readJson, readText, orderPage } from '../support/responseBody.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { registerAuthTools } from '../tools/auth.js';
import { registerClientTools } from '../tools/clients.js';
import { registerDataTools, registerDeliveryMethodsTool } from '../tools/data.js';
import { oauthDraftPayment, oauthSalesItem, registerSalesTools, saleAddsInlineClient, saleIdempotencyKey } from '../tools/sales.js';
import { cartQuoteScopes, cartQuoteToolName } from '../tools/cartQuote.js';
import { discountVoucherToolScopes } from '../tools/discountVouchers.js';
import { loyaltyGiftCardToolScopes } from '../tools/loyaltyGiftCards.js';
import { accountingTransmissionsScope, invoiceDocumentsScope, invoiceDocumentsToolName, salesSummaryScope, salesSummaryToolName } from '../tools/partnerReads.js';
import { stockToolScopes } from '../tools/stock.js';
import { purchaseScopes, purchaseToolScopes } from '../tools/purchases.js';
import { timelineScopes, timelineToolScopes } from '../tools/timeline.js';
import { agendaScopes, agendaToolScopes } from '../tools/agenda.js';
import { merchantReadScopes, paymentsReadScope } from '../tools/merchantReads.js';
import { merchantWriteScopes } from '../tools/merchantWrites.js';
import { mailboxScopes, mailboxTools, registerKashMailboxTools } from './kashOAuthMailboxTools.js';
import { withKashOAuthWorker, type WorkerMethod } from './kashOAuthWorker.js';
import { callPartnerRead, KashReadError, partnerReadPlan } from './partnerReadTransport.js';
import { withReplayNotice } from './partnerDomainTools.js';
import { saleWorkerResponse, saleWriteError } from './http.js';

export const kashOAuthScopes = [
    'catalog.read', 'catalog.write', 'customers.read', 'customers.write',
    'sales.read', 'sales.write', 'reports.read', 'settings.read', 'settings.write',
    invoiceDocumentsScope, 'invoices.send', accountingTransmissionsScope, paymentsReadScope,
    ...mailboxScopes,
    ...purchaseScopes,
    ...timelineScopes,
    ...agendaScopes,
] as const;

type Scope = typeof kashOAuthScopes[number];
type Policy = {
    scope: Scope;
    method: WorkerMethod;
    worker: string;
    idempotency?: boolean;
};

const read = (scope: Scope, worker: string, method: WorkerMethod = 'GET'): Policy => ({ scope, method, worker });
const write = (scope: Scope, worker: string, idempotency = false): Policy => ({ scope, method: 'POST', worker, idempotency });

const toolPolicies: Record<string, Policy> = {
    data_list_departments: read('catalog.read', 'getDepartments'),
    data_list_department_groups: read('catalog.read', 'getDepartmentGroups'),
    data_list_variations: read('catalog.read', 'getDeclinaisons'),
    data_list_discounts: read('catalog.read', 'getDiscounts'),
    data_list_vats: read('catalog.read', 'getVATs'),
    // Legacy writes can overwrite a stock balance or change shared catalog
    // entries without a version check. Use the confirmed product tools.
    data_list_clients: read('customers.read', 'getClients'),
    client_add: write('customers.write', 'addClient', true),
    client_edit: write('customers.write', 'editClient', true),
    client_delete: write('customers.write', 'delClient', true),
    data_list_orders: read('sales.read', 'getOrders'),
    order_detail: read('sales.read', 'getOrder'),
    data_list_pending_orders: read('sales.read', 'getPending'),
    order_create: write('sales.write', 'webapp', true),
    order_edit: write('sales.write', 'editOrder', true),
    // Only the versioned merchant tools may remove draft lines or discard drafts.
    // Full sale cancellation stays at the register. Keep local API-key tools separate.
    report_get: read('reports.read', 'getSales'),
    // Shop settings, payment methods and VAT definitions are read-only on the hosted connection.
    account_show_infos: read('settings.read', 'getShopInfos', 'POST'),
    data_list_users: read('settings.read', 'getUsers'),
    data_list_payments_modes: read('settings.read', 'getPaymentModes'),
    data_list_cashboxes: read('settings.read', 'getCashbox'),
    data_list_tables: read('settings.read', 'getTables'),
    data_list_delivery_men: read('settings.read', 'getLivreurs'),
    data_list_delivery_methods: read('settings.read', 'getLivraisons'),
    data_list_delivery_zones: read('settings.read', 'getDeliveryZones'),
    data_list_relay_points: read('settings.read', 'getRelayDeposit'),
    ...mailboxTools,
};

export const kashProductScope = 'catalog.read';

export function kashOAuthToolScopes(name: string, args?: unknown): Scope[] {
    if (name === 'data_list_products') return [kashProductScope];
    const stockScopes = stockToolScopes(name, args);
    if (stockScopes.length) return stockScopes;
    const purchasing = purchaseToolScopes(name, args);
    if (purchasing.length) return purchasing;
    const timeline = timelineToolScopes(name);
    if (timeline.length) return timeline;
    const agenda = agendaToolScopes(name, args);
    if (agenda.length) return agenda;
    const merchantReads = merchantReadScopes(name, args);
    if (merchantReads.length) return merchantReads;
    const merchantWrites = merchantWriteScopes(name, args);
    if (merchantWrites.length) return merchantWrites;
    if (name === cartQuoteToolName) return cartQuoteScopes(args);
    const discountVoucherScopes = discountVoucherToolScopes(name);
    if (discountVoucherScopes.length) return discountVoucherScopes;
    const loyaltyGiftScopes = loyaltyGiftCardToolScopes(name);
    if (loyaltyGiftScopes.length) return loyaltyGiftScopes;
    if (name === salesSummaryToolName) return [salesSummaryScope];
    if (name === invoiceDocumentsToolName) return [invoiceDocumentsScope];
    if (!Object.hasOwn(toolPolicies, name)) return [];
    const { scope } = toolPolicies[name];
    return (name === 'order_create' || name === 'order_edit') && saleAddsInlineClient(args)
        ? [scope, 'customers.write'] : [scope];
}

export type KashOAuthGrant = {
    scopes: ReadonlySet<string>;
    shopId?: string;
    tokenRef: string;
};

type OAuthToolOptions = {
    enabledTools?: ReadonlySet<string>;
    essential?: boolean;
    grant?: KashOAuthGrant;
    issuer: string;
    serviceToken: string;
    challenge(scopes: string[], error?: string): string;
};

type ToolConfig = {
    title?: string;
    description?: string;
    inputSchema?: Record<string, z.ZodType>;
    annotations?: ToolAnnotations;
};

// Do not inherit the full API-key customer profile. The legacy workers map
// name to nom and surname to prenom (includes/webservicesFields.php).
const contactName = z.string().min(1).max(100).regex(/^[^\x00-\x1F\x7F-\x9F<>]+$/)
    .refine(value => value.trim() !== '');
const contactFields = {
    name: contactName.optional().describe('Family name or business name (nom).'),
    surname: contactName.optional().describe('Given name (prénom).'),
    email: z.email().max(150).optional().describe('Contact email, only when requested.'),
    phone: z.string().max(40).regex(/^\+?[0-9(). /-]+$/).refine(value => /[0-9]/.test(value)).optional()
        .describe('Primary contact phone, only when requested.'),
};
const addContact = {
    ...contactFields,
    confirmWelcomeEmail: z.literal(true).optional().describe(
        'Required with email. Confirm the address and possible automatic welcome email with the merchant first.'),
};
// The quote workers use different field names from client_add. In particular,
// they can merge by phone/email instead of just attaching a customer to a quote.
const quoteCustomer = z.strictObject({
    firstname: contactFields.surname,
    lastname: contactFields.name,
    email: contactFields.email,
    phone: contactFields.phone,
    address: z.string().max(255).optional(), zip: z.string().max(32).optional(),
    city: contactName.optional(), country: contactName.optional(),
}).optional().describe('Only for a requested customer change. Requires customers.write. Prefer idClient for an existing contact.');
const editContact = {
    id: z.union([z.number().int().positive().safe(), z.string().regex(/^[1-9][0-9]{0,18}$/)])
        .describe('Existing customer ID in the connected shop.'),
    ...contactFields,
    confirm: z.literal(true).describe('Only after the merchant confirms the shop, customer and exact contact changes.'),
};

async function workerResponse(response: Response, textOutput: boolean, emptyListOnNull: boolean, readOnly: boolean): Promise<unknown> {
    if (!response.ok) throw new KashReadError(response.status);
    const text = await readText(response);
    let data: unknown;
    try {
        data = JSON.parse(text);
    } catch {
        const contentType = response.headers.get('Content-Type')?.toLowerCase() ?? '';
        if (textOutput && (contentType.includes('text/html') || contentType.includes('text/csv'))) return text;
    }
    // The legacy order worker returns JSON null for an empty date range.
    if (emptyListOnNull) return orderPage(data, response.headers);
    const json = data && typeof data === 'object' ? data as Record<string, unknown> : undefined;
    if (!json && !readOnly) throw new Error('Unconfirmed Kash write.');
    if (!json || json.success === false || json.error) throw new KashReadError(422);
    return data;
}

function toolError(text: string, authentication?: string): CallToolResult {
    return {
        isError: true,
        content: [{ type: 'text', text }],
        ...(authentication ? { _meta: { 'mcp/www_authenticate': [authentication] } } : {}),
    };
}

class KashMailboxLicenceRequired extends Error {}

export function registerKashOAuthWorkerTools(server: McpServer, options: OAuthToolOptions): void {
    const { grant, issuer, serviceToken, challenge } = options;
    const adapter = {
        registerTool(
            name: string,
            config: ToolConfig,
            handler: (args: Record<string, unknown>, ctx: Ctx) => Promise<CallToolResult>,
        ) {
            if (!Object.hasOwn(toolPolicies, name) || (options.enabledTools && !options.enabledTools.has(name))) return;
            const policy = toolPolicies[name];
            const path = '/workers/' + policy.worker + '.php';
            const readOnly = policy.scope.endsWith('.read');
            if (options.essential && (name !== 'data_list_pending_orders' || policy.scope !== 'sales.read' || policy.method !== 'GET')) {
                throw new Error('Unexpected worker in Kash Essentiel');
            }
            const saleWrite = policy.scope === 'sales.write';
            const clientWrite = policy.scope === 'customers.write';
            const addCustomer = name === 'client_add';
            const editCustomer = name === 'client_edit';
            const schema: Record<string, z.ZodType> = {
                ...(addCustomer ? addContact : editCustomer ? editContact : config.inputSchema),
            };
            const orderWrite = name === 'order_create' || name === 'order_edit';
            const deletion = name === 'client_delete' || name === 'mailbox_delete_folder';
            if (name === 'client_delete') schema.id = editContact.id;
            if (deletion) schema.confirm = z.literal(true).describe(name === 'client_delete'
                ? 'Only after the merchant confirms irreversible anonymization of this exact customer.'
                : 'Only after the merchant confirms deletion of this folder and return of its messages to the inbox.');
            if (orderWrite) {
                delete schema.idUser;
                delete schema.publicComment;
                const items = z.array(oauthSalesItem).max(150);
                schema.items = (name === 'order_create' ? items.min(1) : items.optional())
                    .describe(schema.items.description ?? 'Order lines.');
                delete schema.paymentAmount;
                // Preserve the wire format of unpaid quotes, including their retry fingerprints.
                schema.payment = name === 'order_create'
                    ? oauthDraftPayment.transform(() => 0).optional().describe('Omit, or use 0 or -2 for an unpaid quote only.')
                    : oauthDraftPayment.describe('Use -2 or 0 to edit an unpaid draft only.');
                schema.client = quoteCustomer;
                schema.confirmCustomerChange = z.literal(true).optional().describe(
                    'Required for inline contact details. First confirm creation or merging into a customer matched by phone or email.');
                schema.confirmWelcomeEmail = addContact.confirmWelcomeEmail;
            }
            if (policy.idempotency && !saleWrite) schema.idempotencyKey = saleIdempotencyKey;

            const output = options.essential ? essentialPendingOrders : workerOutput(name);
            const registered = server.registerTool(name, {
                ...(output ? { outputSchema: output } : {}),
                ...config,
                inputSchema: schema,
                annotations: {
                    idempotentHint: readOnly,
                    ...config.annotations,
                    readOnlyHint: readOnly,
                    destructiveHint: !readOnly && (config.annotations?.destructiveHint === true
                        || name.endsWith('_edit') || name === 'order_create' || addCustomer),
                    ...(policy.idempotency ? { idempotentHint: true } : {}),
                    // A configured welcome message goes to the supplied email address.
                    openWorldHint: addCustomer || orderWrite,
                },
                _meta: { securitySchemes: [{ type: 'oauth2', scopes: [policy.scope] }] },
            }, async (args) => {
                if (orderWrite) {
                    // Only the legacy staff override may be ignored. Never silently turn
                    // an outdated payment request into a successful draft write.
                    if (Object.hasOwn(args, 'publicComment')) return toolError('Public comments must be edited in Kash.');
                    if (Object.keys(args).some(key => key !== 'idUser' && !Object.hasOwn(schema, key))) {
                        return toolError('Unsupported draft fields. Use order_payment_preview and order_payment_record for eligible payments, or finish in Kash.');
                    }
                    args = Object.fromEntries(Object.entries(args).filter(([key]) => Object.hasOwn(schema, key)));
                }
                const required = kashOAuthToolScopes(name, args);
                if (!grant) return toolError('Reconnect your Kash account to use this tool.', challenge(required, 'invalid_token'));
                if (required.some((scope) => !grant.scopes.has(scope))) {
                    return toolError('Authorize access to this Kash tool.', challenge(required, 'insufficient_scope'));
                }
                if (!grant.shopId) return toolError('Reconnect your Kash account to use this tool.', challenge(required, 'invalid_token'));
                const { idempotencyKey: requestKey, ...input } = args;
                // The classic contact worker treats extra input fields as customer data.
                if (deletion || editCustomer) delete input.confirm;
                if (orderWrite) {
                    const customer = input.client as z.infer<typeof quoteCustomer>;
                    const inline = customer !== undefined && input.idClient === undefined;
                    if (inline && ![customer.firstname, customer.lastname, customer.email, customer.phone].some(v => v?.trim())) {
                        return toolError('A customer change requires a name, phone or email address.');
                    }
                    if (inline !== (input.confirmCustomerChange === true)) {
                        return toolError('Confirm the creation or merge of the inline customer. Omit customer details and confirmations for an existing ID.');
                    }
                    if ((inline && customer.email !== undefined) !== (input.confirmWelcomeEmail === true)) {
                        return toolError('Confirm the possible welcome email only for an inline customer with an email address.');
                    }
                    delete input.confirmCustomerChange;
                    delete input.confirmWelcomeEmail;
                }
                if (addCustomer || editCustomer) {
                    if (!Object.keys(contactFields).some(key => input[key] !== undefined)) {
                        return toolError('Provide at least one requested contact field.');
                    }
                    if (addCustomer && (input.email !== undefined) !== (input.confirmWelcomeEmail === true)) {
                        return toolError('With an email address, confirm the possible welcome email. Otherwise omit both fields.');
                    }
                    // This is a confirmation of the operation, never a customer attribute.
                    delete input.confirmWelcomeEmail;
                }
                const shopId = grant.shopId;
                try {
                    let replayed = false;
                    const result = await withKashOAuthWorker({
                        shopId,
                        async call(method, workerPath, parameters) {
                            if (method !== policy.method || workerPath !== path) throw new Error('Unexpected Kash OAuth worker');
                            // Never fetch raw CSV/HTML for these lists. Render from projected JSON.
                            if (protectedList(name)) parameters.set('format', 'json');
                            const partner = readOnly && partnerReadPlan(path, parameters, true);
                            if (protectedList(name) && !partner) throw new KashReadError(502);
                            if (partner) {
                                const mailbox = policy.scope === 'mailbox.read';
                                const search = mailbox ? partner.query?.get('search') : undefined;
                                if (mailbox && partner.path !== '/mailbox') {
                                    partner.query?.set('view', 'metadata');
                                    if (search) {
                                        partner.query?.delete('search');
                                        partner.query?.set('search_header', '1');
                                    }
                                }
                                return callPartnerRead(issuer, shopId, partner, (url) => fetch(url, {
                                    method: 'GET',
                                    headers: {
                                        Authorization: 'Bearer ' + serviceToken,
                                        'X-Kash-Mcp-Token-Ref': grant.tokenRef,
                                        Accept: mailbox ? 'application/json' : 'application/json, text/html',
                                        ...(search ? { 'X-Kash-Mailbox-Search': encodeURIComponent(search) } : {}),
                                    },
                                    signal: AbortSignal.timeout(15000),
                                    redirect: 'error',
                                }));
                            }
                            const url = new URL(path, issuer);
                            if (name === 'data_list_orders') parameters.set('cursor', parameters.get('cursor') ?? '');
                            else if (name.startsWith('data_list_') && parameters.has('cursor')) throw new KashReadError(400);
                            parameters.delete('key');
                            parameters.set('shopID', shopId);
                            if (deletion && args.confirm === true) parameters.set('confirm', '1');
                            if (orderWrite && args.confirmCustomerChange === true) parameters.set('confirmCustomerChange', '1');
                            if ((addCustomer || orderWrite) && args.confirmWelcomeEmail === true) parameters.set('confirmWelcomeEmail', '1');
                            if (parameters.has('idboutique')) parameters.set('idboutique', shopId);
                            if (method === 'GET') url.search = parameters.toString();
                            const request = fetch(url, {
                                method,
                                headers: {
                                    Authorization: 'Bearer ' + serviceToken,
                                    'X-Kash-Mcp-Token-Ref': grant.tokenRef,
                                    Accept: 'application/json, text/html, text/csv',
                                    ...(method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
                                    ...(policy.idempotency && typeof requestKey === 'string' ? { 'Idempotency-Key': requestKey } : {}),
                                },
                                ...(method === 'POST' ? { body: parameters } : {}),
                                signal: AbortSignal.timeout(15000),
                                redirect: 'error',
                            });
                            const response = saleWrite ? await request.catch(() => null) : await request;
                            if (!response) return saleWriteError('network_outcome_unknown');
                            if (policy.scope === 'mailbox.send' && response.status === 403) {
                                const refusal = await readJson(response).catch(() => null) as { error_code?: unknown } | null;
                                if (refusal?.error_code === 'paid_licence_required') {
                                    throw new KashMailboxLicenceRequired('Sending emails through the Kash API requires an active paid licence.');
                                }
                            }
                            if (saleWrite && response.status !== 401 && response.status !== 403) {
                                return saleWorkerResponse(response);
                            }
                            if (name === 'client_delete' || policy.scope === 'mailbox.write') {
                                replayed = response.headers.get('Idempotency-Replayed') === 'true';
                            }
                            const textOutput = name === 'report_get' || input.format === 'csv' || input.format === 'html';
                            return workerResponse(response, textOutput, name === 'data_list_orders', readOnly);
                        },
                    // Sales need the replay key, but the confirmation flags belong
                    // only to the OAuth bridge and must stay out of the legacy handler.
                    }, () => handler(saleWrite ? { ...input, idempotencyKey: requestKey } : input, {}));
                    const checked = output ? checkedWorkerResult(result, output, readOnly, {
                        name, issuer, scopes: grant.scopes, format: input.format,
                    }) : result;
                    return withReplayNotice(checked, replayed);
                } catch (error) {
                    if (error instanceof KashMailboxLicenceRequired) {
                        return { ...toolError(error.message), structuredContent: { code: 'paid_licence_required' } };
                    }
                    if (error instanceof KashReadError) {
                        if (error.status === 401) {
                            return toolError('Reconnect your Kash account to use this tool.', challenge(required, 'invalid_token'));
                        }
                        if (error.status === 403) return toolError('Kash denied access to this action or resource.');
                        if (error.status === 409) {
                            if (policy.idempotency) return toolError('Write conflict. Check the original operation. Do not retry with another key.');
                            return toolError('Kash reported a conflict. Check the result before trying the action again.');
                        }
                        if (error.status < 500) return toolError('Kash rejected the action. Check the arguments and the selected resource.');
                    }
                    if (policy.idempotency) return toolError('Outcome uncertain. Check Kash before retrying. Keep the same key and arguments.');
                    return toolError('Kash could not complete the request. Check its status before retrying a write.');
                }
            });
            // Reject the whole write if a stale client still sends an excluded field.
            if (options.essential || clientWrite || policy.scope.startsWith('mailbox.')) registered.inputSchema = z.strictObject(schema);
            if (orderWrite) registered.inputSchema = z.looseObject(schema);
        },
    };

    registerAuthTools(adapter);
    registerClientTools(adapter);
    registerDataTools(adapter);
    registerDeliveryMethodsTool(adapter);
    registerSalesTools(adapter);
    registerKashMailboxTools(adapter.registerTool, issuer);
}
