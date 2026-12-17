import { checkedWorkerResult, workerOutput } from './workerOutputs.js';
import { readJson, readText, orderPage } from '../support/responseBody.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { registerAuthTools } from '../tools/auth.js';
import { registerCatalogTools } from '../tools/catalog.js';
import { registerCatalogExtrasTools } from '../tools/catalog_extras.js';
import { registerClientTools } from '../tools/clients.js';
import { registerDataTools, registerDeliveryMethodsTool } from '../tools/data.js';
import { registerPaymentModeTools } from '../tools/payment_modes.js';
import { oauthSaleCreatePayment, oauthSalesItem, registerSalesTools, saleAddsInlineClient, saleIdempotencyKey } from '../tools/sales.js';
import { registerVatTools } from '../tools/vats.js';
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
    plu_add: write('catalog.write', 'addPlu', true),
    plu_edit: write('catalog.write', 'editPlu', true),
    plu_delete: write('catalog.write', 'delPlu'),
    dept_add: write('catalog.write', 'addDept'),
    dept_edit: write('catalog.write', 'editDept'),
    dept_delete: write('catalog.write', 'delDept'),
    dept_group_add: write('catalog.write', 'addGrpDept'),
    dept_group_edit: write('catalog.write', 'editGrpDept'),
    dept_group_delete: write('catalog.write', 'delGrpDept'),
    variation_add: write('catalog.write', 'addVariation'),
    variation_edit: write('catalog.write', 'editVariation'),
    variation_delete: write('catalog.write', 'delVariation'),
    variation_choice_add: write('catalog.write', 'addVariationItem'),
    variation_choice_edit: write('catalog.write', 'editVariationItem'),
    variation_choice_delete: write('catalog.write', 'delVariationItem'),
    vat_add: write('catalog.write', 'addVat'),
    vat_edit: write('catalog.write', 'editVat'),
    vat_delete: write('catalog.write', 'delVat'),
    data_list_clients: read('customers.read', 'getClients'),
    client_add: write('customers.write', 'addClient', true),
    client_edit: write('customers.write', 'editClient', true),
    client_delete: write('customers.write', 'delClient'),
    data_list_orders: read('sales.read', 'getOrders'),
    order_detail: read('sales.read', 'getOrder'),
    data_list_pending_orders: read('sales.read', 'getPending'),
    order_create: write('sales.write', 'webapp', true),
    order_edit: write('sales.write', 'editOrder', true),
    order_delete_draft: write('sales.write', 'orderDraft', true),
    order_remove_draft_line: write('sales.write', 'orderDraft', true),
    order_cancel_validated: write('sales.write', 'cancelSale', true),
    report_get: read('reports.read', 'getSales'),
    account_show_infos: read('settings.read', 'getShopInfos', 'POST'),
    data_list_users: read('settings.read', 'getUsers'),
    data_list_payments_modes: read('settings.read', 'getPaymentModes'),
    data_list_cashboxes: read('settings.read', 'getCashbox'),
    data_list_tables: read('settings.read', 'getTables'),
    data_list_delivery_men: read('settings.read', 'getLivreurs'),
    data_list_delivery_methods: read('settings.read', 'getLivraisons'),
    data_list_delivery_zones: read('settings.read', 'getDeliveryZones'),
    data_list_relay_points: read('settings.read', 'getRelayDeposit'),
    account_edit: write('settings.write', 'editShop'),
    payment_mode_add: write('settings.write', 'addPaymentMethod'),
    payment_mode_delete: write('settings.write', 'delPaymentMethod'),
    ...mailboxTools,
};

