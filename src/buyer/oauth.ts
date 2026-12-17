import type { Express, Request, Response } from 'express';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { shopId } from './directory.js';
import { failure, result } from './shops.js';
import { orderResult, orderTools, parseOrderRequest, readOrders, registerOrderTools, type OrderResponse } from './orders.js';
import { cartFailure, cartResult, cartTools, checkoutResult, parseCartRequest, prepareCart, registerCartTools } from './cart.js';

const issuer = 'https://kash.click/oauth/buyer';
const resource = 'https://mcp.kash.click/mcp/buyer';
const metadataPath = '/.well-known/oauth-protected-resource/mcp/buyer';
const metadataUrl = new URL(metadataPath, resource).href;
const required = { read_online_orders: readOrders, prepare_cart: prepareCart };
const scopes = Object.values(required);
export const connectionTool = 'buyer_get_connection';
const input = z.strictObject({
    shop_id: shopId.optional().describe('Optional expected shop. This never switches the connected shop.'),
    for_action: z.enum(['read_online_orders', 'prepare_cart']).optional()
        .describe('Only check whether this permission has been granted. No action will be performed.'),
});
type Input = z.infer<typeof input>;
const epoch = z.number().int().positive().max(253402300799);
const inspection = z.strictObject({
    active: z.literal(true), iss: z.literal(issuer), aud: z.literal(resource),
    client_id: z.literal('https://chatgpt.com/oauth/client.json'),
    scope: z.string().refine(value => {
        const rights = value.split(' ');
        return rights.every(scope => scopes.includes(scope)) && new Set(rights).size === rights.length;
    }),
    exp: epoch,
});
const connection = inspection.extend({
    shop_id: shopId, shop_name: z.string().min(1).max(200), city: z.string().max(160),
    authorization_expires_at: epoch,
});
type Connection = z.infer<typeof connection>;

function challenge(error: 'invalid_token' | 'insufficient_scope', scope?: string) {
    const message = error === 'invalid_token' ? 'Connect your Kash buyer account' : 'Authorize this action in Kash';
    return 'Bearer resource_metadata="' + metadataUrl + '", error="' + error + '", error_description="' + message + '"'
        + (scope ? ', scope="' + scope + '"' : '');
}

function rejected(req: Request, res: Response, reason: 'invalid_token' | 'insufficient_scope' | 'shop_mismatch', scope?: string) {
    const status = reason === 'invalid_token' ? 401 : 403;
    const prompt = reason === 'shop_mismatch' ? undefined : challenge(reason, scope);
    if (prompt) res.set('WWW-Authenticate', prompt);
    const id = req.body?.id;
    if (req.body?.method === 'tools/call' && [connectionTool, ...orderTools, ...cartTools].includes(req.body?.params?.name)
        && (typeof id === 'number' || typeof id === 'string')) {
        const message = reason === 'shop_mismatch' ? 'Cette connexion ne correspond pas à la boutique demandée.'
            : reason === 'insufficient_scope' ? 'Cette action nécessite votre autorisation dans Kash.'
            : 'Connectez votre compte client sur Kash pour continuer.';
        res.status(status).json({ jsonrpc: '2.0', id, result: {
            ...failure(message), ...(prompt && { _meta: { 'mcp/www_authenticate': [prompt] } }),
        } });
    } else res.status(status).json({ error: reason });
}

// The response is private and request-local. Never use the public feed cache,
// forward a caller's headers or follow an issuer redirect with credentials.
type OrderRequest = NonNullable<ReturnType<typeof parseOrderRequest>>;
async function postBuyer(url: URL, service: string, body: URLSearchParams, limit: number, statuses: number[]) {
    const response = await fetch(url, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(4000), cache: 'no-store',
        headers: { Authorization: 'Bearer ' + service, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body,
    });
    if (!statuses.includes(response.status) || !response.body
        || !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? '')
        || Number(response.headers.get('content-length')) > limit) {
        await response.body?.cancel();
        throw new Error('Buyer authorization unavailable');
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of response.body) {
        size += chunk.length;
        if (size > limit) throw new Error('Buyer response too large');
        chunks.push(Buffer.from(chunk));
    }
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return { status: response.status, value };
}

