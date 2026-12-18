import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { get, postForm } from './http.js';
import type { WorkerMethod } from './kashOAuthWorker.js';

export const mailboxScopes = ['mailbox.read', 'mailbox.write', 'mailbox.send'] as const;

type MailboxScope = typeof mailboxScopes[number];
type MailboxTool = {
    scope: MailboxScope;
    method: WorkerMethod;
    worker: string;
    idempotency?: boolean;
    title: string;
    description: string;
    inputSchema: Record<string, z.ZodType>;
    response: z.ZodType<Record<string, unknown>>;
    validate?(input: Record<string, unknown>): string | undefined;
    annotations?: ToolAnnotations;
};

const id = z.number().int().positive().safe();
const count = z.number().int().nonnegative().safe();
const inputId = z.union([id, z.string().regex(/^[1-9][0-9]{0,18}$/)]);
const box = z.enum(['inbox', 'sent']).describe('Use the mailbox that supplied the message or attachment ID.');
const folderId = z.union([inputId, z.literal(0), z.literal('0')]).describe('Folder ID, or 0 for the main inbox.');
const folderName = z.string().trim().min(1).max(80).regex(/^[^\u0000-\u001f\u007f]+$/);
const status = z.enum(['sending', 'sent', 'delivered', 'failed', 'bounced', 'spam_complaint']);
// PHP serializes an empty status map as []. Normalize only that input before
// validation so MCP can publish the object schema without an output transform.
const sentStatuses = z.preprocess(
    values => Array.isArray(values) && values.length === 0 ? {} : values,
    z.partialRecord(status, count),
);
const timestamp = z.string().regex(/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(?:\.\d{1,6})?Z?$/).nullish();
const privateLink = /\/oauth\/(?:mailbox\/(?:message|attachment|approve)|merchant-file|order-document)\?/i;
const linkFields = {
    open_url: z.string(),
    expires_at: z.iso.datetime().refine(value => {
        const ttl = Date.parse(value) - Date.now();
        return ttl > 0 && ttl <= 630000;
    }),
};
const requestKey = z.string().regex(/^[a-f0-9]{32,64}$/)
    .describe('Random 32 to 64 lowercase hexadecimal characters. Reuse this key and the same arguments to check the status after approval.');
const body = z.string().refine((value) => {
    const text = value.trim();
    return text.length > 0 && Buffer.byteLength(text, 'utf8') <= 20000
        && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\p{Cs}]/u.test(value);
}, 'Use plain text up to 20,000 UTF-8 bytes. Tabs and line breaks are allowed.')
    .transform((value) => value.trim());
const subject = z.string().trim().min(1).regex(/^[^\u0000-\u001f\u007f]+$/)
    .refine((value) => Buffer.byteLength(value, 'utf8') <= 998, 'Keep the subject within 998 UTF-8 bytes.');
const date = z.union([z.string().date(), z.string().datetime({ offset: false, precision: 0 })]).optional()
    .describe('UTC date (YYYY-MM-DD) or UTC timestamp (YYYY-MM-DDTHH:MM:SSZ).');
const listFilters = {
    page: z.number().int().min(1).max(1000000).optional(),
    per_page: z.number().int().min(1).max(100).optional(),
    search: z.string().trim().regex(/^[^\u0000-\u001f\u007f]*$/)
        .refine((value) => Buffer.byteLength(value, 'utf8') <= 200).optional(),
    status: status.optional().describe('Delivery status. Only applies to sent messages.'),
    from: date,
    to: date,
};

