import { type Body, readText, orderPage } from './responseBody.js';
import { fetch, type RequestInit } from 'undici';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { getKashOAuthWorker } from './kashOAuthWorker.js';
import { callPartnerRead, partnerReadPlan } from './partnerReadTransport.js';

export const BASE = process.env.API_BASE || 'https://kash.click';
// en tête du fichier
export type Formish = Record<
    string,
    | string
    | number
    | boolean
    | null
    | undefined
    | Array<string | number | boolean>
>;
function serializeForForm(
    key: string,
    value: unknown,
    usp: URLSearchParams
) {
    const push = (k: string, v: unknown) => {
        if (v === undefined || v === null || v === '') return;
        if (
            typeof v === 'string' ||
            typeof v === 'number' ||
            typeof v === 'boolean'
        ) {
            usp.append(k, String(v));
        } else if (v instanceof Date) {
            usp.append(k, v.toISOString());
        } else if (Array.isArray(v)) {
            // Si tableau: on ajoute une entrée par élément
            for (const item of v) push(k, item);
        } else {
            // objets/unknown => JSON
            usp.append(k, JSON.stringify(v));
        }
    };

    push(key, value);
}
export function qs(params: Record<string, unknown>) {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
        if (v === undefined || v === null || v === '') continue;
        if (Array.isArray(v)) v.forEach((x) => sp.append(k, String(x)));
        else sp.append(k, String(v));
    }
    return sp.toString();
}


export async function get(path: string, params: Record<string, unknown>) {
    const search = qs(params);
    const oauth = getKashOAuthWorker();
    const parameters = new URLSearchParams(search);
    if (oauth) return oauth.call('GET', path, parameters);
    const partner = managedRead(path, parameters);
    if (partner) return partner;
    if (path === '/workers/getOrders.php') parameters.set('cursor', parameters.get('cursor') ?? '');
    else if (parameters.has('cursor')) throw new Error('This export does not support cursors.');

    // PHP still reads report dates from $_GET, but accepts the key via $_POST.
    const key = parameters.get('key');
    if (!key) throw new Error('Missing Kash credentials.');
    parameters.delete('key');
    const textExport = path === '/workers/getSales.php' || ['csv', 'html'].includes(parameters.get('format') ?? '');
    return legacyRequest(path + '?' + parameters, { body: new URLSearchParams({ key }) }, 'read', textExport);
}

async function legacyRequest(
    path: string, init: RequestInit, kind: 'read' | 'write' | 'session', textExport = false,
): Promise<unknown> {
    const uncertain = kind === 'read' ? '' : ' Check the result before retrying.';
    const response = await fetch(BASE + path, {
        ...init, method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    }).catch(() => { throw new Error('Kash request failed.' + uncertain); });
    if (!response.ok && kind !== 'session') {
        await response.body?.cancel().catch(() => {});
        throw new Error('Kash HTTP ' + response.status + '.' + uncertain);
    }
    const data = await asJsonOrText(response).catch(() => {
        throw new Error('Incomplete Kash response.' + uncertain);
    });
    const record = data && typeof data === 'object' ? data as Record<string, unknown> : undefined;
    // sessionToolResult allowlists OTP errors and account creation outcomes.
    if (kind === 'session') return response.ok ? data : { success: false, code: record?.code };
    if (record?.error || record?.success === false) throw new Error('Kash rejected the request.');
    if (path.startsWith('/workers/getOrders.php?')) return orderPage(data, response.headers);
    if (kind === 'read' && !record && !(textExport && typeof data === 'string')) {
        throw new Error('Invalid Kash response.');
    }
    return data;
}

function managedRead(path: string, params: URLSearchParams): Promise<unknown> | undefined {
    const key = params.get('key') ?? '';
    if (!/^kash_[a-f0-9]{64}$/.test(key)) return;
    const shopId = params.get('shopID') ?? params.get('idboutique');
    if (!shopId) return;
    const plan = partnerReadPlan(path, params);
    if (!plan) return;
    return callPartnerRead(BASE, shopId, plan, (url) => fetch(url, {
        headers: { Authorization: 'Bearer ' + key, Accept: 'application/json, text/html' },
        signal: AbortSignal.timeout(15000),
        redirect: 'error',
    }));
}

export async function asJsonOrText(res: Body): Promise<unknown> {
    const txt = await readText(res);
    try { return JSON.parse(txt); } catch { return txt; }
}

function formParameters(body: Record<string, unknown>): URLSearchParams {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(body)) {
        serializeForForm(k, v, sp);
    }
    return sp;
}

export async function postForm(
    path: string,
    body: Record<string, unknown>,
    headers: Record<string, string> = {}
): Promise<unknown> {
    const sp = formParameters(body);

    const oauth = getKashOAuthWorker();
    if (oauth) return oauth.call('POST', path, sp);
    if (path === '/workers/getShopInfos.php') {
        const partner = managedRead(path, sp);
        if (partner) return partner;
    }

    const session = path === '/workers/getAuthTokenWithOTP.php' || path === '/workers/addShop.php';
    const read = path === '/workers/getShopInfos.php' || path === '/workers/listShops.php';
    return legacyRequest(path, { headers, body: sp }, session ? 'session' : read ? 'read' : 'write');
}

