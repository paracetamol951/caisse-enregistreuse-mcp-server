import { requestBudget, type Limits } from './requestBudget.js';
import { analyticsScopes, essentialClients, essentialInstructions, essentialResource, essentialScope, essentialScopes, essentialTools } from './kashEssential.js';
import { registerHostedAnalytics } from '../tools/essentialAnalytics.js';
import { essentialWidgetUri, registerEssentialWidget, registerModernEssentialWidget, withEssentialWidget } from './essentialWidgetResource.js';
import { merchantDashboard, merchantDashboardUri, withMerchantWidget } from './merchantWidgetResource.js';
import { merchantToolMetadata } from './merchantToolMetadata.js';
import { getLang } from '../i18n/index.js';
import { claudeMerchantHelp, claudeMerchantTool } from './claudeMerchantCatalog.js';
import { readJson } from '../support/responseBody.js';
import { version } from '../runtime.js';
import express, { type Express, type Request, type Response } from 'express';
import { toNodeHandler, toWebRequest } from '@modelcontextprotocol/node';
import { createMcpHandler, isLegacyRequest, isSpecType, PROTOCOL_VERSION_META_KEY, Server } from '@modelcontextprotocol/server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { isJSONRPCRequest, isJSONRPCResultResponse, ListToolsRequestSchema, ListToolsResultSchema, type ListToolsResult, type JSONRPCMessage, type RequestId } from '@modelcontextprotocol/sdk/types.js';
import { discoveryPage, importTrial, sendDiscovery, ToolDiscovery, trialCatalog } from './toolDiscovery.js';
import { z } from 'zod';
import { registerModernGuidePages } from './taskGuide.js';
import { guideInstructions, guidePages, registerGuide, type GuideProfile } from '../resources/guide.js';
import { asyncOperationScopes, registerOAuthAsyncOperationTools } from '../tools/asyncOperations.js';
import { registerOAuthCartQuoteTool } from '../tools/cartQuote.js';
import { registerOAuthDiscountVoucherTools } from '../tools/discountVouchers.js';
import { registerOAuthLoyaltyGiftCardTools } from '../tools/loyaltyGiftCards.js';
import { partnerApplicationScopes, partnerApplicationToolScopes, registerHostedPartnerApplicationTools } from '../tools/partnerApplications.js';
import { registerOAuthPartnerReadTools } from '../tools/partnerReads.js';
import { registerOAuthStockTools } from '../tools/stock.js';
import { departmentAndThreshold } from '../tools/inventory.js';
import { registerOAuthPurchaseTools } from '../tools/purchases.js';
import { registerOAuthTimelineTools } from '../tools/timeline.js';
import { registerOAuthAgendaTools } from '../tools/agenda.js';
import { registerOAuthMerchantReads } from '../tools/merchantReads.js';
import { registerOAuthMerchantWrites } from '../tools/merchantWrites.js';
import { hasPartnerScope } from './partnerDomainTools.js';
import { kashOAuthScopes, kashOAuthToolScopes, kashProductScope, registerKashOAuthWorkerTools, type KashOAuthGrant } from './kashOAuthTools.js';
import { callPartnerRead, KashReadError } from './partnerReadTransport.js';

// A 1 MiB CSV needs about 1.34 MiB in Base64, plus the JSON-RPC envelope.
const mcpRequestBodyLimit = 1536 * 1024;
// OAuth orders allow 150 items with six fields and five variation IDs per item.
const maxToolInputElements = 2048;

// Each array entry and each field count toward the SDK limit. Only a single direct
// receipt may need more than the default. The API body limit is checked separately.
function toolElementLimit(messages: unknown[], partner: boolean) {
    if (partner || messages.length !== 1) return maxToolInputElements;
    const call = messages[0] as { method?: unknown; params?: { name?: unknown } } | null;
    if (call?.method !== 'tools/call') return maxToolInputElements;
    if (call.params?.name === 'stock_receive') return 4 + 500 * (1 + 4);
    if (call.params?.name === 'purchase_direct_receive') return 4 + 500 * (1 + 7);
    return maxToolInputElements;
}

