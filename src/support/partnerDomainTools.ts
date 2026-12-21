import { readJson } from '../support/responseBody.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { KashOAuthGrant } from './kashOAuthTools.js';

export const partnerCursor = z.string().regex(/^[A-Za-z0-9_-]{1,1500}\.[A-Za-z0-9_-]{43}$/);
export const partnerPaging = {
    limit: z.number().int().min(1).max(200).optional(),
    cursor: partnerCursor.optional().describe('Copy the next_cursor from the previous page.'),
};
export const partnerPagination = z.object({ next_cursor: partnerCursor.nullable() });
export const partnerIdempotencyKey = z.string().regex(/^[A-Za-z0-9._~-]{1,128}$/)
    .describe('Unique request key for this operation, such as a UUID. Reuse the same key and arguments when retrying.');

// Only return private review links issued by the authenticated Kash origin.
export function dispatchReviewLink(prefix: 'd-' | 'p-' | 'r-', issuer?: string) {
    return z.string().refine(value => {
        if (!issuer) return true; // Output metadata. The per-request projection below binds the origin.
        const start = issuer + '/oauth/mailbox/approve?request=' + prefix;
        return value.startsWith(start) && /^[a-f0-9]{62}$/.test(value.slice(start.length));
    }).nullable().describe('Private merchant approval in Kash. Never open or forward this link. Null means review only, no send.');
}

type PartnerRequest = {
    path: string;
    method?: 'DELETE' | 'PUT' | 'PATCH' | 'POST';
    body?: Record<string, unknown>;
    maxBodyBytes?: number;
    page?: { limit?: number; cursor?: string };
    query?: Record<string, string | number | undefined>;
    idempotencyKey?: string;
    ifMatch?: string;
    captureReplay?: boolean | 'notice';
    errorMessages?: Readonly<Record<string, string | ((error: unknown, status: number) => string)>>;
    projection?: z.ZodObject | ((shopId: string, oauthScopes?: ReadonlySet<string>) => z.ZodObject);
    pdf?: (response: Response) => Promise<CallToolResult>;
};
type ErrorResult = CallToolResult & { isError: true };
export type PartnerConnection = {
    base: string;
    shopId: string;
    oauthScopes?: ReadonlySet<string>;
    headers: Record<string, string>;
    onUnauthorized?: () => ErrorResult;
    onFailure?: (status: number, code: unknown) => ErrorResult;
    isError?: never;
};
type ResolveConnection = (args: unknown) => PartnerConnection | ErrorResult | Promise<PartnerConnection | ErrorResult>;
export type PartnerOAuthOptions = {
    grant?: KashOAuthGrant;
    issuer: string;
    serviceToken: string;
    challenge(scopes: string[], error?: string): string;
    operationScopes?: (name: string, args: unknown) => readonly string[];
    enabledTools?: ReadonlySet<string>;
    essential?: boolean;
};
type PartnerTool = {
    name: string;
    scopes: readonly string[];
    register(server: McpServer, resolve: ResolveConnection, oauth: boolean, unavailable: string, essential?: boolean): void;
};
const serviceUnavailable = 'The Kash partner service is temporarily unavailable.';

export function withReplayNotice(result: CallToolResult, replayed: boolean): CallToolResult {
    if (!replayed || result.isError) return result;
    return { ...result, content: [...result.content, {
        type: 'text', text: 'Saved receipt. Kash did not repeat the operation. Read the record again to check its current state.',
    }] };
}

// Keep existing grants usable. The narrower permissions never authorize settings tools.
const legacyScope = new Map([['timeline.read', 'settings.read'], ['timeline.write', 'settings.write']]);
export function hasPartnerScope(granted: ReadonlySet<string>, required: string): boolean {
    const legacy = legacyScope.get(required);
    return granted.has(required) || (legacy !== undefined && granted.has(legacy));
}

function toolError(message: string, challenge?: string): ErrorResult {
    return {
        isError: true,
        content: [{ type: 'text', text: message }],
        ...(challenge ? { _meta: { 'mcp/www_authenticate': [challenge] } } : {}),
    };
}

const errorMessages: Record<number, string> = {
    400: 'Kash rejected the request arguments.',
    403: 'The Kash connection has insufficient permissions for this tool or shop.',
    404: 'Kash could not find the requested resource in the connected shop.',
    409: 'The requested Kash resource is unavailable in its current state.',
    422: 'Kash cannot evaluate the request with these references or settings.',
    429: 'Kash is receiving too many requests. Retry later.',
};