const mailboxCounts = z.object({ total: count, unread: count });
const message = z.object({
    id,
    box,
    sent_at: timestamp,
    received_at: timestamp,
    read_at: timestamp,
    replied_at: timestamp,
    read: z.boolean().optional(),
    replied: z.boolean().optional(),
    folder_id: id.nullable().optional(),
    reply_outbox_id: id.nullable().optional(),
    created_at: timestamp,
    status: status.optional(),
    delivered_at: timestamp,
    failed_at: timestamp,
    status_at: timestamp,
    reply_inbound_id: id.nullable().optional(),
    delivery_confirmed: z.boolean().optional(),
});
const attachment = z.object({
    id: id.nullable(),
    content_length: count.nullish(),
    content_type: z.enum(['application/pdf', 'image/jpeg', 'image/png', 'image/gif', 'text/plain', 'text/csv',
        'application/zip', 'application/octet-stream']).optional(),
    available: z.boolean(),
});
const messageList = z.object({
    box, messages: z.array(message).max(100), total: count, page: id, per_page: id, pages: count, has_more: z.boolean(),
});
const folderAck = z.object({ folder_id: id });
const approvalResponse = z.object({
    approval_required: z.boolean(),
    request_id: z.string().regex(/^[a-f0-9]{64}$/),
    status: z.enum(['pending', 'sending', 'sent', 'simulated', 'unknown', 'declined', 'expired', 'failed']),
    expires_at: count,
    approval_url: z.string().optional(),
    message_id: id.optional(),
    error_code: z.literal('email_quota').optional(),
});
type Approval = z.infer<typeof approvalResponse>;

const read = (tool: Omit<MailboxTool, 'scope' | 'method'>): MailboxTool => ({ ...tool, scope: 'mailbox.read', method: 'GET' });
const write = (tool: Omit<MailboxTool, 'scope' | 'method'>): MailboxTool => ({ ...tool, scope: 'mailbox.write', method: 'POST', idempotency: true });
const send = (tool: Omit<MailboxTool, 'scope' | 'method' | 'response'>): MailboxTool =>
    ({ ...tool, scope: 'mailbox.send', method: 'POST', response: approvalResponse, annotations: { idempotentHint: true } });