const saleId = z.number().int().positive().safe();
export const saleCancellationOutput = {
    success: z.literal(true),
    result: z.literal('ok'),
    status: z.literal('cancelled'),
    orderID: saleId.describe('Original validated sale ID.'),
    reversalOrderID: saleId.describe('ID of the new linked credit note.'),
    reversalInvoiceNumber: saleId.describe('Fiscal number of the credit note.'),
    idcaisse: saleId.describe('Cash register used for the counter-entry.'),
    currency: z.string().min(1),
    reversalTotal: z.string().regex(/^-?\d+(?:\.\d+)?$/).describe('Signed total of the credit note in the sale currency.'),
    reversedPaymentTotal: z.string().regex(/^\d+(?:\.\d+)?$/).describe('Total of the payments reversed in Kash, excluding tips.'),
    paymentOutcome: z.enum(['counter_payments_recorded', 'no_payments_to_reverse']),
    externalRefundInitiated: z.literal(false).describe('Kash did not transfer funds through a payment provider.'),
    replayed: z.boolean().describe('This response was already recorded for the same idempotency key.'),
};
const saleCancellationResult = z.object(saleCancellationOutput);

const saleCancellationRefusals = {
    sale_not_found: 'The original sale was not found in the connected shop.',
    sale_not_validated: 'This order is still a draft. Use order_delete_draft to delete it.',
    sale_not_positive: 'This document is already a credit note. Review it in the cash register.',
    sale_already_cancelled: 'A linked cancellation or refund already exists. Report the linked document ID and do not submit a new cancellation.',
    sale_link_requires_review: 'Kash could not verify the linked sale. Review it in the cash register before cancelling.',
    sale_cancellation_requires_review: 'An earlier sale operation is unresolved. Review the sale and its linked documents before submitting a different operation.',
    sale_cash_register_required: 'Select an open register in the connected shop with data_list_cashboxes, then submit the updated arguments with a new key.',
    sale_operator_required: 'Kash could not identify an authorized sales operator. Connect with an authorized Kash profile.',
    sale_signing_unavailable: 'Kash could not verify the fiscal signing state. Review the sale in the cash register.',
    sale_requires_register: 'This sale needs its original payment workflow. Continue from the cash register.',
    sale_payments_require_review: 'The original payments do not reconcile. Review them in the cash register before cancelling.',
    refund_mode_missing: 'The shop has no corresponding reversal payment mode for one of the recorded payments.',
    sale_cancellation_refused: 'Kash refused the cancellation before recording a credit note. Review the sale in the cash register.',
};

const saleErrorMessages = {
    ...saleCancellationRefusals,
    sale_confirmation_required: 'Ask the user to confirm the exact sale before submitting the cancellation.',
    cancellation_busy: 'The sale or cash register is busy. Retry with the same key and arguments.',
    sale_cancellation_unavailable: 'Kash could not verify the sale. Retry with the same key and arguments.',
    idempotency_conflict: 'This key was already used with different sale parameters. Check the previous operation before submitting a new one.',
    idempotency_unresolved: 'The sale may still be running or may need review. Check the order and its payments before submitting any new operation. Retry only with the same key and arguments.',
    idempotency_unavailable: 'The sale journal was unavailable. Kash did not start this attempt. Retry with the same key and arguments.',
    idempotency_key_required: 'A valid idempotency key is required to submit the sale.',
    idempotency_key_invalid: 'The sale idempotency key is invalid.',
    idempotency_files_unsupported: 'Kash cannot submit this sale with both a file and an idempotency key.',
    validation_failed: 'Kash rejected the sale. Check the arguments and the selected resources.',
    draft_not_found: 'This order was not found in the connected shop.',
    order_not_draft: 'Only an unvalidated, unsigned draft can be changed by this tool.',
    draft_line_not_found: 'The line does not belong to this draft. Read order_detail to find its line IDs.',
    draft_grouped_line: 'This line belongs to a pack or menu. Select the heading to remove the complete group.',
    draft_has_payment: 'This draft has a recorded or pending payment or tip. Review it in the cash register.',
    draft_has_appointment: 'This draft is linked to an appointment. Change it in the agenda.',
    draft_busy: 'The draft is being processed. Retry with the same key and arguments.',
    draft_unavailable: 'Kash could not verify the draft. Retry with the same key and arguments.',
    network_outcome_unknown: 'The sale result could not be received. Retry with the same key and arguments. Check the order and its payments before submitting any new operation.',
    unexpected_response: 'Kash returned an unexpected sale response. Check the order and its payments. Retry only with the same key and arguments.',
};

type SaleErrorCode = keyof typeof saleErrorMessages;

export function saleWriteError(
    code: SaleErrorCode,
    details: { orderID?: number | string; reversalOrderID?: number; replayed?: boolean } = {},
    message = saleErrorMessages[code],
): CallToolResult {
    return { isError: true, content: [{ type: 'text', text: message }], structuredContent: { code, ...details } };
}

