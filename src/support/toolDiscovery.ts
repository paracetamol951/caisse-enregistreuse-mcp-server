import type { Request, Response } from 'express';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { DEFAULT_NEGOTIATED_PROTOCOL_VERSION, SUPPORTED_PROTOCOL_VERSIONS, type ListToolsResult } from '@modelcontextprotocol/sdk/types.js';
import { getLang } from '../i18n/index.js';

type Profile = 'merchantOAuth' | 'partner';
type Load = () => Promise<ListToolsResult>;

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
