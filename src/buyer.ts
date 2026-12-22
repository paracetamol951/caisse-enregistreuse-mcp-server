import { version, shutdownOnSignal } from './runtime.js';
import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { McpHttp } from './support/mcpHttp.js';
import { createDirectory } from './buyer/directory.js';
import { registerShopTools } from './buyer/shops.js';
import { createCatalogues, registerCatalogueTools } from './buyer/catalogue.js';
import { connectionTool, mountBuyerOAuth } from './buyer/oauth.js';
import { orderTools } from './buyer/orders.js';
import { cartTools } from './buyer/cart.js';
import { buyerGuide } from './buyer/guide.js';
import { nearbyEnabled, nearbySelection } from './buyer/nearby.js';
import approved from './buyer/nearby-selection.json' with { type: 'json' };
import { mountCard } from './support/mcpDiscovery.js';

// This entry point deliberately does not load the merchant's .env or its tool registry.
const merchantSecrets = [
    'MCP_KASH_OAUTH_SERVICE_TOKEN', 'KASH_PARTNER_OAUTH_ACCESS_TOKEN', 'KASH_PARTNER_API_KEY',
    'APIKEY', 'MCP_APIKEY', 'MCP_JWT_SECRET', 'MCP_OAUTH_PRIVATE_KEY_PEM', 'MCP_TOKENS',
    'KASH_CONSUMER_KEY', 'KASH_GOOGLE_GATEWAY_SECRET', 'KASH_MCP_OAUTH_SERVICE_HASH', 'KASH_MCP_OAUTH_CLIENTS',
];
if (merchantSecrets.some(key => process.env[key])) {
    throw new Error('The buyer process requires an environment without merchant or partner credentials.');
}

const host = process.env.MCP_BUYER_HOST ?? '127.0.0.1';
const port = process.env.MCP_BUYER_PORT ?? '8788';
if (!['127.0.0.1', '0.0.0.0'].includes(host) || !/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) {
    throw new Error('Invalid MCP buyer bind address or port.');
}

// This choice is process-wide. The caller cannot select a different catalogue or switch on OAuth.
const nearby = nearbyEnabled(process.env);
const info = { name: nearby ? 'kash-nearby' : 'kash-buyer', version };
const allowedOrigin = nearby ? 'https://nearby.kash.click' : 'https://mcp.kash.click';
const selection = nearby ? nearbySelection(approved) : undefined;
const loadDirectory = createDirectory(process.env.MCP_BUYER_DIRECTORY_ORIGIN, undefined, selection?.shop);
const loadCatalogue = createCatalogues(loadDirectory, process.env.MCP_BUYER_DIRECTORY_ORIGIN, undefined, selection?.catalogue);
// An upstream accidentally running the default buyer must not serve the Nearby proxy.
const path = nearby ? '/mcp/nearby' : '/mcp/buyer';
const maxConcurrentRequests = 32;
let activeRequests = 0;
const app = express();
app.disable('x-powered-by');
app.enable('strict routing');
app.enable('case sensitive routing');
app.set('query parser', false);

app.get('/healthz', (_req, res) => {
    res.set('Cache-Control', 'no-store').json({ service: info.name, status: 'ok' });
});

if (!nearby) mountCard(app, 'buyer');
const authenticate = mountBuyerOAuth(app);
const guide = buyerGuide(Boolean(authenticate), nearby);
const http = new McpHttp(info, 32 * 1024, guide);
app.post(path, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const origin = req.get('Origin');
    if (origin !== undefined && origin !== allowedOrigin) {
        res.status(403).json({ error: 'origin_not_allowed' });
        return;
    }
    if (req.url.includes('?') || (!authenticate && req.get('authorization') !== undefined)
        || ['x-api-key', 'x-shop-id', 'x-kash-mcp-token-ref', 'x-customer-id', 'x-consumer-id', 'x-buyer-id']
        .some(header => req.get(header) !== undefined)) {
        res.status(403).json({ error: authenticate ? 'unsupported_credentials' : 'anonymous_access_only' });
        return;
    }
    // Bound the number of MCP calls waiting for a slow directory refresh.
    if (activeRequests >= maxConcurrentRequests) {
        res.set('Retry-After', '1').status(429).json({ error: 'too_many_requests' });
        return;
    }
    activeRequests++;
    res.once('close', () => { activeRequests--; });
    next();
});

http.mount(app, path, async (req, res) => {
    // At most 4 top-level fields + 20 x (1 line + 3 fields + 5 options).
    const isCart = authenticate && req.body?.method === 'tools/call' && cartTools.includes(req.body?.params?.name);
    const server = new McpServer(info, {
        maxToolInputElements: isCart ? 192 : 128,
        instructions: guide.instructions,
    });
    if (authenticate && !(await authenticate(req, res, server))) return;
    const modern = await http.isModern(req);
    server.registerTool('buyer_get_capabilities', {
        title: 'Kash buyer capabilities',
        description: nearby
            ? 'Show the public search and catalog features of Kash Nearby. Purchases, reservations and payments are unavailable.'
            : 'List enabled shopping features. Read kash://guide/start for the shopping guide. No tool places orders, reserves stock or takes payment.',
        inputSchema: {},
        annotations: { ...(nearby ? { title: 'Kash buyer capabilities' } : {}), readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
        _meta: { securitySchemes: [{ type: 'noauth' }] },
    }, async () => {
        const data = { service: info.name, features: ['search_shops', 'get_shop', 'get_shop_catalog', 'get_shop_product'] };
        if (authenticate) data.features.push(connectionTool, ...orderTools, ...cartTools);
        return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
    });
    registerShopTools(server, loadDirectory, nearby);
    registerCatalogueTools(server, loadCatalogue, nearby);
    await http.serve(server, req, res, modern);
});

const listener = app.listen(Number(port), host, () => console.log(`Kash buyer MCP listening on http://${host}:${port}${path}`))
    .on('error', () => { console.error('Cannot start the Kash buyer MCP listener.'); process.exit(1); });

shutdownOnSignal(listener);