async function inspect(url: URL, service: string, token: string, request?: Input, order?: OrderRequest, rights?: string[]) {
    const body = new URLSearchParams({ resource, token });
    const args = order?.args.data;
    if (order && args) {
        url = new URL('/api/buyer/orders', url);
        body.set('operation', order.name);
        for (const [key, value] of Object.entries(args)) if (value !== undefined) body.set(key, String(value));
    } else if (request) {
        body.set('operation', connectionTool);
        if (request.shop_id) body.set('shop_id', request.shop_id);
        if (request.for_action) body.set('for_action', request.for_action);
    }
    const { status, value } = await postBuyer(url, service, body, order ? 128 * 1024 : 4096,
        order ? [200, 400, 401, 403, 404] : [200, 403]);
    if (status === 401) {
        z.strictObject({ error: z.literal('invalid_token') }).parse(value);
        return 'invalid_token' as const;
    }
    if (status === 403) {
        return z.strictObject({ error: z.enum(['shop_mismatch', 'insufficient_scope']) }).parse(value).error;
    }
    if (order && status !== 200) {
        const unavailable = status === 404;
        z.strictObject({ error: z.literal(unavailable ? 'order_unavailable' : 'invalid_cursor') }).parse(value);
        return { name: order.name, orderResult: failure(unavailable
            ? 'Commande indisponible. Retrouvez vos commandes dans la boutique connectée.'
            : 'Cette page est indisponible. Reprenez la consultation depuis la première page.') } satisfies OrderResponse;
    }
    if (z.strictObject({ active: z.literal(false) }).safeParse(value).success) return 'invalid_token' as const;
    const now = Math.floor(Date.now() / 1000);
    if (order && args) {
        const grant = inspection.extend({ shop_id: shopId, data: z.unknown() }).parse(value);
        if (grant.exp <= now) return 'invalid_token' as const;
        if (!grant.scope.split(' ').includes(readOrders)) return 'insufficient_scope' as const;
        if (args.shop_id && grant.shop_id !== args.shop_id) return 'shop_mismatch' as const;
        return { name: order.name, expires: grant.exp, orderResult: orderResult(grant.shop_id, grant.data, args) } satisfies OrderResponse;
    }
    if (!request) {
        const grant = inspection.parse(value);
        if (grant.exp <= now) return 'invalid_token' as const;
        if (rights?.some(scope => !grant.scope.split(' ').includes(scope))) return 'insufficient_scope' as const;
        return undefined;
    }
    const grant = connection.parse(value);
    if (grant.exp <= now || grant.authorization_expires_at < grant.exp) return 'invalid_token' as const;
    if (request.shop_id && grant.shop_id !== request.shop_id) return 'shop_mismatch' as const;
    if (request.for_action && !grant.scope.split(' ').includes(required[request.for_action])) return 'insufficient_scope' as const;
    return grant;
}

type CartRequest = NonNullable<ReturnType<typeof parseCartRequest>>;

// Only run the write after the MCP transport has accepted a valid tool call.
// PHP rechecks the bearer and account inside the cart transaction.
async function runCart(endpoint: URL, service: string, token: string, request: CartRequest) {
    const args = request.args.data;
    if (!args) return failure('Vérifiez les articles demandés.');
    const body = new URLSearchParams({ resource, token, operation: request.name });
    for (const [key, value] of Object.entries(args)) {
        if (value !== undefined) body.set(key, key === 'lines' ? JSON.stringify(value) : String(value));
    }
    const denied = (reason: 'invalid_token' | 'insufficient_scope') => ({
        ...failure('Vérifiez les autorisations de votre compte client sur Kash.'),
        _meta: { 'mcp/www_authenticate': [challenge(reason, request.rights.join(' '))] },
    });
    try {
        const { status, value } = await postBuyer(new URL('/api/buyer/cart', endpoint), service, body,
            128 * 1024, [200, 401, 403, 404, 409, 422, 429]);
        if (status === 401) {
            z.strictObject({ error: z.literal('invalid_token') }).parse(value);
            return denied('invalid_token');
        }
        if (status === 403 && z.strictObject({ error: z.literal('insufficient_scope') }).safeParse(value).success) {
            return denied('insufficient_scope');
        }
        if (status !== 200) return cartFailure(value);
        if (z.strictObject({ active: z.literal(false) }).safeParse(value).success) return denied('invalid_token');
        const grant = inspection.extend({ shop_id: shopId, data: z.unknown() }).parse(value);
        if (grant.exp <= Date.now() / 1000) return denied('invalid_token');
        if (request.rights.some(scope => !grant.scope.split(' ').includes(scope))) return denied('insufficient_scope');
        if (args.shop_id && args.shop_id !== grant.shop_id) return cartFailure({ error: 'shop_mismatch' });
        if (request.name === 'get_checkout_link') return checkoutResult(grant.shop_id, grant.data, args);
        return cartResult(grant.shop_id, grant.data, 'cart_ref' in args ? args.cart_ref : undefined);
    } catch {
        return failure('Panier momentanément indisponible. Réessayez avec les mêmes paramètres.');
    }
}

