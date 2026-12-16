import express, { type Express, type Request, type Response } from 'express';
import { toNodeHandler, toWebRequest } from '@modelcontextprotocol/node';
import { createMcpHandler, isLegacyRequest, isSpecType, Server } from '@modelcontextprotocol/server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isJSONRPCRequest, isJSONRPCResultResponse, ListToolsResultSchema, type JSONRPCMessage, type RequestId } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { asyncOperationScopes, registerOAuthAsyncOperationTools } from '../tools/asyncOperations.js';
import { registerOAuthCartQuoteTool } from '../tools/cartQuote.js';
import { registerOAuthDiscountVoucherTools } from '../tools/discountVouchers.js';
import { registerOAuthLoyaltyGiftCardTools } from '../tools/loyaltyGiftCards.js';
import { partnerApplicationScopes, partnerApplicationToolScopes, registerHostedPartnerApplicationTools } from '../tools/partnerApplications.js';
import { registerOAuthPartnerReadTools } from '../tools/partnerReads.js';
import { registerOAuthStockTools } from '../tools/stock.js';
import { kashOAuthScopes, kashOAuthToolScopes, kashProductScope, registerKashOAuthWorkerTools, type KashOAuthGrant } from './kashOAuthTools.js';
import { callPartnerRead, KashReadError } from './partnerReadTransport.js';

// A 1 MiB CSV needs about 1.34 MiB in Base64, plus the JSON-RPC envelope.
const mcpRequestBodyLimit = 1536 * 1024;
// OAuth orders allow 150 items with six fields and five variation IDs per item.
const maxToolInputElements = 2048;

const serverInfo = { name: 'kash-catalog', version: '1.0.0' };
const claudeClientId = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
const discoveryMethods = new Set(['initialize', 'notifications/initialized', 'tools/list', 'ping']);
const introspectionResponse = z.discriminatedUnion('active', [
    z.object({ active: z.literal(false) }),
    z.object({
        active: z.literal(true),
        client_id: z.string().optional(),
        iss: z.string(),
        aud: z.string(),
        scope: z.string(),
        exp: z.number().int(),
        token_ref: z.string().regex(/^[a-f0-9]{64}$/),
        shop_id: z.union([
            z.string().regex(/^[1-9][0-9]{0,18}$/),
            z.number().int().positive().safe().transform(String),
        ]).optional(),
    }),
]);
const product = z.object({
    id: z.string(), title: z.string(), price: z.string(),
    barcode: z.string().optional(), stock: z.string().nullable().optional(), buyingPrice: z.string().optional(),
});
const catalogResponse = z.object({
    items: z.array(product).max(50),
    nextCursor: z.string().nullable(),
});
const partnerCatalogPage = z.object({
    data: z.array(z.object({
        id: z.number().int().positive().safe(), name: z.string(), short_name: z.string(), price: z.string(),
        barcode: z.string().optional(), stock_quantity: z.string().nullable().optional(), buying_price: z.string().optional(),
    })).max(50),
    pagination: z.object({ next_cursor: z.string().nullable() }),
});

function logCatalogFailure(upstream: 'partner' | 'oauth', error: unknown): void {
    const reason = error instanceof KashReadError ? `status ${error.status}`
        : error instanceof z.ZodError ? 'invalid response schema'
        : error instanceof SyntaxError ? 'invalid JSON response'
        : 'request failed';
    console.warn(`Kash MCP catalog: ${upstream} read failed (${reason})`);
}

function parseBearer(auth: string | undefined, partner: boolean): string | undefined {
    const token = auth?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) return;
    if (partner) return /^kmp_(?:test|prod)_[a-f0-9]{80}$/.test(token) ? token : undefined;
    if (/^[a-f0-9]{80}$/i.test(token) || /^mcp2_[a-f0-9]{80}$/.test(token)) return token;
}

function requestedScopes(messages: unknown[], partner: boolean): string[] {
    const scopes = new Set<string>();
    for (const message of messages) {
        const call = message as { method?: unknown; params?: { name?: unknown; arguments?: unknown } } | null;
        if (call?.method !== 'tools/call' || typeof call.params?.name !== 'string') continue;
        if (partner) {
            for (const scope of partnerApplicationToolScopes(call.params.name)) scopes.add(scope);
            continue;
        }
        for (const scope of kashOAuthToolScopes(call.params.name, call.params.arguments)) scopes.add(scope);
        for (const scope of asyncOperationScopes(call.params.name, call.params.arguments)) scopes.add(scope);
    }
    return [...scopes];
}

