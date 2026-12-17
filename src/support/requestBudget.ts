import { channel } from 'node:diagnostics_channel';
import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';

const metrics = channel('kash.mcp.http');
const discovery = new Set(['initialize', 'notifications/initialized', 'server/discover', 'tools/list',
    'resources/list', 'resources/templates/list', 'ping']);
const reservedReads = new Set(['data_list_products', 'product_list', 'order_detail', 'order_list',
    'account_show_infos', 'get_async_operation', 'get_async_operation_result']);

function laneOf(body: any) {
    if (discovery.has(body?.method)) return 'discovery';
    if (body?.method === 'tools/call' && reservedReads.has(body.params?.name)) return 'read';
    return 'business';
}

export type Limits = Record<ReturnType<typeof laneOf>, number>;

export function requestBudget(limits: Limits = { discovery: 8, read: 8, business: 24 }) {
    const active = { discovery: 0, read: 0, business: 0 };
    return async (req: Request, res: Response, run: (measure: (ms: number) => void) => Promise<void>) => {
        const lane = laneOf(req.body);
        const id = randomUUID();
        res.set('X-Request-Id', id);
        const start = performance.now();
        const profile = req.path === '/mcp/partner' ? 'partner' : 'merchant';
        if (active[lane] >= limits[lane]) {
            metrics.publish({ id, profile, lane, active: active[lane], status: 429 });
            res.set('Retry-After', '1').status(429).json({ error: 'too_many_requests' });
            return;
        }
        active[lane]++;
        let introspectionMs: number | undefined;
        let failed = false;
        try {
            await run(ms => { introspectionMs = ms; });
        } catch (error) {
            failed = true;
            throw error;
        } finally {
            active[lane]--;
            metrics.publish({ id, profile, lane, active: active[lane], status: failed ? 503 : res.statusCode,
                elapsedMs: performance.now() - start, introspectionMs });
        }
    };
}