const restrictedShopFields = [
    'paypalAddress', 'enable_whiteLabel', 'whiteLabelAdminUserID', 'webShopURL',
    'prestaShopApiKey', 'prestaShopURL', 'enableYavin', 'yavinSecret', 'yavinSerial',
    'enableVivaWallet', 'vivaWalletMerchant', 'vivaAccoundID',
];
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
            if (!Object.hasOwn(toolPolicies, name)) return;
            const policy = toolPolicies[name];
            const path = '/workers/' + policy.worker + '.php';
            const readOnly = policy.scope.endsWith('.read');
            const saleWrite = policy.scope === 'sales.write';
            const schema = { ...config.inputSchema };
            if (name === 'account_edit') {
                for (const field of restrictedShopFields) delete schema[field];
            }
            if (name === 'order_create' || name === 'order_edit') {
                delete schema.idUser;
                const items = z.array(oauthSalesItem).max(150);
                schema.items = (name === 'order_create' ? items.min(1) : items.optional())
                    .describe(schema.items.description ?? 'Order lines.');
                if (name === 'order_create') schema.payment = oauthSaleCreatePayment;
                schema.client = schema.client.describe('New customer details, used when idClient is omitted. Requires customers.write in addition to sales.write.');
            }
            if (policy.idempotency && !saleWrite) schema.idempotencyKey = saleIdempotencyKey;

            const output = workerOutput(name);
            server.registerTool(name, {
                ...(output ? { outputSchema: output } : {}),
                ...config,
                ...(name === 'account_edit' ? {
                    description: 'Update the connected shop’s identity, receipt settings, tax defaults, delivery options and storefront preferences. Review changes with the merchant first. Integration credentials cannot be configured here.',
                } : {}),
                inputSchema: schema,
                annotations: {
                    idempotentHint: readOnly,
                    ...config.annotations,
                    readOnlyHint: readOnly,
                    destructiveHint: !readOnly && (config.annotations?.destructiveHint === true
                        || name.endsWith('_edit') || name === 'order_create'),
                    ...(policy.idempotency ? { idempotentHint: true } : {}),
                    openWorldHint: false,
                },
                _meta: { securitySchemes: [{ type: 'oauth2', scopes: [policy.scope] }] },
            }, async (args) => {
                const required = kashOAuthToolScopes(name, args);
                if (!grant) return toolError('Reconnect your Kash account to use this tool.', challenge(required, 'invalid_token'));
                if (required.some((scope) => !grant.scopes.has(scope))) {
                    return toolError('Authorize access to this Kash tool.', challenge(required, 'insufficient_scope'));
                }
                if (!grant.shopId) return toolError('Reconnect your Kash account to use this tool.', challenge(required, 'invalid_token'));
                const { idempotencyKey: requestKey, ...input } = args;
                const shopId = grant.shopId;
                try {
                    const result = await withKashOAuthWorker({
                        shopId,
                        async call(method, workerPath, parameters) {
                            if (method !== policy.method || workerPath !== path) throw new Error('Unexpected Kash OAuth worker');
                            const partner = readOnly && partnerReadPlan(path, parameters, true);
                            if (partner) {
                                return callPartnerRead(issuer, shopId, partner, (url) => fetch(url, {
                                    method: 'GET',
                                    headers: {
                                        Authorization: 'Bearer ' + serviceToken,
                                        'X-Kash-Mcp-Token-Ref': grant.tokenRef,
                                        Accept: 'application/json, text/html',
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
                                return saleWorkerResponse(response, policy.worker === 'cancelSale');
                            }
                            const textOutput = name === 'report_get' || input.format === 'csv' || input.format === 'html';
                            return workerResponse(response, textOutput, name === 'data_list_orders', readOnly);
                        },
                    }, () => handler(saleWrite ? args : input, {}));
                    return output ? checkedWorkerResult(result, output, readOnly) : result;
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
                            return toolError('Kash reported a conflict. Check the result before trying the action again.');
                        }
                        if (error.status < 500) return toolError('Kash rejected the action. Check the arguments and the selected resource.');
                    }
                    return toolError('Kash could not complete the request. Check its status before retrying a write.');
                }
            });
        },
    };

    registerAuthTools(adapter);
    registerCatalogTools(adapter);
    registerCatalogExtrasTools(adapter);
    registerClientTools(adapter);
    registerDataTools(adapter);
    registerDeliveryMethodsTool(adapter);
    registerPaymentModeTools(adapter);
    registerSalesTools(adapter);
    registerVatTools(adapter);
    registerKashMailboxTools(adapter.registerTool, issuer);
}