async function callPartner(
    connection: PartnerConnection,
    request: PartnerRequest,
    output: z.ZodObject,
    unavailable: string,
): Promise<CallToolResult> {
    try {
        const url = new URL('/api/partner/v1' + request.path, connection.base);
        const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
        if (url.username || url.password || (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))) {
            return toolError('The Kash partner API requires HTTPS.');
        }
        for (const [key, value] of Object.entries(request.query ?? {})) {
            if (value !== undefined) url.searchParams.set(key, String(value));
        }
        url.searchParams.set('shop_id', connection.shopId);
        if (request.page?.limit !== undefined) url.searchParams.set('limit', String(request.page.limit));
        if (request.page?.cursor !== undefined) url.searchParams.set('cursor', request.page.cursor);
        const headers = {
            ...connection.headers, Accept: request.pdf ? 'application/pdf, application/json' : 'application/json',
            ...(request.pdf ? { 'Accept-Encoding': 'identity' } : {}),
            ...(request.body ? { 'Content-Type': 'application/json' } : {}),
            ...(request.idempotencyKey ? { 'Idempotency-Key': request.idempotencyKey } : {}),
            ...(request.ifMatch ? { 'If-Match': '"' + request.ifMatch + '"' } : {}),
        };
        const body = request.body ? JSON.stringify(request.body) : undefined;
        if (body && request.maxBodyBytes && Buffer.byteLength(body, 'utf8') > request.maxBodyBytes) {
            return toolError('The request exceeds ' + request.maxBodyBytes + ' bytes. Nothing was sent. Review the lines and optional fields.');
        }
        const response = await fetch(url, {
            method: request.method ?? (request.body ? 'POST' : 'GET'),
            headers,
            body,
            redirect: 'error',
            signal: AbortSignal.timeout(15000),
        });
        if (connection.oauthScopes && request.query?.delivery === 'browser'
            && response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
            await response.body?.cancel().catch(() => undefined);
            return toolError(unavailable);
        }
        if (!response.ok && connection.onFailure) {
            const body = await readJson(response).catch(() => null);
            return connection.onFailure(response.status, body?.error?.code);
        }
        if (response.status === 401) {
            return connection.onUnauthorized?.() ?? toolError('The Kash partner credential was rejected.');
        }
        if (!response.ok) {
            const error = (await readJson(response).catch(() => null))?.error;
            const code = error?.code;
            if (request.errorMessages && typeof code === 'string' && Object.hasOwn(request.errorMessages, code)) {
                // SDK clients also validate structuredContent on failures against the success schema.
                const message = request.errorMessages[code];
                return toolError('[' + code + '] ' + (typeof message === 'string' ? message : message(error, response.status)));
            }
            if (response.status === 409) {
                if (code === 'idempotency_conflict') {
                    return toolError('The key belongs to a different request. Reconcile the original operation before proceeding.');
                }
                if (request.idempotencyKey && ['operation_in_progress', 'idempotency_in_progress'].includes(code)) {
                    return toolError('Operation in progress. Check its status first. Retry only with the same key and arguments.');
                }
                return toolError('Resource conflict. Read the current state and review the changes before submitting a new request.');
            }
            if (response.status === 403 || response.status === 422) {
                if (response.status === 403 && code === 'personal_vouchers_disabled') {
                    return toolError('Personal vouchers are disabled for this shop.');
                }
                if (response.status === 422 && code === 'coupons_disabled') {
                    return toolError('Coupon management is disabled for this shop.');
                }
            }
            return toolError(errorMessages[response.status] ?? unavailable);
        }

        if (request.pdf) return await request.pdf(response);
        const payload = await readJson(response, request.query?.delivery === 'browser' ? 16_384 : undefined);
        const projection = typeof request.projection === 'function'
            ? request.projection(connection.shopId, connection.oauthScopes) : request.projection;
        const replayed = response.headers.get('Idempotency-Replayed') === 'true';
        const data: Record<string, unknown> = (projection ?? output).parse(request.captureReplay === true
            ? { ...payload, replayed } : payload);
        return withReplayNotice({ content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data },
            request.captureReplay === 'notice' && replayed);
    } catch {
        return connection.onFailure?.(503, undefined) ?? toolError(unavailable);
    }
}

