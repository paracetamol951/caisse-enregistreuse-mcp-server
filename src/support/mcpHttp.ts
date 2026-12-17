import express, { type Express, type Request, type Response } from 'express';
import { toNodeHandler, toWebRequest } from '@modelcontextprotocol/node';
import { createMcpHandler, isLegacyRequest, isSpecType, Server } from '@modelcontextprotocol/server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isJSONRPCRequest, isJSONRPCResultResponse, ListToolsResultSchema, type JSONRPCMessage, type RequestId } from '@modelcontextprotocol/sdk/types.js';
import { registerGuidePages, registerModernGuidePages, type TaskGuide } from './taskGuide.js';

type ServerInfo = { name: string; version: string };

function withSecuritySchemes<Tool extends { _meta?: Record<string, unknown> }>(tool: Tool): Tool {
    const schemes = tool._meta?.securitySchemes;
    return Array.isArray(schemes) ? { ...tool, securitySchemes: schemes } : tool;
}

class KashMcpLegacyTransport extends StreamableHTTPServerTransport {
    constructor(private readonly listRequestIds: ReadonlySet<RequestId>, maxRequestBodySize: number) {
        super({
            sessionIdGenerator: undefined,
            enableJsonResponse: true,
            maxRequestBodySize,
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

async function serveModernMcp(
    tools: McpServer, req: Request, res: Response, serverInfo: ServerInfo, maxRequestBodySize: number, guide: TaskGuide,
): Promise<void> {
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
        const server = new Server(serverInfo, {
            capabilities: { tools: {}, resources: {} },
            instructions: guide.instructions,
        });
        registerModernGuidePages(server, guide.pages);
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
    }, { legacy: 'reject', maxRequestBodySize });
    try {
        await toNodeHandler(handler)(req, res, req.body);
    } finally {
        await handler.close();
    }
}

// Only transport is shared. Each process owns its routes, authentication and per-request tool registry.
export class McpHttp {
    constructor(
        private readonly serverInfo: ServerInfo,
        private readonly maxRequestBodySize: number,
        private readonly guide: TaskGuide,
    ) {}

    mount(app: Express, path: string, serve: (req: Request, res: Response) => Promise<void>): void {
        const parseMcpJson = express.json({ limit: this.maxRequestBodySize });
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
                void serve(req, res).catch(() => {
                    if (!res.headersSent) res.status(503).json({ error: 'temporarily_unavailable' });
                    else res.end();
                });
            });
        });
        app.all(path, (_req, res) => { res.set('Allow', 'POST').sendStatus(405); });
    }

    async isModern(req: Request): Promise<boolean> {
        const request = await toWebRequest(req, req.body, { maxRequestBodySize: this.maxRequestBodySize });
        return !(await isLegacyRequest(request, req.body));
    }

    async serve(server: McpServer, req: Request, res: Response, modern: boolean): Promise<void> {
        if (modern) return serveModernMcp(server, req, res, this.serverInfo, this.maxRequestBodySize, this.guide);
        registerGuidePages(server, this.guide.pages);
        const messages: unknown[] = Array.isArray(req.body) ? req.body : [req.body];
        const listRequestIds = new Set<RequestId>();
        for (const message of messages) {
            if (isJSONRPCRequest(message) && message.method === 'tools/list') listRequestIds.add(message.id);
        }
        const transport = new KashMcpLegacyTransport(listRequestIds, this.maxRequestBodySize);
        await server.connect(transport);
        res.once('close', () => { void server.close().catch(() => {}); });
        await transport.handleRequest(req, res, req.body);
    }
}
