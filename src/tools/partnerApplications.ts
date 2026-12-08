import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
    definePartnerTool, partnerCursor, partnerIdempotencyKey, partnerPagination, partnerPaging, type PartnerConnection,
} from '../support/partnerDomainTools.js';
import { salesSummaryTotals } from './partnerReads.js';

const shopIdPattern = /^[1-9][0-9]{0,18}$/;
const id = z.string().regex(shopIdPattern);
const numericId = z.number().int().positive().safe();
const externalId = z.string().min(1).refine(
    (value) => Buffer.byteLength(value, 'utf8') <= 255 && !/[\p{Cc}]|^\p{Z}|\p{Z}$/u.test(value),
    'Use a case-sensitive reference of up to 255 UTF-8 bytes without control characters or leading/trailing spaces.',
);
const quantity = z.union([
    z.number().int().min(1).max(9999),
    z.string().regex(/^(?:[1-9][0-9]{0,3}(?:\.[0-9]{1,3})?|0\.(?!0{1,3}$)[0-9]{1,3})$/),
]);
const environment = z.enum(['test', 'production']);
const orderState = z.enum(['open', 'quote', 'validated', 'paid', 'cancelled', 'unconfirmed', 'unavailable']);
const subscriptionId = z.string().regex(/^[a-f0-9]{32}$/);
const webhookEvents = ['order.validated', 'order.cancelled', 'order.ready', 'order.paid'] as const;
const orderIdentity = { external_id: externalId };
const draft = z.object({
    ...orderIdentity,
    id: id.nullable(),
    state: orderState,
    preparation_status: z.enum(['pending', 'in_preparation', 'ready', 'sent', 'unknown']).optional(),
    archived: z.boolean().optional(),
});
const event = z.object({
    id: z.string().regex(/^[a-f0-9]{64}$/),
    type: z.enum(['order.created', ...webhookEvents]),
    sequence: z.string().regex(/^[1-9][0-9]*$/),
    occurred_at: z.string().datetime({ offset: true }),
    data: z.object({
        ...orderIdentity,
        id,
        state: z.enum(['open', 'validated', 'cancelled', 'paid']).optional(),
        preparation_status: z.literal('ready').optional(),
    }),
});
const subscription = z.object({
    id: subscriptionId,
    url: z.string().url(),
    environment,
    events: z.array(z.enum(webhookEvents)),
    active: z.boolean(),
    last_delivery_status: z.enum(['delivered', 'simulated', 'retrying', 'failed']).nullable(),
    failed_deliveries: z.number().int().nonnegative(),
});
const webhookUrl = z.string().url().max(512).refine((value) => {
    if (!value.startsWith('https://') || /[\u0000-\u0020\u007f\\?#]/.test(value)) return false;
    const url = URL.parse(value);
    return url !== null && !url.port && !url.username && !url.password;
}, 'Use HTTPS on port 443 with the registered OAuth callback host and a receiver path.');
const product = z.object({
    id: numericId,
    department_id: z.number().int().nonnegative(),
    vat_id: z.number().int(),
    unit_id: z.number().int(),
    name: z.string(),
    short_name: z.string(),
    barcode: z.string(),
    price: z.string(),
    stock_quantity: z.string(),
    currency: z.string(),
    unavailable: z.boolean(),
    shop_hidden: z.boolean(),
});
const draftRead = ['orders.drafts.read'];
const subscribe = ['orders.drafts.events.subscribe'];
const strict = { strict: true };
const write = { strict: true, mutation: true };

const tools = [
    definePartnerTool('partner_list_products', 'List partner catalog products',
        'Read the products shared with this application. Keep the same filters when resuming from next_cursor.',
        ['catalog.read'],
        {
            ...partnerPaging,
            id: z.union([id, numericId]).optional(),
            department_id: z.union([z.literal('0'), id, z.number().int().nonnegative().safe()]).optional(),
        },
        { data: z.array(product).max(200), pagination: partnerPagination },
        ({ id, department_id, ...page }) => ({ path: '/products', query: { id, department_id }, page }), strict),
    definePartnerTool('partner_get_sales_summary', 'Read consented sales totals',
        'Read aggregate sales for the period selected during consent. The disclosure expires ten minutes after consent.',
        ['sales.summary.read'], {},
        { data: salesSummaryTotals.extend({ measured_at: z.string(), environment }) },
        () => ({ path: '/reports/sales-summary' }), strict),
    definePartnerTool('partner_create_draft_order', 'Create a partner draft order',
        'Create an open order with catalog prices for the merchant to validate. Save the reference, original lines and idempotency key before retrying.',
        ['orders.drafts.create'],
        {
            external_id: externalId,
            items: z.array(z.object({ product_id: z.union([id, numericId]), quantity }).strict()).min(1).max(50),
            idempotency_key: partnerIdempotencyKey,
        },
        { data: z.object({ ...orderIdentity, id, state: z.literal('open') }), replayed: z.boolean() },
        ({ idempotency_key, ...body }) => ({
            path: '/orders/drafts', body, idempotencyKey: idempotency_key, captureReplay: true,
        }), write),
    definePartnerTool('partner_list_draft_orders', 'List partner draft orders',
        'List this application’s orders. Keep the same state filter and continue until next_cursor is null, even after an empty page.',
        draftRead, { ...partnerPaging, limit: z.number().int().min(1).max(50).optional(), state: orderState.optional() },
        { data: z.array(draft).max(50), pagination: partnerPagination },
        ({ state, ...page }) => ({ path: '/orders/drafts', query: { state }, page }), strict),
    definePartnerTool('partner_get_draft_order', 'Get a partner draft order by Kash ID',
        'Get the state of an order belonging to this application by its Kash ID.',
        draftRead, { id }, { data: draft }, ({ id }) => ({ path: '/orders/drafts/' + id }), strict),
    definePartnerTool('partner_find_draft_order', 'Find a partner draft order by external reference',
        'Get the state of an order belonging to this application by its case-sensitive external reference.',
        draftRead, { external_id: externalId }, { data: draft },
        ({ external_id }) => ({ path: '/orders/drafts/by-external-reference', query: { external_id } }), strict),
    definePartnerTool('partner_list_draft_order_changes', 'Read the partner order changes journal',
        'Call without a cursor before listing orders to get a checkpoint. Save next_cursor after processing each page and continue while has_more is true.',
        draftRead, partnerPaging,
        { data: z.array(event).max(200), pagination: z.object({ next_cursor: partnerCursor, has_more: z.boolean() }) },
        (page) => ({ path: '/orders/drafts/changes', page }), strict),
    definePartnerTool('partner_list_order_webhook_subscriptions', 'List partner order webhook subscriptions',
        'Get the active subscription and delivery status for this OAuth connection.',
        subscribe, {}, { data: z.array(subscription).max(1) }, () => ({ path: '/webhook-subscriptions' }), strict),
    definePartnerTool('partner_subscribe_order_webhooks', 'Subscribe to partner order webhooks',
        'Send new validated, cancelled, ready and paid events to the approved HTTPS receiver. TEST simulates delivery. Obtain authorization for the URL before setting confirm to true. Retrieve the signing secret from the HTTP API in your application backend.',
        subscribe, { url: webhookUrl, confirm: z.literal(true) }, { data: subscription },
        ({ url }) => ({ path: '/webhook-subscriptions', body: { url } }), write),
    definePartnerTool('partner_unsubscribe_order_webhooks', 'Disable a partner order webhook subscription',
        'Stop future deliveries for this subscription. Set confirm to true after authorization to disable it.',
        subscribe, { id: subscriptionId, confirm: z.literal(true) }, { data: z.object({ id: subscriptionId, active: z.literal(false) }) },
        ({ id }) => ({ path: '/webhook-subscriptions/' + id, method: 'DELETE' }), write),
];

export const partnerApplicationScopes = [...new Set(tools.flatMap((tool) => tool.scopes))];

export function partnerApplicationToolScopes(name: string): readonly string[] {
    return tools.find((tool) => tool.name === name)?.scopes ?? [];
}

export function registerHostedPartnerApplicationTools(
    server: McpServer,
    { issuer, serviceToken, grant, challenge }: {
        issuer: string;
        serviceToken: string;
        grant?: { scopes: ReadonlySet<string>; tokenRef: string; shopId?: string; environment: 'test' | 'production' };
        challenge(scopes: string[], error?: string): string;
    },
): void {
    for (const tool of tools) {
        tool.register(server, () => {
            const missing = tool.scopes.filter((scope) => !grant?.scopes.has(scope));
            const authenticationError = !grant?.shopId ? 'invalid_token' : missing.length ? 'insufficient_scope' : undefined;
            if (!grant?.shopId || authenticationError) {
                const failure = applicationFailure(grant?.shopId ? 403 : 401, undefined);
                return {
                    ...failure,
                    _meta: { ...failure._meta, 'mcp/www_authenticate': [challenge([...tool.scopes], authenticationError)] },
                };
            }
            return {
                base: issuer,
                shopId: grant.shopId,
                headers: {
                    Authorization: 'Bearer ' + serviceToken,
                    'X-Kash-Mcp-Token-Ref': 'partner-' + grant.environment + ':' + grant.tokenRef,
                },
                onFailure: applicationFailure,
            };
        }, true, 'The Kash partner service is temporarily unavailable.');
    }
}

const failureMessages: Readonly<Record<string, string>> = {
    invalid_credentials: 'Obtain a fresh access token for this partner application and reconnect MCP.',
    insufficient_scope: 'Check the shop ID and have the merchant grant the permission required by this tool.',
    invalid_cursor: 'Use a cursor for this operation, connection and set of filters.',
    cursor_expired: 'Take a new checkpoint and reread the draft order list.',
    sales_share_expired: 'Request new consent for this sales period.',
    draft_idempotency_conflict: 'Retry using the original reference, key and lines.',
    draft_outcome_unknown: 'Check this reference before attempting to create another order.',
    webhook_already_subscribed: 'Disable the active subscription before changing its URL.',
    invalid_webhook_url: 'Use HTTPS on port 443 and the same public host as the registered OAuth callback.',
};
const defaultFailures: Readonly<Record<number, readonly [string, string]>> = {
    400: ['invalid_arguments', 'Kash rejected the request arguments.'],
    401: ['invalid_credentials', failureMessages.invalid_credentials],
    403: ['insufficient_scope', failureMessages.insufficient_scope],
    404: ['not_found', 'Kash could not find this resource for the connection.'],
    409: ['conflict', 'Kash could not complete the request in its current state.'],
    410: ['expired', 'The requested Kash resource has expired.'],
    422: ['invalid_arguments', 'Kash could not process the requested references or settings.'],
    429: ['rate_limited', 'Kash is receiving too many requests. Retry later.'],
};
const publicErrorCodes = new Set([
    ...Object.keys(failureMessages),
    'idempotency_key_required', 'invalid_draft', 'invalid_draft_items', 'invalid_draft_products',
    'invalid_external_reference', 'invalid_parameter', 'not_found', 'order_not_found',
    'sale_quota_reached', 'service_unavailable', 'shop_closed', 'subscription_not_found',
]);

function applicationFailure(status: number, code: unknown) {
    const [fallbackCode, fallbackMessage] = defaultFailures[status]
        ?? ['unavailable', 'The Kash partner service is temporarily unavailable.'];
    const publicCode = typeof code === 'string' && publicErrorCodes.has(code) ? code : fallbackCode;
    const message = Object.hasOwn(failureMessages, publicCode) ? failureMessages[publicCode] : fallbackMessage;
    return {
        isError: true as const,
        content: [{ type: 'text' as const, text: publicCode + ' — ' + message }],
        _meta: { 'kash.click/error': { code: publicCode, message } },
    };
}

export function registerPartnerApplicationTools(server: McpServer): void {
    const accessToken = process.env.KASH_PARTNER_OAUTH_ACCESS_TOKEN;
    const shopId = process.env.KASH_PARTNER_OAUTH_SHOP_ID;
    const issuer = URL.parse(process.env.KASH_PARTNER_OAUTH_ISSUER ?? 'https://kash.click');
    const loopback = issuer && ['localhost', '127.0.0.1', '[::1]'].includes(issuer.hostname);
    if (!accessToken || !/^(?:kptest_|kpprod_)[a-f0-9]{80}$/.test(accessToken) || !shopId || !shopIdPattern.test(shopId)) {
        throw new Error('Configure KASH_PARTNER_OAUTH_ACCESS_TOKEN and KASH_PARTNER_OAUTH_SHOP_ID from the same partner OAuth token response.');
    }
    if (!issuer || issuer.username || issuer.password || issuer.pathname !== '/' || issuer.search || issuer.hash
        || (issuer.protocol !== 'https:' && !(loopback && issuer.protocol === 'http:'))) {
        throw new Error('KASH_PARTNER_OAUTH_ISSUER must be the Kash HTTPS origin.');
    }
    const connection: PartnerConnection = {
        base: issuer.origin, shopId, headers: { Authorization: 'Bearer ' + accessToken }, onFailure: applicationFailure,
    };
    for (const tool of tools) tool.register(server, () => connection, true, 'The Kash partner service is temporarily unavailable.');
}