function httpsUrl(value: string): URL {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
        throw new Error('Invalid Kash OAuth URL');
    }
    return url;
}

function withSecuritySchemes<Tool extends { _meta?: Record<string, unknown> }>(tool: Tool): Tool {
    const schemes = tool._meta?.securitySchemes;
    return Array.isArray(schemes) ? { ...tool, securitySchemes: schemes } : tool;
}

class KashMcpLegacyTransport extends StreamableHTTPServerTransport {
    constructor(private readonly listRequestIds: ReadonlySet<RequestId>) {
        super({
            sessionIdGenerator: undefined,
            enableJsonResponse: true,
            maxRequestBodySize: mcpRequestBodyLimit,
        });
    }

    override send(message: JSONRPCMessage, options?: { relatedRequestId?: RequestId }): Promise<void> {
        if (this.listRequestIds.size && isJSONRPCResultResponse(message) && this.listRequestIds.has(message.id)) {
            const list = ListToolsResultSchema.safeParse(message.result);
            if (list.success) {
                return super.send({
                    ...message,
                    result: { ...message.result, tools: list.data.tools.map(withSecuritySchemes) },
                }, options);
            }
        }
        return super.send(message, options);
    }
}

async function serveModernMcp(tools: McpServer, req: Request, res: Response): Promise<void> {
    // Share the existing tool registry and validators with the legacy HTTP transport.
    async function callRegistry<T>(run: (client: Client) => Promise<T>): Promise<T> {
        const client = new Client({ name: 'kash-tool-registry', version: '1.0.0' });
        const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
        try {
            await tools.connect(serverTransport);
            await client.connect(clientTransport);
            return await run(client);
        } finally {
            await client.close();
            await tools.close();
        }
    }

    const handler = createMcpHandler(() => {
        const server = new Server(serverInfo, { capabilities: { tools: {} } });
        server.setRequestHandler('tools/list', async ({ params }) => {
            const result: unknown = await callRegistry(client => client.listTools({ cursor: params?.cursor }));
            if (!isSpecType.ListToolsResult(result)) throw new Error('Invalid Kash tool list');
            return { ...result, tools: result.tools.map(withSecuritySchemes) };
        });
        server.setRequestHandler('tools/call', async ({ params }) => {
            const result: unknown = await callRegistry(client => client.callTool({
                name: params.name,
                arguments: params.arguments,
            }));
            if (!isSpecType.CallToolResult(result) || !result.content) throw new Error('Invalid Kash tool result');
            return { ...result, content: result.content };
        });
        return server;
    }, { legacy: 'reject', maxRequestBodySize: mcpRequestBodyLimit });
    try {
        await toNodeHandler(handler)(req, res, req.body);
    } finally {
        await handler.close();
    }
}

