import type { Request, Response } from 'express';
import { createHash } from 'node:crypto';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { DEFAULT_NEGOTIATED_PROTOCOL_VERSION, SUPPORTED_PROTOCOL_VERSIONS, type ListToolsResult } from '@modelcontextprotocol/sdk/types.js';
import { getLang } from '../i18n/index.js';

type Profile = 'merchantOAuth' | 'merchantReadOnly' | 'partner';
type Load = () => Promise<ListToolsResult>;

// Experimental target for a tools/list result. Leave headroom for the JSON-RPC envelope.
// The index lives only as long as the immutable public catalogue, never a request.
const pageIndexes = new WeakMap<ListToolsResult, Map<string | undefined, ListToolsResult>>();
export function discoveryPage(catalog: ListToolsResult, cursor?: string): ListToolsResult {
    let pages = pageIndexes.get(catalog);
    if (!pages) {
        if (catalog.nextCursor !== undefined) throw new Error('Expected the complete registry');
        const digest = createHash('sha256').update(JSON.stringify(catalog)).digest('base64url');
        pages = new Map();
        let key: string | undefined;
        let tools: ListToolsResult['tools'] = [];
        let bytes = 0;
        for (const tool of catalog.tools) {
            const size = Buffer.byteLength(JSON.stringify(tool)) + 1;
            if (tools.length && bytes + size > 80 * 1024) {
                const nextCursor = digest + '.' + pages.size;
                pages.set(key, { ...catalog, tools, nextCursor });
                key = nextCursor;
                tools = [];
                bytes = 0;
            }
            tools.push(tool);
            bytes += size;
        }
        pages.set(key, { ...catalog, tools });
        pageIndexes.set(catalog, pages);
    }
    const result = pages.get(cursor);
    if (!result) throw new McpError(ErrorCode.InvalidParams, 'Invalid or expired tools cursor');
    return result;
}

// One cache per Express mount. The value is only the public list generated without
// a grant. Never retain a server, client, request, token or JSON-RPC envelope.
export class ToolDiscovery {
    private readonly lists = new Map<string, ListToolsResult | Promise<ListToolsResult>>();

    async list(profile: Profile, modern: boolean, version: string | undefined, cursor: string | undefined, load: Load) {
        const protocol = version ?? (modern ? undefined : DEFAULT_NEGOTIATED_PROTOCOL_VERSION);
        // Keep the key space bounded even for unknown protocol versions and arbitrary cursors.
        if (cursor !== undefined || !protocol ||
            !(modern ? protocol === '2026-07-28' : SUPPORTED_PROTOCOL_VERSIONS.includes(protocol))) {
            return load();
        }
        const key = [profile, protocol, getLang()].join('/');
        const hit = this.lists.get(key);
        if (hit) return hit;

        // Concurrent first requests share one build. Failures must be retryable.
        const pending = load();
        this.lists.set(key, pending);
        try {
            const result = await pending;
            if (result.nextCursor !== undefined) this.lists.delete(key);
            else this.lists.set(key, result);
            return result;
        } catch (error) {
            this.lists.delete(key);
            throw error;
        }
    }
}

type FetchHandler = Parameters<typeof toNodeHandler>[0]['fetch'];

// Negotiate after the SDK validates the message. Only a successful, standalone
// tools/list can opt in. Never compress business data, challenges or SSE streams.
export async function sendDiscovery(req: Request, res: Response, fetch: FetchHandler, listed: () => boolean) {
    await toNodeHandler({
        async fetch(request, options) {
            const response = await fetch(request, options);
            if (!listed() || response.status !== 200 || !response.body ||
                !response.headers.get('content-type')?.startsWith('application/json') ||
                response.headers.has('content-encoding') || res.hasHeader('Content-Encoding')) return response;
            res.vary('Accept-Encoding');
            if (!req.get('Accept-Encoding') || req.acceptsEncodings('gzip', 'identity') !== 'gzip') return response;
            const headers = new Headers(response.headers);
            headers.delete('content-length');
            headers.set('Content-Encoding', 'gzip');
            return new globalThis.Response(response.body.pipeThrough(new CompressionStream('gzip')), { headers });
        },
    })(req, res, req.body);
}