export async function saleWorkerResponse(
    response: Body & Pick<Response, 'ok' | 'status'> & { headers: Pick<Headers, 'get'> },
    cancellation = false,
): Promise<CallToolResult> {
    let data: unknown;
    try {
        data = await asJsonOrText(response);
    } catch {
        return saleWriteError('network_outcome_unknown');
    }
    const replayed = response.headers.get('Idempotency-Replayed') === 'true';
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return saleWriteError('unexpected_response', { replayed });
    }

    const payload = data as Record<string, unknown>;
    const { orderID, code } = payload;
    const validOrderId = (typeof orderID === 'number' && Number.isSafeInteger(orderID) && orderID > 0)
        || (typeof orderID === 'string' && /^[1-9][0-9]{0,18}$/.test(orderID));
    const details = { ...(validOrderId ? { orderID } : {}), replayed };
    const { status } = response;
    if (status === 409 && (code === 'idempotency_conflict' || code === 'idempotency_unresolved')) {
        return saleWriteError(code, details);
    }
    if (status === 503 && code === 'idempotency_unavailable') return saleWriteError(code, details);
    if (cancellation) {
        if ((status === 409 && code === 'cancellation_busy') || (status === 503 && code === 'sale_cancellation_unavailable')
            || (status === 400 && code === 'sale_confirmation_required')) {
            return saleWriteError(code, details);
        }
        if (response.ok && payload.success === false && typeof code === 'string' && Object.hasOwn(saleCancellationRefusals, code)) {
            const linked = saleId.safeParse(payload.reversalOrderID);
            return saleWriteError(code as keyof typeof saleCancellationRefusals, {
                ...details, ...(linked.success ? { reversalOrderID: linked.data } : {}),
            });
        }
    }
    if ((status === 409 && code === 'draft_busy') || (status === 503 && code === 'draft_unavailable')) {
        return saleWriteError(code, details);
    }
    if (status === 400) {
        if (code === 'idempotency_key_invalid' || code === 'idempotency_files_unsupported') {
            return saleWriteError(code, details);
        }
        if (code === 'idempotency_key_required' || payload.error === 'idempotency_key_required') return saleWriteError('idempotency_key_required', details);
        if (code === 'invalid_request' || payload.error === 'invalid_request' || payload.error === 'invalid_reference') {
            return saleWriteError('validation_failed', details);
        }
    }
    if (response.ok && payload.success === false) {
        switch (code) {
            case 'draft_not_found':
            case 'order_not_draft':
            case 'draft_line_not_found':
            case 'draft_grouped_line':
            case 'draft_has_payment':
            case 'draft_has_appointment':
                return saleWriteError(code, details);
        }
    }
    if ((response.ok || status === 400 || status === 422) && payload.success === false && typeof payload.result === 'string') {
        return saleWriteError('validation_failed', details);
    }
    if (!response.ok || !validOrderId || payload.error || payload.success === false || payload.result !== 'ok') {
        return saleWriteError('unexpected_response', details);
    }

    if (cancellation) {
        const outcome = saleCancellationResult.safeParse({ ...payload, replayed });
        if (!outcome.success) return saleWriteError('unexpected_response', details);
        return { content: [{ type: 'text', text: JSON.stringify(outcome.data, null, 2) }], structuredContent: outcome.data };
    }

    const sale: Record<string, unknown> = { ...details, result: 'ok' };
    if (payload.success === true) sale.success = true;
    const { articleID } = payload;
    if (typeof articleID === 'number' && Number.isSafeInteger(articleID) && articleID > 0) sale.articleID = articleID;
    const fields = getKashOAuthWorker() ? ['document_url'] : ['receiptLink', 'invoice', 'quote', 'paymentLink', 'stripePaymentLink'];
    for (const field of fields) {
        if (typeof payload[field] === 'string') sale[field] = payload[field];
    }
    return { content: [{ type: 'text', text: JSON.stringify(sale, null, 2) }], structuredContent: sale };
}

export async function postSaleForm(path: string, body: Record<string, unknown>, requestKey: string): Promise<CallToolResult> {
    const parameters = formParameters(body);
    const oauth = getKashOAuthWorker();
    // The OAuth adapter attaches the tool key under the active grant.
    if (oauth) return await oauth.call('POST', path, parameters) as CallToolResult;

    const response = await fetch(`${BASE}${path}`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
            'Idempotency-Key': requestKey,
        },
        body: parameters,
        signal: AbortSignal.timeout(15000),
        redirect: 'error',
    }).catch(() => null);
    return response ? saleWorkerResponse(response, path === '/workers/cancelSale.php') : saleWriteError('network_outcome_unknown');
}

// aligne postJsonRaw sur unknown aussi
export async function postJsonRaw(
    path: string,
    body: unknown,
    headers: Record<string, string> = {}
): Promise<unknown> {
    if (getKashOAuthWorker()) throw new Error('Unsupported Kash OAuth worker request');
    return legacyRequest(path, {
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
    }, 'write');
}
