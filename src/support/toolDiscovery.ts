import type { Request, Response } from 'express';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { DEFAULT_NEGOTIATED_PROTOCOL_VERSION, SUPPORTED_PROTOCOL_VERSIONS, type ListToolsResult } from '@modelcontextprotocol/sdk/types.js';
import { getLang } from '../i18n/index.js';

type Profile = 'merchantOAuth' | 'merchantReadOnly' | 'partner';
type Load = () => Promise<ListToolsResult>;

// Short, opt-in measurement on one authenticated shop. The clock starts at the
// configured Unix timestamp, not at each restart. Never change the shared cache.
export async function importTrial(config: string | undefined, shop: string | undefined, now = Date.now()) {
    if (!config || !shop) return;
    const match = /^([1-9][0-9]{0,18}):([0-9]{10})(:steps)?$/.exec(config);
    if (!match || match[1] !== shop) return;
    const elapsed = now - Number(match[2]) * 1000;
    if (match[3]) {
        if (elapsed < 0 || elapsed >= 840_000) return;
        // A root-controlled, per-run count allows refinement without restarts.
        // No path, step or ordering is selected by the requesting MCP client.
        const path = '/run/kash-mcp-import-' + match[2] + '.step';
        const value = await fs.readFile(path, 'utf8').catch(() => '');
        const step = /^([1-9][0-9]{0,2})(?::(alternate|light))?$/.exec(value.trim());
        if (!step) return;
        return { count: Number(step[1]), style: step[2] || 'step' };
    }
    if (elapsed < 0 || elapsed >= 240_000) return;
    return elapsed < 120_000 ? 'count190' : 'lightFull';
}

export function trialCatalog(catalog: ListToolsResult, variant: Awaited<ReturnType<typeof importTrial>>,
    keep: ReadonlySet<string>): ListToolsResult {
    if (!variant || catalog.nextCursor !== undefined) return catalog;
    if (typeof variant === 'object') {
        if (variant.count > catalog.tools.length) return catalog;
        const reads = catalog.tools.filter(t => t.annotations?.readOnlyHint === true);
        const preferred = [...keep].map(name => reads.find(t => t.name === name)).filter(t => t !== undefined);
        if (preferred.length !== keep.size) return catalog;
        const other = reads.filter(t => !keep.has(t.name));
        const writes = catalog.tools.filter(t => t.annotations?.readOnlyHint !== true);
        const ranked = variant.style === 'alternate'
            ? [...other.reverse(), ...preferred, ...writes.reverse()] : [...preferred, ...other, ...writes];
        const selected = new Set(ranked.slice(0, variant.count).map(t => t.name));
        const tools = catalog.tools.filter(t => selected.has(t.name));
        if (tools.length !== variant.count) return catalog;
        return { ...catalog, tools: variant.style === 'light'
            ? tools.map(({ outputSchema, ...rest }) => rest) : tools };
    }
    if (variant === 'lightFull') {
        // Output validation and actual tool registrations remain unchanged.
        return { ...catalog, tools: catalog.tools.map(({ outputSchema, ...rest }) => rest) };
    }
    // Keep the 190 largest definitions, including the mandatory read tools.
    const excess = catalog.tools.length - 190;
    if (excess <= 0) return catalog;
    const ranked = catalog.tools.filter(t => !keep.has(t.name))
        .map(t => ({ name: t.name, size: Buffer.byteLength(JSON.stringify(t)) }))
        .sort((a, b) => a.size - b.size || a.name.localeCompare(b.name, 'en'));
    const omit = new Set(ranked.slice(0, excess).map(t => t.name));
    return { ...catalog, tools: catalog.tools.filter(t => !omit.has(t.name)) };
}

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