function registerConnection(server: McpServer, grant?: Connection) {
    const tool = server.registerTool(connectionTool, {
        title: 'Vérifier ma connexion Kash',
        description: 'Check the connected buyer shop, approved permissions and consent expiry. Only use this for a personal connection request. Never request email, password, code or token in chat. This does not read orders or create carts.',
        inputSchema: input.shape,
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
        // Any active buyer grant can inspect itself. Do not demand both optional permissions.
        _meta: { securitySchemes: [{ type: 'oauth2', scopes: [] }] },
    }, async args => {
        const scope = args.for_action ? required[args.for_action] : undefined;
        if (!grant || grant.exp <= Date.now() / 1000) return {
            ...failure('Connectez votre compte client sur Kash.'),
            _meta: { 'mcp/www_authenticate': [challenge('invalid_token', scope)] },
        };
        if (args.shop_id && args.shop_id !== grant.shop_id) return failure('La boutique demandée ne correspond pas à cette connexion.');
        const rights = grant.scope.split(' ');
        if (scope && !rights.includes(scope)) return {
            ...failure('Cette action nécessite votre autorisation dans Kash.'),
            _meta: { 'mcp/www_authenticate': [challenge('insufficient_scope', scope)] },
        };
        return result({
            shop_id: grant.shop_id, shop_name: grant.shop_name, city: grant.city, granted_scopes: rights,
            authorization_expires_at: new Date(grant.authorization_expires_at * 1000).toISOString(),
            manage_url: 'https://kash.click/consumer-login.php?shop_id=' + grant.shop_id,
        });
    });
    tool.inputSchema = input;
}

export function mountBuyerOAuth(app: Express, env: NodeJS.ProcessEnv = process.env) {
    const enabled = env.MCP_BUYER_OAUTH_ENABLED ?? '0';
    if (enabled === '0') return undefined;
    const service = env.MCP_BUYER_OAUTH_SERVICE_TOKEN ?? '';
    const testOrigin = env.MCP_BUYER_OAUTH_TEST_ORIGIN;
    if (enabled !== '1' || !/^kbsvc_[a-f0-9]{64}$/.test(service)
        || (testOrigin !== undefined && (env.NODE_ENV !== 'test'
            || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(testOrigin) || Number(testOrigin.split(':')[2]) > 65535))) {
        throw new Error('Invalid buyer OAuth configuration');
    }
    const endpoint = new URL('/oauth/buyer/introspect', testOrigin ?? issuer);
    app.get(metadataPath, (req, res) => {
        if (req.url.includes('?')) { res.sendStatus(400); return; }
        res.set('Access-Control-Allow-Origin', '*').set('Cache-Control', 'public, max-age=300').json({
            resource, authorization_servers: [issuer], scopes_supported: scopes,
            bearer_methods_supported: ['header'], resource_name: 'Kash.click – Achats en ligne',
        });
    });

    // Keep an introspection outage or a flood of invalid tokens from exhausting
    // all buyer slots. Cart callbacks use the same limit as the initial check.
    let pending = 0;
    let windowStart = performance.now();
    let starts = 0;
    return async (req: Request, res: Response, server: McpServer): Promise<boolean> => {
        if (Array.isArray(req.body)) {
            res.status(400).json({ error: 'invalid_request' });
            return false;
        }
        const call = req.body?.method === 'tools/call' ? req.body?.params : undefined;
        const args = call?.arguments === undefined ? {} : call.arguments;
        const parsed = call?.name === connectionTool ? input.safeParse(args) : undefined;
        const order = parseOrderRequest(call?.name, args);
        const cart = parseCartRequest(call?.name, args);
        if ((parsed && !parsed.success) || (order && !order.args.success) || (cart && (!cart.args.success
            || (typeof req.body.id !== 'string' && typeof req.body.id !== 'number')))) {
            res.status(400).json({ error: 'invalid_arguments' });
            return false;
        }
        const request = parsed?.data;
        const scope = cart ? cart.rights.join(' ') : order ? readOrders : request?.for_action ? required[request.for_action] : undefined;
        const authorization = req.get('Authorization');
        if (authorization === undefined && !parsed && !order && !cart) {
            registerConnection(server);
            registerOrderTools(server);
            registerCartTools(server);
            return true;
        }
        const token = authorization?.replace(/^Bearer +/i, '');
        if (!token || token === authorization || !/^kba_[a-f0-9]{64}$/.test(token) || req.headersDistinct.authorization?.length !== 1) {
            rejected(req, res, 'invalid_token', scope);
            return false;
        }
        delete req.headers.authorization;
        const now = performance.now();
        if (now - windowStart >= 1000) { windowStart = now; starts = 0; }
        if (pending >= 8 || starts >= 24) {
            res.set('Retry-After', '1').status(429).json({ error: 'too_many_requests' });
            return false;
        }
        pending++;
        starts++;
        try {
            const grant = await inspect(endpoint, service, token, request, order, cart?.rights);
            if (typeof grant === 'string') {
                rejected(req, res, grant, scope);
                return false;
            }
            if (cart) {
                registerCartTools(server, async name => {
                    if (name !== cart.name || res.destroyed) return failure('Requête de panier invalide.');
                    if (pending >= 8) return failure('Service occupé. Réessayez dans un instant.');
                    pending++;
                    try { return await runCart(endpoint, service, token, cart); }
                    finally { pending--; }
                });
            } else registerCartTools(server);
            if (grant && 'orderResult' in grant) {
                registerOrderTools(server, grant);
                registerConnection(server);
            } else {
                registerConnection(server, grant);
                registerOrderTools(server);
            }
            return true;
        } finally {
            pending--;
        }
    };
}
