import { createHash } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z, ZodTypeAny } from 'zod';
import { get } from '../support/http.js';
import { t } from '../i18n/index.js';
import { type Ctx, resolveAuth } from '../context.js';
import { getKashOAuthWorker } from '../support/kashOAuthWorker.js';
import { optionalDeliveryMethod } from '../schemas.js';

/** Util pour typer un handler depuis un "shape" */
type InferFromShape<S extends Record<string, ZodTypeAny>> = z.infer<z.ZodObject<S>>;

/** Entrées communes à toutes les listes */
const CommonShape = {
    cursor: z.string().min(1).max(2048).optional().describe('Only pass nextCursor returned by this JSON list. Keep the same filters.'),
    format: z.enum(['json', 'csv', 'html']).default('json').describe("Response format: 'json' (default), 'csv', or 'html'"),
} satisfies Record<string, ZodTypeAny>;

const getOrderShape = {
    order_id: z.number().int().describe('Unique numeric order ID'),
} satisfies Record<string, ZodTypeAny>;

const getOrdersShape = {
    cursor: z.string().min(1).max(96).optional().describe('Use nextCursor from the preceding page with identical dates and filters.'),
    validatedOrders: z.boolean().describe('true to fetch validated orders, false for pending/quotes'),
    from_date_ISO8601: z.string().datetime({ offset: true }).describe('Start of date range in ISO 8601 with Z or a UTC offset (e.g. 2024-01-01T00:00:00+01:00)'),
    to_date_ISO8601: z.string().datetime({ offset: true }).describe('End of date range in ISO 8601 with Z or a UTC offset (e.g. 2024-01-31T23:59:59+01:00)'),
    filterDeliveryMethod: optionalDeliveryMethod,
} satisfies Record<string, ZodTypeAny>;

type CommonArgs = InferFromShape<typeof CommonShape>;
type getOrderArgs = InferFromShape<typeof getOrderShape>;
type getOrdersArgs = InferFromShape<typeof getOrdersShape>;
function safeStringify(value: any, space = 2, maxLen = 4000) {
    try {
        const cache = new WeakSet();
        const s = JSON.stringify(
            value,
            (k, v) => {
                if (typeof v === 'bigint') return v.toString(); // éviter l’erreur BigInt
                if (typeof v === 'object' && v !== null) {
                    if (cache.has(v)) return '[Circular]';
                    cache.add(v);
                }
                return v;
            },
            space
        );
        return s.length > maxLen ? s.slice(0, maxLen) + '…(truncated)' : s;
    } catch (e) {
        return `[unstringifiable: ${(e as Error).message}]`;
    }
}
// Legacy workers without server-side paging return one bounded snapshot. Refuse to
// splice a changed export into an earlier page, even if its length is unchanged.
export function snapshotPage(data: unknown, cursor?: string) {
    if (!Array.isArray(data)) {
        if (cursor) throw new Error('Invalid list cursor.');
        return data;
    }
    if (!cursor && data.length <= 1000) return data;
    const digest = createHash('sha256').update(JSON.stringify(data)).digest('base64url');
    const offset = cursor ? Number(cursor.split('.')[1]) : 0;
    if (cursor && (!Number.isSafeInteger(offset) || offset <= 0 || offset >= data.length
        || cursor !== 'snapshot.' + offset + '.' + digest)) throw new Error('List changed or invalid cursor. Restart this list.');
    const end = offset + 1000;
    const page = data.slice(offset, end);
    return end >= data.length ? page : { data: page, partial: true, nextCursor: 'snapshot.' + end + '.' + digest };
}

function structData(data: any) {
    const light = data;
    const maxLength = 40000;
    const preview =
        typeof light === 'string'
            ? (light.length > maxLength ? light.slice(0, maxLength) + '…(truncated)' : light)
            : safeStringify(light, 2, maxLength);   // <-- aperçu court et “safe”
    const wrapped =
        Array.isArray(data)
            ? { data: data }
            : data && typeof data === 'object'
                ? data
                : { data: data };
    return {
        content: [{ type: 'text', text: data?.partial === true ? 'Partial list. Pass structuredContent.nextCursor as cursor.\n' + preview : preview }],
        structuredContent: wrapped,
    };
}
/** Fabrique un tool "liste" minimaliste */
function registerSimple(
    server: McpServer | any,
    toolName: string,
    path: string,
    title: string,
    entityLabel: string
) {
    server.registerTool(
        toolName,
        {
            title: entityLabel,
            description: title,
            inputSchema: CommonShape, // ZodRawShape,
            annotations: { readOnlyHint: true }
        },
        async ({ format, cursor }: CommonArgs, ctx: Ctx) => {
            try {
                // The old courier export is OAuth-only. Never put a managed key in its URL.
                const couriers = toolName === 'data_list_delivery_men' && !getKashOAuthWorker();
                const { shopId, apiKey } = resolveAuth(undefined, ctx, couriers ? process.env.KASH_PARTNER_API_KEY || undefined : undefined);
                if (couriers && (format !== 'json' || !/^kash_[a-f0-9]{64}$/.test(apiKey))) {
                    return { isError: true, content: [{ type: 'text', text: 'Use JSON and a managed key with settings.read to list couriers over STDIO.' }] };
                }
                const local = cursor?.startsWith('snapshot.') ? cursor : undefined;
                const data = await get(path, {
                    idboutique: shopId, key: apiKey, format, cursor: local ? undefined : cursor,
                    ...(toolName === 'data_list_products' && format === 'json' ? { includeStockDetails: 1 } : {}),
                });

                return structData(snapshotPage(data, local));
            } catch (e) {
                if (getKashOAuthWorker()) throw e;
                if (toolName === 'data_list_delivery_men') return {
                    isError: true, content: [{ type: 'text', text: 'Check the shop, managed key and settings.read permission to list couriers.' }],
                };
                process.stderr.write(`[caisse][tool:${toolName}][error]\n`);
                process.stderr.write(`[caisse][tool:${toolName}][error] ${(e as Error).message}\n`);
                // renvoyer un message "propre" plutôt que laisser l’exception devenir un 424
                return {
                    content: [{ type: 'text', text: `Erreur pendant la préparation de la réponse: ${(e as Error).message}` }],
                    isError: true,
                };
            }
        }
    );
}