export function mountKashOAuthMcp(app: Express): void {
    const issuerUrl = httpsUrl(process.env.MCP_KASH_OAUTH_ISSUER || 'https://kash.click');
    const issuer = issuerUrl.origin;
    const resource = httpsUrl(process.env.MCP_KASH_OAUTH_RESOURCE || 'https://mcp.kash.click/mcp');
    const serviceToken = process.env.MCP_KASH_OAUTH_SERVICE_TOKEN ?? '';
    if (issuerUrl.pathname !== '/' || resource.pathname !== '/mcp' || (serviceToken && !/^[A-Za-z0-9_-]{43,128}$/.test(serviceToken))) {
        throw new Error('Invalid Kash MCP OAuth configuration');
    }
    const metadataPath = '/.well-known/oauth-protected-resource';
    const acceptedOrigins = new Set([
        resource.origin,
        ...(process.env.MCP_KASH_OAUTH_ALLOWED_ORIGINS ?? '').split(',').map((value) => value.trim()).filter(Boolean),
    ]);
    async function callKash(path: string, body: Record<string, string>): Promise<globalThis.Response> {
        return fetch(new URL(path, issuer), {
            method: 'POST',
            headers: {
                Authorization: 'Bearer ' + serviceToken,
                'Content-Type': 'application/x-www-form-urlencoded',
                Accept: 'application/json',
            },
            body: new URLSearchParams(body),
            signal: AbortSignal.timeout(8000),
            redirect: 'error',
        });
    }

    async function serve(req: Request, res: Response, path: string, partner: boolean): Promise<void> {
        const resourceId = resource.origin + path;
        const challenge = (scopes: string[], error?: string) => 'Bearer resource_metadata="' + resource.origin + metadataPath + path + '"'
            + (scopes.length ? ', scope="' + scopes.join(' ') + '"' : '')
            + (error ? ', error="' + error + '", error_description="Authorize access to Kash to continue"' : '');
        function reject(status: number, scopes: string[], error?: string): void {
            res.set('WWW-Authenticate', challenge(scopes, error)).status(status).json({ error: error ?? 'unauthorized' });
        }
        if (!serviceToken) {
            res.status(503).json({ error: 'temporarily_unavailable' });
            return;
        }
        const origin = req.get('Origin');
        if (origin && !acceptedOrigins.has(origin)) {
            res.status(403).json({ error: 'origin_not_allowed' });
            return;
        }
        const request = await toWebRequest(req, req.body, { maxRequestBodySize: mcpRequestBodyLimit });
        const modern = !(await isLegacyRequest(request, req.body));
        const messages: unknown[] = Array.isArray(req.body) ? req.body : [req.body];
        const protectedRequest = messages.some((message) => {
            const method = (message as { method?: unknown } | null)?.method;
            return typeof method === 'string' && !discoveryMethods.has(method)
                && !(modern && method === 'server/discover');
        });
        const scopes = requestedScopes(messages, partner);
        const auth = req.get('Authorization');
        let grant: KashOAuthGrant | undefined;
        let partnerEnvironment: 'test' | 'production' | undefined;
        if (protectedRequest || auth) {
            const token = parseBearer(auth, partner);
            if (!token) {
                reject(401, scopes, auth ? 'invalid_token' : undefined);
                return;
            }
            if (partner) partnerEnvironment = token.startsWith('kmp_test_') ? 'test' : 'production';
            const introspect = partnerEnvironment === 'production' ? '/oauth/partner/production/introspect'
                : partnerEnvironment === 'test' ? '/oauth/partner/introspect' : '/oauth/introspect';
            const check = await callKash(introspect, { token });
            if (!check.ok) throw new Error('Kash introspection unavailable');
            const authResult = introspectionResponse.parse(await check.json());
            if (!authResult.active || authResult.iss !== issuer || authResult.aud !== resourceId
                || authResult.exp <= Math.floor(Date.now() / 1000) || (partner && !authResult.shop_id)) {
                reject(401, scopes, 'invalid_token');
                return;
            }
            const granted = new Set(authResult.scope.split(/\s+/));
            // Use the issuer's client identity. ChatGPT handles scope challenges in the tool result.
            if (!partner && authResult.client_id === claudeClientId && scopes.some(scope => !granted.has(scope))) {
                reject(403, scopes, 'insufficient_scope');
                return;
            }
            const message = req.body as { method?: unknown; params?: { name?: unknown } } | null;
            if (!partner && !token.startsWith('mcp2_') && message?.method === 'tools/call' && message.params?.name === 'data_list_products'
                && !granted.has(kashProductScope)) {
                reject(403, scopes, 'insufficient_scope');
                return;
            }
            grant = { scopes: granted, tokenRef: authResult.token_ref, shopId: authResult.shop_id };
        }

        const server = new McpServer(partner ? { ...serverInfo, name: 'kash-partner-application' } : serverInfo, { maxToolInputElements });
        if (partner) {
            registerHostedPartnerApplicationTools(server, {
                issuer, serviceToken, challenge, grant: grant && partnerEnvironment ? { ...grant, environment: partnerEnvironment } : undefined,
            });
        } else {
            registerMerchantTools(server, grant, challenge);
        }
        if (modern) {
            await serveModernMcp(server, req, res);
            return;
        }
        const listRequestIds = new Set<RequestId>();
        for (const message of messages) {
            if (isJSONRPCRequest(message) && message.method === 'tools/list') listRequestIds.add(message.id);
        }
        const transport = new KashMcpLegacyTransport(listRequestIds);
        await server.connect(transport);
        res.once('close', () => { void server.close().catch(() => {}); });
        await transport.handleRequest(req, res, req.body);
    }

    function registerMerchantTools(server: McpServer, grant: KashOAuthGrant | undefined, challenge: (scopes: string[], error?: string) => string): void {
        const securitySchemes = [{ type: 'oauth2', scopes: [kashProductScope] }];
        server.registerTool('data_list_products', {
            title: 'List Kash products',
            description: 'List products, selling prices and, when available, barcodes, stock and buying prices. Use nextCursor to request the next page or plu_get for an exact barcode or ID.',
            inputSchema: {
                limit: z.number().int().min(1).max(50).optional(),
                cursor: z.string().regex(/^[1-9][0-9]{0,18}$/).optional(),
            },
            outputSchema: catalogResponse.shape,
            annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
            _meta: { securitySchemes },
        }, async ({ limit = 25, cursor = '0' }) => {
            const reconnect = () => ({
                isError: true as const,
                content: [{ type: 'text' as const, text: 'Reconnect your Kash account to read the catalog.' }],
                _meta: { 'mcp/www_authenticate': [challenge([kashProductScope], 'invalid_token')] },
            });
            if (!grant) return reconnect();
            if (!grant.scopes.has(kashProductScope)) {
                return {
                    isError: true,
                    content: [{ type: 'text', text: 'Authorize access to the Kash catalog.' }],
                    _meta: { 'mcp/www_authenticate': [challenge([kashProductScope], 'insufficient_scope')] },
                };
            }
            let upstream: 'partner' | 'oauth' = 'partner';
            try {
                if (grant.shopId) {
                    try {
                        const query = new URLSearchParams({ limit: String(limit) });
                        if (cursor !== '0') query.set('after_id', cursor);
                        const raw = await callPartnerRead(issuer, grant.shopId, { path: '/products', query }, (url) => fetch(url, {
                            method: 'GET',
                            headers: { Authorization: 'Bearer ' + serviceToken, 'X-Kash-Mcp-Token-Ref': grant.tokenRef, Accept: 'application/json' },
                            signal: AbortSignal.timeout(8000), redirect: 'error',
                        }));
                        const page = partnerCatalogPage.parse(raw);
                        const items = page.data.map((item) => ({
                            id: String(item.id), title: item.name || item.short_name, price: item.price,
                            barcode: item.barcode, stock: item.stock_quantity, buyingPrice: item.buying_price,
                        }));
                        const data = { items, nextCursor: page.pagination.next_cursor === null ? null : items.at(-1)?.id ?? null };
                        return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
                    } catch (error) {
                        if (error instanceof KashReadError && error.status < 500 && error.status !== 404) throw error;
                        logCatalogFailure(upstream, error);
                    }
                }
                // The issuer rechecks catalog.read and resolves the shop from the same token reference.
                upstream = 'oauth';
                const reply = await callKash('/oauth/catalog', { token_ref: grant.tokenRef, after: cursor, limit: String(limit) });
                if (!reply.ok) throw new KashReadError(reply.status);
                const data = catalogResponse.parse(await reply.json());
                return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
            } catch (error) {
                if (error instanceof KashReadError && error.status === 401) return reconnect();
                logCatalogFailure(upstream, error);
                return { isError: true, content: [{ type: 'text', text: 'The Kash catalog is temporarily unavailable.' }] };
            }
        });
        registerKashOAuthWorkerTools(server, { grant, issuer, serviceToken, challenge });
        registerOAuthAsyncOperationTools(server, { grant, issuer, serviceToken, challenge });
        registerOAuthCartQuoteTool(server, { grant, issuer, serviceToken, challenge });
        registerOAuthDiscountVoucherTools(server, { grant, issuer, serviceToken, challenge });
        registerOAuthLoyaltyGiftCardTools(server, { grant, issuer, serviceToken, challenge });
        registerOAuthPartnerReadTools(server, { grant, issuer, serviceToken, challenge });
        registerOAuthStockTools(server, { grant, issuer, serviceToken, challenge });
    }

    const parseMcpJson = express.json({ limit: mcpRequestBodyLimit });
    function mountResource(path: string, scopes: readonly string[], partner: boolean): void {
        app.get(metadataPath + path, (_req, res) => {
            if (!serviceToken) { res.sendStatus(503); return; }
            res.json({ resource: resource.origin + path, authorization_servers: [issuer], scopes_supported: scopes, bearer_methods_supported: ['header'] });
        });
        app.post(path, (req, res) => {
            res.set('Cache-Control', 'no-store');
            parseMcpJson(req, res, (error?: { status?: number }) => {
                if (error) {
                    // Body-parser errors can carry fragments of the submitted JSON.
                    const status = error.status ?? 400;
                    const code = status === 413 ? 'request_too_large' : status === 415 ? 'unsupported_media_type' : 'invalid_request';
                    res.status(status).json({ error: code });
                    return;
                }
                void serve(req, res, path, partner).catch(() => {
                    if (!res.headersSent) res.status(503).json({ error: 'temporarily_unavailable' });
                    else res.end();
                });
            });
        });
        app.all(path, (_req, res) => { res.set('Allow', 'POST').sendStatus(405); });
    }
    mountResource('/mcp', kashOAuthScopes, false);
    mountResource('/mcp/partner', partnerApplicationScopes, true);
}