export function definePartnerTool<S extends string, I extends z.ZodRawShape, O extends z.ZodRawShape>(
    name: string,
    title: string,
    description: string,
    scopes: readonly S[],
    input: I,
    output: O,
    request: (input: z.infer<z.ZodObject<I>>, oauthIssuer?: string) => PartnerRequest | { error: string },
    { mutation = false, strict = false, destructive, idempotent = true, openWorld = false, scopeAlternatives, oauthReplayKey = false, oauthInput, oauthOmit, oauthOutput, essential }: {
        essential?: {
            description?: string;
            omit?: readonly (keyof I & string)[];
            input?: Partial<Record<keyof I, z.ZodType>>;
            output?: z.ZodRawShape;
        };
        oauthReplayKey?: boolean;
        oauthInput?: Partial<Record<keyof I | 'confirmed', z.ZodType>>;
        oauthOmit?: readonly (keyof I & string)[];
        oauthOutput?: z.ZodRawShape;
        mutation?: boolean;
        openWorld?: boolean;
        strict?: boolean;
        destructive?: boolean;
        idempotent?: boolean;
        scopeAlternatives?: readonly (readonly string[])[];
    } = {},
) {
    const outputSchema = z.object(output);
    const hostedSchema = oauthOutput ? z.object(oauthOutput) : outputSchema;
    const securitySchemes = (scopeAlternatives ?? [scopes]).map(required => ({ type: 'oauth2' as const, scopes: [...required] }));
    const legacy = scopes.length === 1 ? legacyScope.get(scopes[0]) : undefined;
    if (legacy) securitySchemes.push({ type: 'oauth2', scopes: [legacy] });
    return {
        name,
        scopes,
        register(server: McpServer, resolve: ResolveConnection, oauth: boolean, unavailable: string, limited = false) {
            if (limited && mutation) throw new Error('Cannot register a mutation on Kash Essentiel');
            const profile = limited ? essential : undefined;
            const keyed = oauth && oauthReplayKey;
            const shape = { ...input, ...(oauth ? oauthInput : {}), ...profile?.input,
                ...(keyed ? { idempotency_key: partnerIdempotencyKey.min(16) } : {}) };
            if (oauth && oauthOmit) for (const key of oauthOmit) delete shape[key];
            if (profile?.omit) for (const key of profile.omit) delete shape[key];
            const responseSchema = profile?.output ? z.object(profile.output) : oauth ? hostedSchema : outputSchema;
            // A stale client must never have a different write silently accepted.
            const inputSchema = limited || strict || (oauth && mutation) ? z.strictObject(shape) : z.object(shape);
            const tool = server.registerTool(name, {
                title,
                description: profile?.description ?? description,
                inputSchema: shape as z.ZodRawShape,
                outputSchema: profile?.output ?? (oauth && oauthOutput ? oauthOutput : output),
                annotations: {
                    readOnlyHint: !mutation, destructiveHint: destructive ?? mutation, idempotentHint: keyed || idempotent, openWorldHint: openWorld,
                },
                ...(oauth ? { _meta: { securitySchemes } } : {}),
            }, async (args) => {
                const connection = await resolve(args);
                if (connection.isError) return connection;
                // The hosted replay key travels only in the HTTP header, never in the JSON body.
                const { idempotency_key, ...params } = args;
                const plan = request((keyed ? params : args) as z.infer<z.ZodObject<I>>, oauth ? connection.base : undefined);
                if ('error' in plan) return toolError(plan.error);
                if (keyed) {
                    plan.idempotencyKey = idempotency_key as string;
                    plan.captureReplay = 'notice';
                }
                return callPartner(connection, plan, responseSchema, unavailable);
            });
            tool.inputSchema = inputSchema;
        },
    };
}

// Forward only the explicit boolean validated by the hosted receipt schema.
// This marker is a protocol check, not an independent user authentication.
const receiptWrites = new Set(['stock_receive', 'purchase_order_receive', 'purchase_direct_receive',
    'stock_receipt_correct', 'stock_receipt_cancel']);

export function registerOAuthPartnerTools(
    server: McpServer,
    tools: readonly PartnerTool[],
    options: PartnerOAuthOptions,
    unavailable = serviceUnavailable,
): void {
    const { grant, issuer, serviceToken, challenge } = options;
    for (const tool of tools) {
        if (options.enabledTools && !options.enabledTools.has(tool.name)) continue;
        tool.register(server, (args) => {
            const scopes = [...new Set([...tool.scopes, ...(options.operationScopes?.(tool.name, args) ?? [])])];
            const reconnect = () => toolError('Reconnect your Kash account to use this tool.', challenge(scopes, 'invalid_token'));
            if (!grant?.shopId) return reconnect();
            if (scopes.some((scope) => !hasPartnerScope(grant.scopes, scope))) {
                return toolError('Authorize access to this Kash tool.', challenge(scopes, 'insufficient_scope'));
            }
            return {
                base: issuer,
                shopId: grant.shopId,
                oauthScopes: grant.scopes,
                headers: {
                    Authorization: 'Bearer ' + serviceToken, 'X-Kash-Mcp-Token-Ref': grant.tokenRef,
                    ...(receiptWrites.has(tool.name) && args && typeof args === 'object'
                        && 'confirmed' in args && args.confirmed === true ? { 'X-Kash-Mcp-Confirmed': tool.name } : {}),
                },
                onUnauthorized: reconnect,
            };
        }, true, unavailable, options.essential);
    }
}

export function registerStdioPartnerTools(server: McpServer, tools: readonly PartnerTool[], unavailable = serviceUnavailable): string[] {
    const key = process.env.KASH_PARTNER_API_KEY;
    if (!key || !/^kash_[a-f0-9]{64}$/.test(key)) return [];

    const base = process.env.API_BASE || 'https://kash.click';
    for (const tool of tools) {
        tool.register(server, async () => {
            const { getStdioShopId } = await import('../context.js');
            const shopId = getStdioShopId();
            if (!shopId || !/^[1-9][0-9]{0,18}$/.test(shopId)) {
                return toolError('Configure a Kash shop ID to use this tool.');
            }
            return { base, shopId, headers: { Authorization: 'Bearer ' + key } };
        }, false, unavailable);
    }
    return tools.map((tool) => tool.name);
}