export const mailboxTools: Record<string, MailboxTool> = {
    mailbox_get: read({
        worker: 'getMailbox', title: 'Get Kash mailbox',
        description: 'Read the connected shop’s mailbox address, availability and message counts.',
        inputSchema: {},
        response: z.object({
            mailbox: z.object({
                address: z.string().nullable(),
                sender_address: z.string().nullable(),
                sending_enabled: z.boolean(),
                provisioned: z.boolean().optional(),
                all: mailboxCounts, inbox: mailboxCounts,
                sent: z.object({ total: count, statuses: sentStatuses }),
            }),
        }),
    }),
    mailbox_list_messages: read({
        worker: 'getMailboxMessages', title: 'List Kash mailbox messages',
        description: 'Find inbox or sent messages by date, status or a user-supplied search. Return IDs and states. The merchant reads the selected message privately in Kash.',
        inputSchema: {
            box: box.default('inbox'), ...listFilters,
            folder_id: z.union([folderId, z.literal('all')]).optional(),
            read: z.boolean().optional(), replied: z.boolean().optional(),
        },
        response: messageList,
        validate(input) {
            if (input.box === 'inbox' && input.status !== undefined) return 'Use the delivery status filter with sent messages.';
            if (input.box === 'sent' && (input.folder_id !== undefined || input.read !== undefined || input.replied !== undefined)) {
                return 'Use folder and read or reply filters with inbox messages.';
            }
        },
    }),
    mailbox_get_message: read({
        worker: 'getMailboxMessage', title: 'Open a message in Kash',
        description: 'Get status, attachment IDs and a private link for the merchant to read one message in Kash. Never fetch or forward the link. Leaves the message unread if it was unread.',
        inputSchema: { id: inputId, box },
        response: z.object({
            message: message.extend({
                ...linkFields,
                attachment_count: count.optional(),
                attachments: z.array(attachment).max(25).optional(),
            }),
        }),
    }),
    mailbox_list_replies: read({
        worker: 'getMailboxReplies', title: 'List replies to a Kash mailbox message',
        description: 'List outgoing reply attempts linked to one inbox message, including failed attempts.',
        inputSchema: { message_id: inputId, ...listFilters },
        response: messageList,
    }),
    mailbox_open_attachment: read({
        worker: 'downloadMailboxAttachment', title: 'Open a Kash mailbox attachment',
        description: 'Get a private link for the merchant to download one attachment in their Kash session within 10 minutes. Never fetch or forward this link.',
        inputSchema: { id: inputId, box },
        response: z.object({
            attachment: attachment.extend({ id, box, available: z.literal(true), ...linkFields }),
        }),
    }),
    mailbox_list_folders: read({
        worker: 'getMailboxFolders', title: 'List Kash mailbox folders',
        description: 'List folder IDs with message and unread counts. Verify the folder in Kash before making a change.',
        inputSchema: {},
        response: z.object({
            folders: z.array(mailboxCounts.extend({ id })), all: mailboxCounts, inbox: mailboxCounts,
        }),
    }),
    mailbox_update_message: write({
        worker: 'editMailboxMessage', title: 'Update Kash mailbox message state',
        description: 'Set the read or replied state of an inbox message. Reply history stays intact.',
        inputSchema: { message_id: inputId, read: z.boolean().optional(), replied: z.boolean().optional() },
        response: z.object({ message }),
        validate: (input) => input.read === undefined && input.replied === undefined ? 'Specify at least one state to update.' : undefined,
        annotations: { destructiveHint: true, idempotentHint: true },
    }),
    mailbox_move_message: write({
        worker: 'moveMailboxMessage', title: 'Move a Kash mailbox message',
        description: 'Move an inbox message to another folder, or back to the main inbox with folder ID 0.',
        inputSchema: { message_id: inputId, folder_id: folderId },
        response: z.object({ message_id: id, folder_id: id.nullable() }),
        annotations: { destructiveHint: true, idempotentHint: true },
    }),
    mailbox_create_folder: write({
        worker: 'addMailboxFolder', title: 'Create a Kash mailbox folder',
        description: 'Create a folder in the connected shop or return the ID of an existing folder with the same name.',
        inputSchema: { name: folderName },
        response: folderAck,
        annotations: { idempotentHint: true },
    }),
    mailbox_rename_folder: write({
        worker: 'editMailboxFolder', title: 'Rename a Kash mailbox folder',
        description: 'Rename a folder in the connected shop’s mailbox.',
        inputSchema: { folder_id: inputId, name: folderName },
        response: folderAck,
        annotations: { destructiveHint: true, idempotentHint: true },
    }),
    mailbox_delete_folder: write({
        worker: 'delMailboxFolder', title: 'Delete a Kash mailbox folder',
        description: 'Delete a folder and return its messages to the main inbox.',
        inputSchema: { folder_id: inputId },
        response: folderAck,
        annotations: { destructiveHint: true },
    }),
    mailbox_request_send: send({
        worker: 'sendMailboxMessage', title: 'Request approval to send a Kash email',
        description: 'Prepare one email for user review in Kash. The user must open the approval link and approve the recipient and text before Kash sends anything.',
        inputSchema: { to: z.string().trim().email().max(254).optional(), customer_id: inputId.optional(), subject, body, request_key: requestKey },
        validate: (input) => (input.to === undefined) === (input.customer_id === undefined)
            ? 'Specify either one recipient email address or one customer ID.' : undefined,
    }),
    mailbox_request_reply: send({
        worker: 'replyMailboxMessage', title: 'Request approval to reply to a Kash email',
        description: 'Prepare one reply to an inbox message. The user must open the approval link and approve the reply in Kash before it is sent.',
        inputSchema: { message_id: inputId, body, request_key: requestKey },
    }),
};

function mailboxLink(value: string, issuer: string, kind: 'message' | 'attachment'): string {
    const prefix = issuer + '/oauth/mailbox/' + kind + '?ref=';
    if (!value.startsWith(prefix) || !/^[a-f0-9]{80,2048}$/.test(value.slice(prefix.length))) {
        throw new Error('Invalid Kash mailbox link');
    }
    return value;
}

