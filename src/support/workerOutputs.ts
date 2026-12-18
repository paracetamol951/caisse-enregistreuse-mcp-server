import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { mailboxTools } from './kashOAuthMailboxTools.js';

const id = z.union([z.number().int().positive().safe(), z.string().regex(/^[1-9][0-9]{0,19}$/)]);
const ack = z.object({ success: z.literal(true), result: z.literal('OK') });
const created = ack.extend({ ID: id });
const sale = z.object({
    result: z.literal('ok'), orderID: id, replayed: z.boolean(), success: z.literal(true).optional(),
    articleID: id.optional(), receiptLink: z.string().optional(), invoice: z.string().optional(),
    quote: z.string().optional(),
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

export function checkedWorkerResult(result: CallToolResult, output: z.ZodObject, readOnly: boolean): CallToolResult {
    if (result.isError) return result;
    const parsed = output.safeParse(result.structuredContent);
    if (!parsed.success) {
        const text = readOnly ? 'Invalid Kash response.' : 'Unconfirmed Kash result. Check the record before retrying.';
        return { isError: true, content: [{ type: 'text', text }] };
    }
    // Rebuild both representations for merchant OAuth sales. Old workers and
    // journal replays may still carry checkout links. STDIO uses its own path.
    if (output !== ack && output !== created && output !== sale) return result;
    return {
        content: [{ type: 'text', text: JSON.stringify(parsed.data, null, 2) }],
        structuredContent: parsed.data,
    };
}

export function workerOutput(name: string) {
    if (Object.hasOwn(mailboxTools, name)) return mailboxTools[name].response as z.ZodObject;
    if (name.startsWith('data_list_')) return list;
    if (name === 'order_detail') return z.looseObject({ id: id.optional(), orderID: id.optional() });
    if (name === 'account_show_infos') return z.looseObject({ shopID: id.optional() });
    if (name === 'report_get') return z.object({ report: z.string() });
    if (name === 'order_cancel_validated') return undefined; // Has its own fiscal output.
    if (name.startsWith('order_')) return sale;
    const acknowledgement = acknowledgementSchema(name);
    if (acknowledgement) return acknowledgement;
    throw new Error('Missing Kash worker contract for ' + name);
}
