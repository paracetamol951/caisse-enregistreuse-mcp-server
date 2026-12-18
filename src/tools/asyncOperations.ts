import { merchantFileFields } from '../support/merchantWorkerPrivacy.js';
import { readJson } from '../support/responseBody.js';
import { createHash } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { getStdioShopId } from '../context.js';
import type { KashOAuthGrant } from '../support/kashOAuthTools.js';

export const asyncOperationToolNames = {
    exportSales: 'export_sales_async',
    exportData: 'export_data_async',
    prepareCustomers: 'prepare_customer_import',
    confirmCustomers: 'confirm_customer_import',
    prepareImport: 'prepare_catalog_import',
    confirmImport: 'confirm_catalog_import',
    status: 'get_async_operation',
    result: 'get_async_operation_result',
} as const;

const exportScopes = {
    sales: ['reports.read'], sales_lines: ['sales.read'], payments: ['sales.read', 'payments.read'],
    vat: ['reports.read'], purchase_orders: ['purchase_orders.read'], expenses: ['expenses.read'],
    catalog: ['catalog.read'], customers: ['customers.read'],
} as const;
type OperationScope = (typeof exportScopes)[keyof typeof exportScopes][number] | 'catalog.write' | 'customers.write';
// Sales and VAT use the same grant. Present each alternative only once.
const exportGrants = [...new Map(Object.values(exportScopes).map(scopes => [scopes.join(' '), scopes])).values()];
const operationType = z.enum(Object.keys(exportScopes) as (keyof typeof exportScopes)[]);
const operationKind = z.enum(['export', 'import']);
const submissionKey = z.string().regex(/^[A-Za-z0-9._:-]{16,128}$/)
    .describe('Stable key for this submission, such as a UUID. Keep the same key and arguments when retrying.');
const operationId = z.string().regex(/^[a-f0-9]{32}$/).describe('ID returned when the operation was queued.');
const previewToken = z.string().regex(/^[a-f0-9]{64}$/).describe('Reference from the exact import preview approved by the merchant.');
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const MAX_IMPORT_BASE64 = 4 * Math.ceil(1048576 / 3);