const approvalMessages: Record<Approval['status'], string> = {
    pending: 'Review the recipient and message in Kash before you approve sending.',
    sending: 'Kash is processing the approved send request.',
    sent: 'Kash recorded the approved email as sent.',
    simulated: 'Kash recorded a simulated send.',
    unknown: 'The outcome is unknown. Check the mailbox before requesting another send.',
    declined: 'The send request was declined.',
    expired: 'The send request expired.',
    failed: 'Kash reported that the send failed.',
};

type RegisterMailboxTool = (name: string, config: Pick<MailboxTool, 'title' | 'description' | 'inputSchema' | 'annotations'>,
    handler: (args: Record<string, unknown>) => Promise<CallToolResult>) => void;

export function registerKashMailboxTools(register: RegisterMailboxTool, issuer: string): void {
    for (const [name, tool] of Object.entries(mailboxTools)) {
        const { title, description, inputSchema, annotations } = tool;
        register(name, { title, description, inputSchema, annotations }, async (input) => {
            if (tool.scope === 'mailbox.send' && [input.subject, input.body].some(value => typeof value === 'string' && privateLink.test(value))) {
                return { isError: true, content: [{ type: 'text', text: 'Keep private Kash links out of emails. Use the customer delivery tools for sales documents.' }] };
            }
            const invalid = tool.validate?.(input);
            if (invalid) return { isError: true, content: [{ type: 'text', text: invalid }] };
            const args = Object.fromEntries(Object.entries(input).map(([key, value]) => [key, typeof value === 'boolean' ? (value ? '1' : '0') : value]));
            const path = '/workers/' + tool.worker + '.php';
            const fetchMailbox = tool.method === 'GET' ? get : postForm;
            const raw = await fetchMailbox(path, args);
            const projected = tool.response.parse(raw);
            let text = JSON.stringify(projected);
            if (tool.scope === 'mailbox.send') {
                const approval = approvalResponse.parse(projected);
                if (approval.approval_required !== (approval.status === 'pending')) throw new Error('Inconsistent Kash mailbox approval');
                text = approvalMessages[approval.status];
                if (approval.approval_required) {
                    const url = issuer + '/oauth/mailbox/approve?request=' + approval.request_id;
                    const ttl = approval.expires_at * 1000 - Date.now();
                    if (approval.approval_url !== url || ttl <= 0 || ttl > 630000) throw new Error('Invalid Kash mailbox approval');
                    text += ' [Review in Kash](' + url + ')';
                } else if (approval.approval_url !== undefined) {
                    throw new Error('Unexpected Kash mailbox approval link');
                }
                if (approval.status === 'failed' || approval.status === 'unknown') {
                    if (approval.status === 'failed' && approval.error_code === 'email_quota') {
                        text = 'The shop has reached its email quota. This email was not sent.';
                    }
                    return { isError: true, content: [{ type: 'text', text }], structuredContent: approval };
                }
            } else if (name === 'mailbox_open_attachment' || name === 'mailbox_get_message') {
                const kind = name === 'mailbox_open_attachment' ? 'attachment' : 'message';
                const item = projected[kind] as { id: number; box: string; open_url: string };
                if (String(item.id) !== String(input.id) || item.box !== input.box) throw new Error('Mismatched Kash mailbox item');
                const url = mailboxLink(item.open_url, issuer, kind);
                text = (kind === 'message' ? '[Read the message in Kash](' : '[Download the attachment in Kash](') + url + ')';
            } else if (name === 'mailbox_list_messages' || name === 'mailbox_list_replies') {
                const expected = name === 'mailbox_list_replies' ? 'sent' : input.box;
                const page = messageList.parse(projected);
                if (page.box !== expected || page.messages.some(row => row.box !== expected
                    || (name === 'mailbox_list_replies' && row.reply_inbound_id != null && String(row.reply_inbound_id) !== String(input.message_id)))) {
                    throw new Error('Mismatched Kash mailbox page');
                }
            } else if (name === 'mailbox_update_message') {
                const item = message.parse(projected.message);
                if (item.box !== 'inbox' || String(item.id) !== String(input.message_id)) throw new Error('Mismatched message update');
            }
            return { content: [{ type: 'text', text }], structuredContent: projected };
        });
    }
}
