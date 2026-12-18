import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { mailboxTools } from './kashOAuthMailboxTools.js';
import { isMerchantDocumentUrl, merchantReadOutput, merchantReadResult, type MerchantView } from './merchantWorkerPrivacy.js';

const id = z.union([z.number().int().positive().safe(), z.string().regex(/^[1-9][0-9]{0,19}$/)]);
const ack = z.object({ success: z.literal(true), result: z.literal('OK') });
const created = ack.extend({ ID: id });
const sale = z.object({
    result: z.literal('ok'), orderID: id, replayed: z.boolean(), success: z.literal(true).optional(),
    articleID: id.optional(), document_url: z.string().optional(),
});
const list = z.object({
    data: z.union([z.array(z.record(z.string(), z.unknown())), z.string()]),
    partial: z.literal(true).optional(), nextCursor: z.string().optional(),
});

export function acknowledgementSchema(name: string) {
    if (name.startsWith('order_')) return undefined; // Sales have their own fiscal response.
    if (name.endsWith('_add')) return created;
    if (name.endsWith('_edit') || name.endsWith('_delete')) return ack;
}

export function checkedWorkerResult(result: CallToolResult, output: z.ZodObject, readOnly: boolean, view?: MerchantView): CallToolResult {
    if (result.isError) return result;
    const parsed = output.safeParse(result.structuredContent);
    if (!parsed.success) {
        const text = readOnly ? 'Invalid Kash response.' : 'Unconfirmed Kash result. Check the record before retrying.';
        return { isError: true, content: [{ type: 'text', text }] };
    }
    // Discard the worker's original text and metadata for protected responses.
    if (view && readOnly && merchantReadOutput(view.name)) return merchantReadResult(view, parsed.data);
    if (output !== ack && output !== created && output !== sale) return result;
    if (output === sale && (!view?.scopes.has('invoices.read') || !isMerchantDocumentUrl(parsed.data.document_url, view.issuer))) {
        delete parsed.data.document_url;
    }
    return {
        content: [{ type: 'text', text: JSON.stringify(parsed.data, null, 2) }],
        structuredContent: parsed.data,
    };
}

export function workerOutput(name: string) {
    if (Object.hasOwn(mailboxTools, name)) return mailboxTools[name].response as z.ZodObject;
    const projected = merchantReadOutput(name);
    if (projected) return projected;
    if (name.startsWith('data_list_')) return list;
    if (name === 'report_get') return z.object({ report: z.string() });
    if (name === 'order_cancel_validated') return undefined; // Has its own fiscal output.
    if (name.startsWith('order_')) return sale;
    const acknowledgement = acknowledgementSchema(name);
    if (acknowledgement) return acknowledgement;
    throw new Error('Missing Kash worker contract for ' + name);
}
