import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { isMerchantDocumentUrl } from '../support/merchantWorkerPrivacy.js';
import { definePartnerTool } from '../support/partnerDomainTools.js';

const scopes = ['sales.read', 'invoices.read'] as const;
const orderId = z.number().int().safe().positive();
const orderID = z.union([orderId, z.string().regex(/^[1-9][0-9]{0,15}$/).refine(value => Number.isSafeInteger(Number(value)))])
    .describe('Order ID in the connected shop.');
const types = ['quote', 'order_form', 'delivery_note', 'priceless_receipt', 'expense_note'] as const;
const documentID = z.enum([...types, 'pdf']);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const contentType = z.literal('application/pdf');
const document = z.object({
    id: documentID, type: z.enum([...types, 'invoice', 'credit_note']),
    format: z.enum(['pdf', 'factur_x']), content_type: contentType,
    availability: z.enum(['available', 'unavailable']),
    download_path: z.string().regex(/^\/api\/partner\/v1\/(orders|invoices)\/[1-9][0-9]*\/documents\/[a-z_]+\?shop_id=[1-9][0-9]*$/).nullable(),
});
const list = z.object({
    order_id: orderId, version: hash, documents: z.array(document).max(documentID.options.length),
});

function listProjection(order: number, shopId: string) {
    return z.object({
        data: list.refine(value => {
            if (value.order_id !== order || new Set(value.documents.map(file => file.id)).size !== value.documents.length) return false;
            return value.documents.every(file => {
                const invoice = file.id === 'pdf';
                if (invoice ? file.type !== 'invoice' && file.type !== 'credit_note' : file.type !== file.id) return false;
                const route = invoice ? 'invoices' : 'orders';
                const path = '/api/partner/v1/' + route + '/' + order + '/documents/' + file.id + '?shop_id=' + shopId;
                return file.download_path === (file.availability === 'available' ? path : null);
            });
        }),
    });
}

const maxSize = 4 * 1024 * 1024;
const file = z.object({
    order_id: orderId, document_id: documentID, filename: z.string().min(1).max(255),
    content_type: contentType, size: z.number().int().min(12).max(maxSize), version: hash, sha256: hash,
});
const errorMessages = {
    order_not_found: 'No matching order was found in the connected shop.',
    document_not_found: 'The requested document is not available for this order. Check order_document_list.',
    document_unavailable: 'Kash cannot currently produce this document. Retry later.',
};
const invalid = 'Kash returned an invalid or incomplete PDF. The file was discarded.';
const tooLarge = 'This PDF exceeds the 4 MiB MCP limit. Use the authenticated Kash HTTP API to retrieve the document.';

function failure(message: string): CallToolResult {
    return { isError: true, content: [{ type: 'text', text: message }] };
}

function filename(header: string | null, fallback: string) {
    // Use the attachment name only as display metadata. Never use it as a file path or as a URI.
    const ascii = header?.match(/(?:^|;)\s*filename="([^"]+)"/i)?.[1];
    if (ascii && /^[a-zA-Z0-9][a-zA-Z0-9_ .()-]{0,250}\.pdf$/i.test(ascii) && !ascii.includes('..')) return ascii;
    return fallback;
}

async function download(response: Response, order: number, documentId: z.infer<typeof documentID>, expected?: string): Promise<CallToolResult> {
    const { headers, body } = response;
    const type = headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    const version = headers.get('x-document-version');
    const digest = headers.get('x-document-sha256');
    const length = headers.get('content-length');
    if (!body) return failure(invalid);
    const reader = body.getReader();
    try {
        if (response.status !== 200 || type !== 'application/pdf'
            || !hash.safeParse(version).success || !hash.safeParse(digest).success) return failure(invalid);
        if (expected !== undefined && expected !== version) {
            return failure('The order changed. Review order_document_list again and use its current version.');
        }
        if (length !== null && (!/^[0-9]+$/.test(length) || Number(length) < 12)) return failure(invalid);
        if (length !== null && Number(length) > maxSize) return failure(tooLarge);
        // Keep a hard limit even for chunked responses or a missing Content-Length.
        const chunks: Uint8Array[] = [];
        let size = 0;
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > maxSize) return failure(tooLarge);
            chunks.push(value);
        }
        const bytes = Buffer.concat(chunks, size);
        if (size < 12 || (length !== null && Number(length) !== size)
            || bytes.subarray(0, 5).toString('latin1') !== '%PDF-'
            || createHash('sha256').update(bytes).digest('hex') !== digest) return failure(invalid);

        const data = file.parse({
            order_id: order, document_id: documentId, content_type: type,
            filename: filename(headers.get('content-disposition'), 'kash-' + order + '-' + documentId + '.pdf'),
            size, sha256: digest, version,
        });
        const uri = 'kash://partner/orders/' + order + '/documents/' + documentId + '/' + digest;
        return {
            content: [
                { type: 'text', text: JSON.stringify({ data }) },
                { type: 'resource', resource: { uri, mimeType: type, blob: bytes.toString('base64') } },
            ],
            structuredContent: { data },
        };
    } catch {
        return failure(invalid);
    } finally {
        await reader.cancel().catch(() => undefined);
    }
}

export function hostedOrderDocumentDownload(issuer: string) {
    const link = z.object({
        order_id: orderId, document_id: documentID, version: hash,
        open_url: z.string().refine(value => isMerchantDocumentUrl(value, issuer)),
        expires_at: z.iso.datetime(),
    });
    return definePartnerTool('order_document_download', 'Open a commercial document in Kash',
        'Return a temporary link for the connected Kash user. Show the link to the user without fetching it.',
        scopes, {
            orderID, documentID, version: hash.optional().describe('Require this order version from order_document_list.'),
        }, { data: link }, ({ orderID, documentID, version }) => ({
            path: '/orders/' + orderID + '/documents/' + documentID, query: { delivery: 'browser' }, errorMessages,
            projection: z.object({ data: link.refine(row => {
                const ttl = Date.parse(row.expires_at) - Date.now();
                return row.order_id === Number(orderID) && row.document_id === documentID
                    && (!version || row.version === version) && ttl > 0 && ttl <= 630_000;
            }) }),
        }), { strict: true });
}

export const orderDocumentTools = [
    definePartnerTool('order_document_list', 'List commercial documents for an order',
        'List available PDF formats for one order. Check availability and use its document ID and the order version with order_document_download.',
        scopes, { orderID }, { data: list }, ({ orderID }) => ({
            path: '/orders/' + orderID + '/documents', errorMessages,
            projection: shopId => listProjection(Number(orderID), shopId),
        }), { strict: true }),
    definePartnerTool('order_document_download', 'Download one commercial document',
        'Retrieve a verified PDF up to 4 MiB as an embedded resource. Use an available document ID from order_document_list. The pdf ID identifies an invoice or credit note.',
        scopes, {
            orderID, documentID, version: hash.optional().describe('Require this order version from order_document_list.'),
        }, { data: file }, ({ orderID, documentID, version }) => ({
            path: '/orders/' + orderID + '/documents/' + documentID, errorMessages,
            pdf: response => download(response, Number(orderID), documentID, version),
        }), { strict: true }),
];