const exportInput = z.object({
    from: day.describe('First local business date to include, YYYY-MM-DD.'),
    to: day.describe('First local business date to exclude, YYYY-MM-DD. Maximum range: 366 days.'),
    cashbox_id: z.number().int().positive().safe().optional().describe('Limit the export to one Kash cashbox.'),
    idempotencyKey: submissionKey,
}).strict();
const dataInput = z.object({
    type: operationType,
    format: z.enum(['csv', 'jsonl']).optional().describe('CSV by default. JSON Lines keeps original text values.'),
    parameters: z.object({
        from: day.optional(), to: day.optional(),
        cashbox_id: z.number().int().safe().optional(),
        department_id: z.number().int().nonnegative().safe().optional(),
        group_id: z.number().int().positive().safe().optional(),
        supplier_id: z.number().int().positive().safe().optional(),
        status: z.enum(['all', 'due', 'late', 'paid']).optional(),
    }).strict().describe('Use {} for catalog or customers, optionally filtering by department_id or group_id. All other types require from inclusive and to exclusive. Use cashbox_id for sales, sales_lines, payments or vat, supplier_id for purchase_orders and status for expenses.'),
    idempotencyKey: submissionKey,
    confirm: z.literal(true).describe('Confirm the user requested this export of shop data.'),
}).strict();
const prepareInput = z.object({
    templateVersion: z.union([z.literal(1), z.literal(2)]).optional()
        .describe('Catalog v2 adds barcode, unit_id and shop_hidden. The traditional five columns remain required.'),
    columns: z.array(z.string().min(1).max(40)).min(1).max(16).optional()
        .describe('Column names in exact CSV header order. Checked during analysis.'),
    contentBase64: z.string().min(4).max(MAX_IMPORT_BASE64)
        .regex(/^[A-Za-z0-9+/]+={0,2}$/)
        .describe('Original Kash CSV bytes encoded as Base64, up to 1 MiB decoded.'),
    idempotencyKey: submissionKey,
}).strict();
const customerInput = prepareInput.extend({ templateVersion: z.literal(1).optional() });
const confirmInput = z.object({
    operationId,
    previewToken,
    apply: z.literal(true).describe('Set to true only when the user explicitly authorizes applying this exact preview.'),
}).strict();
const statusFields = {
    operationId,
    operationKind,
    operationType: operationType.optional().describe('Repeat the submitted type. Defaults to sales for exports and catalog for imports.'),
};
const statusInput = z.object(statusFields).strict();
const resultInput = z.object({
    ...statusFields,
    part: z.number().int().min(1).max(32).optional().describe('Export only. Retrieve one part from the returned manifest, starting at 1.'),
    after: z.number().int().nonnegative().safe().optional().describe('Import only. Reuse nextAfter from the previous result page.'),
    limit: z.number().int().min(1).max(200).optional().describe('Import only. Number of preview or result lines to fetch.'),
}).strict();
const envelope = z.object({ data: z.record(z.string(), z.unknown()) });
const importResult = z.object({
    id: operationId,
    state: z.enum(['queued', 'running', 'awaiting_confirmation', 'succeeded', 'partial', 'failed']),
    summary: z.unknown(),
    rows: z.array(z.record(z.string(), z.unknown())).max(200),
    nextAfter: z.number().int().nonnegative().nullable(),
});
const operationOutput = z.looseObject({ id: operationId, state: importResult.shape.state });
const partInfo = z.object({
    part: z.number().int().positive(), rows: z.number().int().nonnegative(), size: z.number().int().positive(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
const exportFile = z.object({
    ...partInfo.partial().shape,
    id: operationId,
    state: z.literal('succeeded'),
    filename: z.string().min(1).max(255),
    mediaType: z.string().min(1).max(255),
    contentBase64: z.string().max(4 * Math.ceil(4194304 / 3)),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
});

const manifest = exportFile.omit({ contentBase64: true, part: true }).extend({
    rows: z.number().int().nonnegative(), size: z.number().int().positive(), expiresAt: z.string(),
    parts: z.array(partInfo).min(2).max(32),
});

const customerPart = partInfo.omit({ sha256: true });
const customerExport = z.object({
    id: operationId, state: z.literal('succeeded'), customerProjection: z.literal('contacts-v1'),
    format: z.enum(['csv', 'jsonl']), rows: z.number().int().nonnegative(),
});
const customerParts = z.array(customerPart).min(2).max(32)
    .refine(parts => parts.every((entry, index) => entry.part === index + 1));
const customerStatus = z.object({
    id: operationId, state: importResult.shape.state,
    kind: z.literal('export'), type: z.literal('customers'), format: customerExport.shape.format,
    createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(), expiresAt: z.iso.datetime().nullable(),
    summary: z.object({ rows: customerExport.shape.rows.optional(), parts: customerParts.optional() }).optional(),
    error: z.object({ code: z.string().regex(/^[a-z0-9_]{1,100}$/) }).optional(),
});

type OperationRequest = (
    | { path: '/exports' | '/imports'; operationId?: never }
    | { path: string; operationId: string }
) & {
    scopes: readonly OperationScope[];
    expectedType?: string;
    expectedKind?: 'import' | 'export';
    part?: number;
    body?: Record<string, unknown>;
    idempotencyKey?: string;
    after?: number;
    limit?: number;
    result?: z.infer<typeof operationKind>;
};

type Send = (request: OperationRequest) => Promise<CallToolResult>;

export function asyncOperationScopes(name: string, args?: unknown): OperationScope[] {
    const input = typeof args === 'object' && args !== null ? args as Record<string, unknown> : {};
    switch (name) {
        case asyncOperationToolNames.exportSales: return ['reports.read'];
        case asyncOperationToolNames.prepareImport: return ['catalog.read'];
        case asyncOperationToolNames.confirmImport:
            return input.templateVersion === 2 ? ['catalog.read', 'catalog.write'] : ['catalog.write'];
        case asyncOperationToolNames.prepareCustomers: return ['customers.read'];
        case asyncOperationToolNames.confirmCustomers: return ['customers.read', 'customers.write'];
        case asyncOperationToolNames.exportData:
        case asyncOperationToolNames.status:
        case asyncOperationToolNames.result: {
            const kind = input.operationKind;
            const type = operationType.safeParse(name === asyncOperationToolNames.exportData
                ? input.type : input.operationType ?? (kind === 'export' ? 'sales' : kind === 'import' ? 'catalog' : null));
            return type.success ? [...exportScopes[type.data]] : [];
        }
        default: return [];
    }
}

function lookup(operationId: string, kind: 'import' | 'export', type?: keyof typeof exportScopes) {
    const expectedType = type ?? (kind === 'import' ? 'catalog' : 'sales');
    return { operationId, path: '/operations/' + operationId, expectedKind: kind, expectedType, scopes: exportScopes[expectedType] };
}

function errorResult(text: string, authChallenge?: string): CallToolResult {
    return {
        isError: true,
        content: [{ type: 'text', text }],
        ...(authChallenge ? { _meta: { 'mcp/www_authenticate': [authChallenge] } } : {}),
    };
}

function registerTools(server: McpServer, send: Send, oauth: boolean): void {
    function register<Shape extends z.ZodRawShape>(
        name: string,
        title: string,
        description: string,
        input: z.ZodObject<Shape, z.core.$strict>,
        handler: (args: z.infer<typeof input>) => Promise<CallToolResult>,
    ): void {
        // Queuing an export or preview persists work, even under a read scope.
        const reads = name === asyncOperationToolNames.status || name === asyncOperationToolNames.result;
        const appliesImport = name === asyncOperationToolNames.confirmImport || name === asyncOperationToolNames.confirmCustomers;
        const scopes = asyncOperationScopes(name);
        const tool = server.registerTool(name, {
            title,
            description,
            inputSchema: input.shape as z.ZodRawShape,
            outputSchema: operationOutput,
            annotations: {
                readOnlyHint: reads,
                destructiveHint: appliesImport,
                idempotentHint: true,
                openWorldHint: name === asyncOperationToolNames.confirmImport,
            },
            ...(oauth ? {
                _meta: { securitySchemes: (scopes.length ? [scopes] : exportGrants)
                    .map((scope) => ({ type: 'oauth2', scopes: scope })) },
            } : {}),
        }, (args) => handler(args as z.infer<typeof input>));
        // Preserve strict argument validation when the SDK wraps the raw shape.
        tool.inputSchema = input;
    }

    const salesInput = oauth ? exportInput.extend({ confirm: dataInput.shape.confirm }) : exportInput;
    register(asyncOperationToolNames.exportSales, 'Queue a Kash sales export',
        'Queue a CSV export of validated sales for the selected shop. Returns an operation ID for status and file retrieval.',
        salesInput, ({ idempotencyKey, from, to, cashbox_id }) => send({
            path: '/exports',
            scopes: ['reports.read'],
            body: { type: 'sales', format: 'csv', parameters: { from, to, cashbox_id } },
            idempotencyKey,
        }));

    register(asyncOperationToolNames.exportData, 'Queue a Kash data export',
        'Export the selected data only on explicit request. Use from/to for up to 366 days (360 for vat). Retrieve the file or manifest with get_async_operation_result.',
        dataInput, ({ type, format, parameters, idempotencyKey }) => send({
            path: '/exports', scopes: exportScopes[type], body: { type, format: format ?? 'csv', parameters }, idempotencyKey,
        }));

    register(asyncOperationToolNames.prepareImport, 'Preview a Kash catalog import',
        'Queue analysis of a catalog CSV. Fetch the operation and paginated preview, then ask the user before applying it.',
        prepareInput, ({ idempotencyKey, ...csv }) => send({
            path: '/imports', scopes: ['catalog.read'], body: { type: 'catalog', format: 'csv', ...csv }, idempotencyKey,
        }));

    register(asyncOperationToolNames.prepareCustomers, 'Preview a Kash customer import',
        'Preview a UTF-8 CSV using customer fields such as nom, prenom, email, telephone. Include id for updates. Empty cells leave existing values unchanged. Review all rows before asking for approval.'
            + (oauth ? ' Omit address comments.' : ''),
        customerInput, ({ idempotencyKey, ...csv }) => {
            if (oauth) {
                // Reject the excluded column before forwarding. PHP also checks
                // the normalized header using the actual CSV importer.
                const header = Buffer.from(csv.contentBase64, 'base64').toString('utf8').split(/[\r\n]/, 1)[0];
                if (/commentaireadresse/i.test(header) || csv.columns?.some(name => /^commentaireadresse$/i.test(name.trim()))) {
                    return Promise.resolve(errorResult('Remove address comments from the customer CSV and try again.'));
                }
            }
            return send({
                path: '/imports', scopes: ['customers.read'], body: { type: 'customers', format: 'csv', ...csv }, idempotencyKey,
            });
        });

    register(asyncOperationToolNames.confirmImport, 'Apply a Kash catalog import',
        'Queue this exact catalog preview only after the user explicitly approves its changes.',
        confirmInput.extend({ templateVersion: prepareInput.shape.templateVersion }),
        ({ operationId, previewToken, templateVersion }) => send({
            operationId, path: '/operations/' + operationId + '/confirm',
            scopes: asyncOperationScopes(asyncOperationToolNames.confirmImport, { templateVersion }),
            expectedType: 'catalog', body: { previewToken },
        }));

    register(asyncOperationToolNames.confirmCustomers, 'Apply a Kash customer import',
        'Queue this exact customer preview only after the user explicitly approves its changes.',
        confirmInput, ({ operationId, previewToken }) => send({
            operationId, path: '/operations/' + operationId + '/confirm', scopes: ['customers.read', 'customers.write'],
            expectedType: 'customers', body: { previewToken },
        }));

    register(asyncOperationToolNames.status, 'Get a Kash operation status',
        'Read the status, summary, and any failure reason. Import previews awaiting confirmation also return a preview token.',
        statusInput, ({ operationId, operationKind, operationType }) => send(lookup(operationId, operationKind, operationType)));

    register(asyncOperationToolNames.result, 'Get a Kash operation result',
        (oauth ? 'Customer exports return a private Kash link or a list of parts. Request a link per part. Never fetch or forward these links. Other exports return a file or manifest.'
            : 'Retrieve an export as an embedded file or a manifest.') + ' For imports, read one page of preview rows or final outcomes.',
        resultInput, ({ operationId, operationKind, operationType, after, limit, part }) => {
            if (operationKind === 'export' && (after !== undefined || limit !== undefined)) {
                return Promise.resolve(errorResult('Pagination applies to import results.'));
            }
            if (operationKind === 'import' && part !== undefined) {
                return Promise.resolve(errorResult('Parts apply to exported files.'));
            }
            const request = lookup(operationId, operationKind, operationType);
            return send({ ...request, path: request.path + '/result', result: operationKind, after, limit, part });
        });
}

async function requestOperation(
    base: string,
    shopId: string,
    headers: Record<string, string>,
    request: OperationRequest,
    reconnect?: () => CallToolResult,
): Promise<CallToolResult> {
    try {
        const url = new URL('/api/partner/v1' + request.path, base);
        const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
        if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
            return errorResult('The Kash partner API requires HTTPS.');
        }
        const hosted = 'X-Kash-Mcp-Token-Ref' in headers;
        const hostedCustomers = hosted && request.expectedType === 'customers';
        const customerDownload = hostedCustomers && request.result === 'export';
        url.searchParams.set('shop_id', shopId);
        if (customerDownload) url.searchParams.set('delivery', 'browser');
        if (request.part !== undefined) url.searchParams.set('part', String(request.part));
        if (request.after !== undefined) url.searchParams.set('after', String(request.after));
        if (request.limit !== undefined) url.searchParams.set('limit', String(request.limit));
        const response = await fetch(url, {
            method: request.body ? 'POST' : 'GET',
            headers: {
                ...headers,
                Accept: 'application/json',
                ...(request.expectedType ? { 'X-Kash-Async-Type': request.expectedType } : {}),
                ...(request.body ? { 'Content-Type': 'application/json' } : {}),
                ...(request.idempotencyKey ? { 'Idempotency-Key': request.idempotencyKey } : {}),
            },
            body: request.body ? JSON.stringify(request.body) : undefined,
            signal: AbortSignal.timeout(15000),
            redirect: 'error',
        });
        if (!response.ok) {
            if (response.status === 401) return reconnect?.() ?? errorResult('The Kash partner credential was rejected.');
            if (response.status === 403) return errorResult('The Kash connection lacks permission for this operation.');
            if (response.status === 404) return errorResult('Kash could not find this operation in the selected shop.');
            if (response.status === 409) return errorResult('Kash reported a conflict. Check the operation status and retry with the same submission key only for the same request.');
            if (response.status === 410) return errorResult('The Kash operation or its result has expired.');
            if (response.status === 413) return errorResult('The file exceeds the size limit.');
            if (response.status === 429) return errorResult('Kash is receiving too many requests. Retry the same request later.');
            if (response.status < 500) return errorResult('Kash rejected the request. Check the inputs and operation status.');
            return errorResult('The Kash partner API is temporarily unavailable. Check the operation status before retrying.');
        }

        if (customerDownload && response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
            await response.body?.cancel().catch(() => undefined);
            return errorResult('Kash could not issue a private download link.');
        }
        const reply = envelope.parse(await readJson(response, customerDownload ? 16_384 : undefined)).data;
        if (request.operationId !== undefined && reply.id !== request.operationId) {
            return errorResult('Kash returned a different operation. Check the requested operation before retrying.');
        }
        if (hosted && !request.result && (request.body?.type === 'customers' && request.path === '/exports'
            || hostedCustomers && request.expectedKind === 'export' || reply.kind === 'export' && reply.type === 'customers')) {
            if (reply.state === 'expired') return errorResult('The customer export has expired. Request a new export.');
            const data = customerStatus.parse(reply);
            return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
        }
        if (hostedCustomers && request.result === 'import') {
            // Legacy previews and skipped rows may contain the old address.
            const data = importResult.parse(reply);
            for (const row of data.rows) {
                for (const fields of [row.before, row.after]) {
                    if (fields && typeof fields === 'object') Reflect.deleteProperty(fields, 'commentaireadresse');
                }
            }
            return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
        }
        if (request.result !== 'export') {
            const data = request.result === 'import' ? importResult.parse(reply) : operationOutput.parse(reply);
            return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
        }

        // A previous PHP release may return contact data as an embedded resource.
        // Never allow a customer file into the generic download branch.
        if (customerDownload) {
            const data = reply.parts !== undefined && request.part === undefined
                ? customerExport.extend({ parts: customerParts }).parse(reply)
                : customerExport.extend({ part: partInfo.shape.part.optional(), ...merchantFileFields(base) })
                    .refine(file => file.part === request.part).parse(reply);
            return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
        }
        if (hosted && (reply.customerProjection !== undefined || reply.type === 'customers'
            || (typeof reply.filename === 'string' && reply.filename.startsWith('customers.')))) {
            return errorResult('Select customers as the export type to obtain a private link.');
        }
        if (reply.parts !== undefined && request.part === undefined) {
            const data = manifest.parse(reply);
            return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
        }
        const file = exportFile.parse(reply);
        if (file.part !== request.part || createHash('sha256').update(Buffer.from(file.contentBase64, 'base64')).digest('hex') !== file.sha256) {
            return errorResult('The returned export file or part failed its integrity check.');
        }
        const { contentBase64, ...metadata } = file;
        const uri = 'kash://partner/operations/' + file.id + '/result' + (file.part ? '?part=' + file.part : '');
        return {
            content: [
                { type: 'text', text: JSON.stringify(metadata) },
                { type: 'resource', resource: { uri, mimeType: file.mediaType, blob: contentBase64 } },
            ],
            structuredContent: metadata,
        };
    } catch {
        return errorResult('The Kash partner API could not complete the request. Check its status or retry the same submission with the same key.');
    }
}

export function registerOAuthAsyncOperationTools(
    server: McpServer,
    options: {
        grant?: KashOAuthGrant;
        issuer: string;
        serviceToken: string;
        challenge(scopes: string[], error?: string): string;
    },
): void {
    const { grant, issuer, serviceToken, challenge } = options;
    registerTools(server, async (request) => {
        const scopes = [...request.scopes];
        const reconnect = () => errorResult('Reconnect your Kash account to use this tool.', challenge(scopes, 'invalid_token'));
        if (!grant?.shopId) return reconnect();
        if (scopes.some(scope => !grant.scopes.has(scope))) {
            return errorResult('Authorize access to this Kash tool.', challenge(scopes, 'insufficient_scope'));
        }
        return requestOperation(issuer, grant.shopId, {
            Authorization: 'Bearer ' + serviceToken,
            'X-Kash-Mcp-Token-Ref': grant.tokenRef,
        }, request, reconnect);
    }, true);
}

export function registerStdioAsyncOperationTools(server: McpServer): string[] {
    const key = process.env.KASH_PARTNER_API_KEY;
    if (!key || !/^kash_[a-f0-9]{64}$/.test(key)) return [];

    registerTools(server, async (request) => {
        const shopId = getStdioShopId();
        if (!shopId || !/^[1-9][0-9]{0,18}$/.test(shopId)) {
            return errorResult('Configure a Kash shop ID to use partner operations.');
        }
        return requestOperation(process.env.API_BASE || 'https://kash.click', shopId, {
            Authorization: 'Bearer ' + key,
        }, request);
    }, false);
    return Object.values(asyncOperationToolNames);
}