const serverInfo = { name: 'kash-catalog', version };
const claudeClientId = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
const discoveryMethods = new Set([
    'initialize', 'notifications/initialized', 'tools/list', 'ping',
    'resources/list', 'resources/templates/list',
]);
const publicGuideUris = {
    merchantReadOnly: new Set(guidePages('merchantReadOnly').map(page => page.uri)),
    merchantOAuth: new Set(guidePages('merchantOAuth').map(page => page.uri)),
    partner: new Set(guidePages('partner').map(page => page.uri)),
};
// Never echo arbitrary client strings, resource URIs or tool arguments in authentication logs.
const loggedMethods = new Set([
    ...discoveryMethods, 'server/discover', 'tools/call', 'resources/read',
    'resources/subscribe', 'resources/unsubscribe', 'prompts/list', 'prompts/get', 'completion/complete',
]);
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
    deptID: z.string().regex(/^[0-9]+$/).optional(), deptName: departmentAndThreshold.shape.department_name.optional(),
    stockAlert: departmentAndThreshold.shape.stock_threshold_override.optional().describe('Custom product threshold. Null for the shop default or untracked stock.'),
    stockThreshold: departmentAndThreshold.shape.stock_threshold.optional().describe('Effective alert threshold. Null for untracked stock.'),
    stockThresholdSource: departmentAndThreshold.shape.stock_threshold_source.optional(),
});
const catalogResponse = z.object({
    items: z.array(product).max(50),
    nextCursor: z.string().nullable(),
});
const partnerCatalogPage = z.object({
    data: z.array(z.object({
        id: z.number().int().positive().safe(), name: z.string(), short_name: z.string(), price: z.string(),
        barcode: z.string().optional(), stock_quantity: z.string().nullable().optional(), buying_price: z.string().optional(),
        department_id: z.number().int().nonnegative().safe().optional(),
        ...departmentAndThreshold.partial().shape,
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

function requestedScopes(messages: unknown[], partner: boolean, analytics: boolean): string[] {
    const scopes = new Set<string>();
    for (const message of messages) {
        const call = message as { method?: unknown; params?: { name?: unknown; arguments?: unknown } } | null;
        if (call?.method !== 'tools/call' || typeof call.params?.name !== 'string') continue;
        if (partner) {
            for (const scope of partnerApplicationToolScopes(call.params.name)) scopes.add(scope);
            continue;
        }
        if (analytics && Object.hasOwn(analyticsScopes, call.params.name)) {
            scopes.add(analyticsScopes[call.params.name as keyof typeof analyticsScopes]);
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

function discoveryTools(tools: ListToolsResult['tools'], partner: boolean, essential: boolean, compact: boolean) {
    return tools.map(tool => {
        if (partner) return withSecuritySchemes(tool);
        const descriptor = merchantToolMetadata(tool, essential);
        const linked = essential ? withEssentialWidget(descriptor) : withMerchantWidget(descriptor);
        return compact ? claudeMerchantTool(linked) : withSecuritySchemes(linked);
    });
}

class KashMcpLegacyTransport extends StreamableHTTPServerTransport {
    constructor(private readonly listRequestIds: ReadonlySet<RequestId>, private readonly isPartner: boolean,
        private readonly essential: boolean, private readonly compact: boolean) {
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
                    result: { ...message.result, tools: discoveryTools(list.data.tools, this.isPartner, this.essential, this.compact) },
                }, options);
            }
        }
        return super.send(message, options);
    }
}

async function callRegistry<T>(tools: McpServer, run: (client: Client) => Promise<T>): Promise<T> {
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

type ListTools = (cursor?: string) => Promise<ListToolsResult>;

async function serveLegacyDiscovery(req: Request, res: Response, list: ListTools): Promise<void> {
    // Let the same SDK check the protocol, parameters and request ID on every hit.
    const server = new McpServer(serverInfo, { capabilities: { tools: {} } });
    let listed = false;
    server.server.setRequestHandler(ListToolsRequestSchema, async ({ params }) => {
        const result = await list(params?.cursor);
        listed = true;
        return result;
    });
    const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined, enableJsonResponse: true, maxRequestBodySize: mcpRequestBodyLimit,
    });
    try {
        await server.connect(transport);
        await sendDiscovery(req, res, (request, options) => transport.handleRequest(request, { parsedBody: options?.parsedBody }), () => listed);
    } finally {
        await server.close();
    }
}

async function serveModernMcp(
    registry: () => McpServer, list: ListTools, req: Request, res: Response, profile: GuideProfile, essential: boolean,
    instructions: string
): Promise<void> {
    let listed = false;
    const handler = createMcpHandler(() => {
        const info = essential ? { ...serverInfo, name: 'kash-essentiel' }
            : profile === 'partner' ? { ...serverInfo, name: 'kash-partner-application' } : serverInfo;
        const server = new Server(info, {
            capabilities: { tools: {}, resources: {} },
            instructions,
        });
        if (essential) registerModernEssentialWidget(server);
        else registerModernGuidePages(server, guidePages(profile), profile !== 'partner' ? merchantDashboard : undefined);
        server.setRequestHandler('tools/list', async ({ params }) => {
            const result: unknown = await list(params?.cursor);
            if (!isSpecType.ListToolsResult(result)) throw new Error('Invalid Kash tool list');
            listed = true;
            return result;
        });
        server.setRequestHandler('tools/call', async ({ params }) => {
            const result: unknown = await callRegistry(registry(), client => client.callTool({
                name: params.name,
                arguments: params.arguments,
            }));
            if (!isSpecType.CallToolResult(result) || !result.content) throw new Error('Invalid Kash tool result');
            return { ...result, content: result.content };
        });
        return server;
    }, { legacy: 'reject', maxRequestBodySize: mcpRequestBodyLimit });
    try {
        if (req.body?.method === 'tools/list') {
            await sendDiscovery(req, res, (request, options) => handler.fetch(request, options), () => listed);
        } else {
            await toNodeHandler(handler)(req, res, req.body);
        }
    } finally {
        await handler.close();
    }
}

export function mountKashOAuthMcp(app: Express, limits?: Limits): void {
    mountHostedMcp(app, limits, false);
}

export function mountKashEssentialMcp(app: Express, limits?: Limits, issuer = 'https://kash.click'): void {
    mountHostedMcp(app, limits, true, issuer);
}

function mountHostedMcp(app: Express, limits: Limits | undefined, essential: boolean, essentialIssuer?: string): void {
    // The base mode applies to the deployment. Only the opt-in, time-limited
    // import trial below can vary a full tools/list response by shop.
    const mode = essential ? 'read-only' : process.env.MCP_KASH_MERCHANT_CATALOG ?? 'full';
    const traceDiscovery = process.env.MCP_KASH_TRACE_DISCOVERY === '1';
    const trial = process.env.MCP_KASH_IMPORT_TRIAL;
    if (!['full', 'paged', 'read-only', 'claude'].includes(mode)) throw new Error('Invalid MCP_KASH_MERCHANT_CATALOG');
    if (mode === 'claude' && (getLang() !== 'en' || trial)) {
        throw new Error('The Claude catalog requires English and no import trial');
    }
    const readOnlyTools = new Set(['shop_get_capabilities', 'product_list', 'inventory_balances',
        'sales_summary', 'order_list', 'order_get']);
    const budget = requestBudget(limits);
    const discovery = new ToolDiscovery();
    if (essential && (trial || process.env.MCP_KASH_MERCHANT_CATALOG || process.env.MCP_KASH_OAUTH_RESOURCE
        || process.env.MCP_KASH_OAUTH_SERVICE_TOKEN || process.env.MCP_KASH_OAUTH_ISSUER)) {
        throw new Error('Kash Essentiel requires a separate merchant configuration');
    }
    const issuerUrl = httpsUrl(essentialIssuer || process.env.MCP_KASH_OAUTH_ISSUER || 'https://kash.click');
    const issuer = issuerUrl.origin;
    const resource = httpsUrl(essential ? essentialResource : process.env.MCP_KASH_OAUTH_RESOURCE || 'https://mcp.kash.click/mcp');
    const serviceToken = (essential ? process.env.MCP_KASH_ESSENTIAL_SERVICE_TOKEN : process.env.MCP_KASH_OAUTH_SERVICE_TOKEN) ?? '';
    if (essential ? !serviceToken : resource.href === essentialResource || !!process.env.MCP_KASH_ESSENTIAL_SERVICE_TOKEN) {
        throw new Error('Missing or mismatched Kash MCP service configuration');
    }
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

    async function serve(req: Request, res: Response, path: string, partner: boolean, measure: (ms: number) => void): Promise<void> {
        const resourceId = resource.origin + path;
        const challenge = (scopes: string[], error?: string) => 'Bearer resource_metadata="' + resource.origin + metadataPath + path + '"'
            + (scopes.length ? ', scope="' + scopes.join(' ') + '"' : '')
            + (error ? ', error="' + error + '", error_description="Authorize access to Kash to continue"' : '');
        function reject(status: number, scopes: string[], error?: string): void {
            if (status === 401) {
                const message = messages[protectedIndex === -1 ? 0 : protectedIndex];
                const method = (message as { method?: unknown } | null)?.method;
                console.warn('Kash MCP 401', typeof method === 'string' && loggedMethods.has(method) ? method : 'unknown');
            }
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
        const profile = partner ? 'partner' : mode === 'read-only' ? 'merchantReadOnly' : 'merchantOAuth';
        const compact = !partner && mode === 'claude';
        const instructions = essential ? essentialInstructions() : compact ? claudeMerchantHelp : guideInstructions(profile);
        const protectedIndex = messages.findIndex(message => {
            const { method, params } = (message ?? {}) as { method?: unknown; params?: { uri?: unknown } };
            if (method === 'resources/read') {
                if (essential) return params?.uri !== essentialWidgetUri;
                if (!partner && params?.uri === merchantDashboardUri) return false;
                return typeof params?.uri !== 'string' || !publicGuideUris[profile].has(params.uri);
            }
            return typeof method === 'string' && !discoveryMethods.has(method)
                && !(modern && method === 'server/discover');
        });
        const scopes = requestedScopes(messages, partner, essential || profile === 'merchantOAuth');
        if (essential && (scopes.some(scope => !essentialScope(scope)) || messages.some(message => {
            const call = message as { method?: string; params?: { name?: string } } | null;
            return call?.method === 'tools/call' && !essentialTools.has(call.params?.name ?? '');
        }))) {
            // Reject the whole batch. Never offer an upgrade to another permission.
            res.status(403).json({ error: 'unsupported_operation' });
            return;
        }
        const auth = req.get('Authorization');
        let grant: KashOAuthGrant | undefined;
        let partnerEnvironment: 'test' | 'production' | undefined;
        if (protectedIndex !== -1 || auth) {
            const token = parseBearer(auth, partner);
            if (!token) {
                reject(401, scopes, auth ? 'invalid_token' : undefined);
                return;
            }
            if (partner) partnerEnvironment = token.startsWith('kmp_test_') ? 'test' : 'production';
            const introspect = partnerEnvironment === 'production' ? '/oauth/partner/production/introspect'
                : partnerEnvironment === 'test' ? '/oauth/partner/introspect' : '/oauth/introspect';
            const started = performance.now();
            const check = await callKash(introspect, { token });
            if (!check.ok) throw new Error('Kash introspection unavailable');
            const authResult = introspectionResponse.parse(await readJson(check, 65536));
            measure(performance.now() - started);
            if (!authResult.active || authResult.iss !== issuer || authResult.aud !== resourceId
                || authResult.exp <= Math.floor(Date.now() / 1000) || (partner && !authResult.shop_id)) {
                reject(401, scopes, 'invalid_token');
                return;
            }
            const granted = new Set(authResult.scope.split(/\s+/));
            if (essential && (!authResult.shop_id || !essentialClients.has(authResult.client_id ?? '')
                || [...granted].some(scope => !essentialScope(scope)))) {
                reject(401, scopes, 'invalid_token');
                return;
            }
            // Use the issuer's client identity. ChatGPT handles scope challenges in the tool result.
            if (!partner && authResult.client_id === claudeClientId && scopes.some(scope => !hasPartnerScope(granted, scope))) {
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

        function registry(authorization?: KashOAuthGrant): McpServer {
            const info = essential ? { ...serverInfo, name: 'kash-essentiel' }
                : partner ? { ...serverInfo, name: 'kash-partner-application' } : serverInfo;
            const server = new McpServer(info, {
                maxToolInputElements: toolElementLimit(messages, partner),
                instructions,
            });
            if (partner) {
                registerHostedPartnerApplicationTools(server, {
                    issuer, serviceToken, challenge,
                    grant: authorization && partnerEnvironment ? { ...authorization, environment: partnerEnvironment } : undefined,
                });
            } else if (profile === 'merchantReadOnly') {
                const options = { grant: authorization, issuer, serviceToken, challenge, essential,
                    enabledTools: essential ? essentialTools : readOnlyTools };
                registerOAuthMerchantReads(server, options);
                registerOAuthStockTools(server, options);
                registerOAuthPartnerReadTools(server, options);
                if (essential) {
                    registerOAuthTimelineTools(server, options);
                    registerKashOAuthWorkerTools(server, options);
                    registerHostedAnalytics(server, options);
                }
            } else {
                registerMerchantTools(server, authorization, challenge);
            }
            return server;
        }

        const list: ListTools = async cursor => {
            const version = modern ? req.body?.params?._meta?.[PROTOCOL_VERSION_META_KEY] : req.get('MCP-Protocol-Version');
            const paged = !partner && mode === 'paged';
            const upstreamCursor = paged ? undefined : cursor;
            const catalog = await discovery.list(profile, modern, version, upstreamCursor, async () => {
                // A short-lived client only needs the validated catalogue. listTools()
                // would also compile output validators that disappear on client.close().
                const result = await callRegistry(registry(), client =>
                    client.request({ method: 'tools/list', params: { cursor: upstreamCursor } }, ListToolsResultSchema));
                return { ...result, tools: discoveryTools(result.tools, partner, essential, compact) };
            });
            const variant = trial && !partner && mode === 'full' && cursor === undefined && req.body?.method === 'tools/list'
                ? await importTrial(trial, grant?.shopId) : undefined;
            const result = paged ? discoveryPage(catalog, cursor) : trialCatalog(catalog, variant, readOnlyTools);
            if (traceDiscovery && !partner) {
                res.locals.discoveryStats = {
                    variant: result !== catalog && !paged
                        ? (typeof variant === 'object' ? variant.style + variant.count : variant) : undefined,
                    count: result.tools.length, resultBytes: Buffer.byteLength(JSON.stringify(result)),
                    continuation: cursor !== undefined, more: result.nextCursor !== undefined,
                };
            }
            return result;
        };
        if (modern) {
            await serveModernMcp(() => registry(grant), list, req, res, profile, essential, instructions);
            return;
        }
        if (isJSONRPCRequest(req.body) && req.body.method === 'tools/list') {
            await serveLegacyDiscovery(req, res, list);
            return;
        }
        // Keep the full per-request registry for ordinary calls and mixed JSON-RPC batches.
        const server = registry(grant);
        if (!partner && mode === 'paged' && Array.isArray(req.body)) {
            server.server.setRequestHandler(ListToolsRequestSchema, ({ params }) => list(params?.cursor));
        }
        if (essential) registerEssentialWidget(server);
        else {
            registerGuide(server, profile);
            if (!essential && !partner) server.registerResource(merchantDashboard.name, merchantDashboardUri,
                merchantDashboard.metadata, merchantDashboard.read);
        }
        const listRequestIds = new Set<RequestId>();
        for (const message of messages) {
            if (isJSONRPCRequest(message) && message.method === 'tools/list') listRequestIds.add(message.id);
        }
        const transport = new KashMcpLegacyTransport(listRequestIds, partner, essential, compact);
        await server.connect(transport);
        res.once('close', () => { void server.close().catch(() => {}); });
        await transport.handleRequest(req, res, req.body);
    }

    function registerMerchantTools(server: McpServer, grant: KashOAuthGrant | undefined, challenge: (scopes: string[], error?: string) => string): void {
        const securitySchemes = [{ type: 'oauth2', scopes: [kashProductScope] }];
        server.registerTool('data_list_products', {
            title: 'List Kash products',
            description: 'List products, prices, barcodes, departments, stock, effective thresholds and their source. Buying prices depend on shop settings. Use nextCursor for the next page, product_list for departmentID and atOrBelowThreshold filters or plu_get for one product.',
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
                            deptID: item.department_id?.toString(), deptName: item.department_name,
                            stockAlert: item.stock_threshold_override, stockThreshold: item.stock_threshold,
                            stockThresholdSource: item.stock_threshold_source,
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
                const data = catalogResponse.parse(await readJson(reply));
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
        registerOAuthPurchaseTools(server, { grant, issuer, serviceToken, challenge });
        registerOAuthTimelineTools(server, { grant, issuer, serviceToken, challenge });
        registerOAuthAgendaTools(server, { grant, issuer, serviceToken, challenge });
        registerOAuthMerchantReads(server, { grant, issuer, serviceToken, challenge });
        registerOAuthMerchantWrites(server, { grant, issuer, serviceToken, challenge });
        registerHostedAnalytics(server, { grant, issuer, serviceToken, challenge });
    }

    const parseMcpJson = express.json({ limit: mcpRequestBodyLimit });
    function mountResource(path: string, scopes: readonly string[], partner: boolean): void {
        app.get(essential ? [metadataPath, metadataPath + path] : metadataPath + path, (_req, res) => {
            if (!serviceToken) { res.sendStatus(503); return; }
            res.json({ resource: resource.origin + path, authorization_servers: [issuer], scopes_supported: scopes, bearer_methods_supported: ['header'] });
        });
        app.post(path, (req, res) => {
            res.set('Cache-Control', 'no-store');
            // A discovery probe may fail before JSON parsing. Record only fixed categories.
            if (traceDiscovery && !partner) {
                const started = performance.now();
                res.once('close', () => {
                    if (res.statusCode !== 415) return;
                    const media = req.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
                    console.info('Kash MCP discovery', JSON.stringify({
                        time: new Date().toISOString(), requestId: res.getHeader('X-Request-Id'),
                        mode, status: 415, finished: res.writableFinished,
                        elapsedMs: Math.round(performance.now() - started),
                        media: !media ? 'missing' : media === 'application/json' ? 'json' : 'other',
                        empty: req.get('Content-Length') === '0' ||
                            (!req.get('Content-Length') && !req.get('Transfer-Encoding')),
                    }));
                });
            }
            parseMcpJson(req, res, (error?: { status?: number }) => {
                if (error) {
                    // Body-parser errors can carry fragments of the submitted JSON.
                    const status = error.status ?? 400;
                    const code = status === 413 ? 'request_too_large' : status === 415 ? 'unsupported_media_type' : 'invalid_request';
                    res.status(status).json({ error: code });
                    return;
                }
                if (traceDiscovery && !partner && (discoveryMethods.has(req.body?.method) || req.body?.method === 'server/discover')) {
                    const started = performance.now();
                    // Whitelisted discovery methods only. Never log the cursor, credentials or identity.
                    const method = req.body.method;
                    res.once('close', () => res.statusCode !== 415 && console.info('Kash MCP discovery', JSON.stringify({
                        time: new Date().toISOString(), requestId: res.getHeader('X-Request-Id'),
                        mode, method, status: res.statusCode, finished: res.writableFinished,
                        elapsedMs: Math.round(performance.now() - started), ...res.locals.discoveryStats,
                    })));
                }
                void budget(req, res, measure => serve(req, res, path, partner, measure)).catch(() => {
                    if (!res.headersSent) res.status(503).json({ error: 'temporarily_unavailable' });
                    else res.end();
                });
            });
        });
        app.all(path, (_req, res) => { res.set('Allow', 'POST').sendStatus(405); });
    }
    mountResource('/mcp', essential ? essentialScopes : mode === 'read-only'
        ? ['catalog.read', 'sales.read', 'reports.read'] : kashOAuthScopes, false);
    if (!essential) mountResource('/mcp/partner', partnerApplicationScopes, true);
}
