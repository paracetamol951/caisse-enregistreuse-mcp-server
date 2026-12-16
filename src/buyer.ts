import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { McpHttp } from './support/mcpHttp.js';

// This entry point deliberately does not load the merchant's .env or its tool registry.
const merchantSecrets = [
    'MCP_KASH_OAUTH_SERVICE_TOKEN', 'KASH_PARTNER_OAUTH_ACCESS_TOKEN', 'KASH_PARTNER_API_KEY',
    'APIKEY', 'MCP_APIKEY', 'MCP_JWT_SECRET', 'MCP_OAUTH_PRIVATE_KEY_PEM', 'MCP_TOKENS',
];
if (merchantSecrets.some(key => process.env[key])) {
    throw new Error('The buyer process requires an environment without merchant or partner credentials.');
}

const host = process.env.MCP_BUYER_HOST ?? '127.0.0.1';
const port = process.env.MCP_BUYER_PORT ?? '8788';
if (!['127.0.0.1', '0.0.0.0'].includes(host) || !/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) {
    throw new Error('Invalid MCP buyer bind address or port.');
}

const info = { name: 'kash-buyer', version: '1.0.0' };
const http = new McpHttp(info, 32 * 1024);
const path = '/mcp/buyer';
const app = express();
app.disable('x-powered-by');
app.enable('strict routing');
app.enable('case sensitive routing');
app.set('query parser', false);

app.get('/healthz', (_req, res) => {
    res.set('Cache-Control', 'no-store').json({ service: info.name, status: 'ok' });
});

// Until buyer OAuth exists, never interpret, introspect or forward credentials.
app.post(path, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const origin = req.get('Origin');
    if (origin !== undefined && origin !== 'https://mcp.kash.click') {
        res.status(403).json({ error: 'origin_not_allowed' });
        return;
    }
    if (req.url.includes('?') || ['authorization', 'x-api-key', 'x-shop-id', 'x-kash-mcp-token-ref']
        .some(header => req.get(header) !== undefined)) {
        res.status(403).json({ error: 'anonymous_access_only' });
        return;
    }
    next();
});

http.mount(app, path, async (req, res) => {
    const modern = await http.isModern(req);
    const server = new McpServer(info, { maxToolInputElements: 128 });
    server.registerTool('buyer_get_capabilities', {
        title: 'Kash buyer capabilities',
        description: 'List enabled shopping features on this server. An empty list means no shopping operations are available.',
        inputSchema: {},
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
        _meta: { securitySchemes: [{ type: 'noauth' }] },
    }, async () => {
        const data = { service: info.name, features: [] };
        return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
    });
    await http.serve(server, req, res, modern);
});

app.listen(Number(port), host, () => console.log(`Kash buyer MCP listening on http://${host}:${port}${path}`))
    .on('error', () => { console.error('Cannot start the Kash buyer MCP listener.'); process.exit(1); });
