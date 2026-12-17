// Count decoded chunks, even for compressed responses or missing Content-Length.
export type Body = { body: { getReader(): {
    read(): Promise<{ done: boolean; value?: Uint8Array }>;
    cancel(): Promise<void>;
    releaseLock(): void;
} } | null };

export const maxResponseBytes = 8 * 1024 * 1024;
export class OversizedResponse extends Error {
    constructor() { super('Kash response too large. Narrow the query or use a paginated export.'); }
}

export async function readText(response: Body, limit = maxResponseBytes): Promise<string> {
    if (!response.body) return '';
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let remaining = limit;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) return text + decoder.decode();
            if (!value) continue;
            remaining -= value.byteLength;
            if (remaining < 0) {
                await reader.cancel().catch(() => {});
                throw new OversizedResponse();
            }
            text += decoder.decode(value, { stream: true });
        }
    } finally { reader.releaseLock(); }
}

export async function readJson(response: Body, limit = maxResponseBytes) {
    return JSON.parse(await readText(response, limit));
}

export function orderPage(value: unknown, headers: { get(name: string): string | null }) {
    const data = value === null ? [] : value;
    const nextCursor = headers.get('X-Kash-Next-Cursor');
    if (!Array.isArray(data) || (nextCursor !== null && !/^[1-9][0-9]{0,9}~(?:undated|[0-9T:.-]{19,26})~[1-9][0-9]{0,19}$/.test(nextCursor))) {
        throw new Error('Invalid order page.');
    }
    return nextCursor ? { data, nextCursor, partial: true } : data;
}