export function registerDeliveryMethodsTool(server: McpServer | any) {
    registerSimple(
        server,
        'data_list_delivery_methods',
        '/workers/getLivraisons.php',
        t('tools.data.list.delivery_methods.description'),
        t('tools.data.list.delivery_methods.title'),
    );
}

export function registerDataTools(server: McpServer | any) {
    //  Garde les mêmes endpoints que ton backend PHP
    // Noms de tools avec UNDERSCORE (comme vus dans tes logs) t('tools.order_create.title')
    registerSimple(server, 'data_list_products', '/workers/getPlus.php', t('tools.data.list.products.description'), t('tools.data.list.products.title'));
    registerSimple(server, 'data_list_departments', '/workers/getDepartments.php', t('tools.data.list.departments.description'), t('tools.data.list.departments.title'));
    registerSimple(server, 'data_list_department_groups', '/workers/getDepartmentGroups.php', t('tools.data.list.department_groups.description'), t('tools.data.list.department_groups.title'));
    registerSimple(server, 'data_list_clients', '/workers/getClients.php', t('tools.data.list.clients.description'), t('tools.data.list.clients.title'));
    registerSimple(server, 'data_list_variations', '/workers/getDeclinaisons.php', t('tools.data.list.variations.description'), t('tools.data.list.variations.title'));
    registerSimple(server, 'data_list_delivery_men', '/workers/getLivreurs.php', t('tools.data.list.delivery_men.description'), t('tools.data.list.delivery_men.title'));
    registerSimple(server, 'data_list_payments_modes', '/workers/getPaymentModes.php', t('tools.data.list.payments.description'), t('tools.data.list.payments.title'));
    registerSimple(server, 'data_list_cashboxes', '/workers/getCashbox.php', t('tools.data.list.cashboxes.description'), t('tools.data.list.cashboxes.title'));
    registerSimple(server, 'data_list_delivery_zones', '/workers/getDeliveryZones.php', t('tools.data.list.delivery_zones.description'), t('tools.data.list.delivery_zones.title'));
    registerSimple(server, 'data_list_relay_points', '/workers/getRelayDeposit.php', t('tools.data.list.relay_points.description'), t('tools.data.list.relay_points.title'));
    registerSimple(server, 'data_list_discounts', '/workers/getDiscounts.php', t('tools.data.list.discounts.description'), t('tools.data.list.discounts.title'));
    registerSimple(server, 'data_list_users', '/workers/getUsers.php', t('tools.data.list.users.description'), t('tools.data.list.users.title'));
    registerSimple(server, 'data_list_tables', '/workers/getTables.php', t('tools.data.list.tables.description'), t('tools.data.list.tables.title'));
    registerSimple(server, 'data_list_vats', '/workers/getVATs.php', t('tools.data.list.vats.description'), t('tools.data.list.vats.title'));
    registerSimple(server, 'data_list_pending_orders', '/workers/getPending.php', t('tools.data.list.pending_orders.description'), t('tools.data.list.pending_orders.title'),);

    server.registerTool(
        'data_list_orders',
        {
            title: t('tools.data.list.orders.title'),
            description: t('tools.data.list.orders.description'),
            inputSchema: getOrdersShape, // ZodRawShape,
            annotations: { readOnlyHint: true }
        },
        async ({ validatedOrders, from_date_ISO8601, to_date_ISO8601, filterDeliveryMethod, cursor }: getOrdersArgs, ctx: Ctx) => {
            const { shopId, apiKey } = resolveAuth(undefined, ctx);
            const data = await get('/workers/getOrders.php', { idboutique: shopId, key: apiKey, validatedOrders, from_date_ISO8601, to_date_ISO8601, filterDeliveryMethod, cursor });

            return structData(data);
            //return { content, structuredContent: isText ? undefined : data };
        }
    );

    server.registerTool(
        'order_detail',
        {
            title: t('tools.order.detail.title'),
            description: t('tools.order.detail.description'),
            inputSchema: getOrderShape, // ZodRawShape,
            annotations: { readOnlyHint: true }
        },
        async ({ order_id }: getOrderArgs, ctx: Ctx) => {
            const { shopId, apiKey } = resolveAuth(undefined, ctx);
            const data = await get('/workers/getOrder.php', { idboutique: shopId, key: apiKey, order_id });

            return structData(data);
            //return { content, structuredContent: isText ? undefined : data };
        }
    );


    // je pourrais ajouter getReport : obtenir les rapports de vente et getOrders : liste des commandes








}
