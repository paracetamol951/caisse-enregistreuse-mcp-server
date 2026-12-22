import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { getLang } from '../i18n/index.js';
import { essentialSales } from '../tools/detailedReports.js';
import { salesOutput } from '../tools/partnerReads.js';
import { callPartner, type PartnerConnection } from './partnerDomainTools.js';
import { productLabels, type ReadProductLabels } from './essentialReads.js';
import type { AnalysisPeriod } from './essentialPeriods.js';
import { stockBalancePage } from './essentialStockAnalysis.js';

const shopClock = z.object({ data: z.object({
    shop_id: z.string(), business_day: z.iso.date(), currency: z.string().regex(/^[A-Z]{3}$/),
    opening_time: z.string(), timezone: z.string(),
}) });
const breakdown = z.object(essentialSales);
type Clock = Omit<z.infer<typeof shopClock>['data'], 'shop_id'> & { cash_register_id: number | null };
type Query = Record<string, string | number | undefined>;
type Page = { cursor?: string; limit?: number };
type Path = '/reports/sales-summary' | '/reports/sales-breakdown' | '/capabilities' | '/products' | '/inventory/balances';

export class AnalysisReadError extends Error {
    constructor(readonly result: CallToolResult) { super('Analysis read failed'); }
}

function samePeriod(report: Pick<z.infer<typeof salesOutput>, 'currency' | 'period' | 'timezone' | 'business_day'>,
    clock: Clock, period: AnalysisPeriod) {
    return report.period.from === period.from && report.period.to === period.to &&
        report.currency === clock.currency && report.timezone === clock.timezone &&
        report.business_day.opening_time.slice(0, 5) === clock.opening_time.slice(0, 5);
}

// One instance per authenticated tools/call. No data or credentials shared
// between shops. All reads use the original grant and a shared time budget.
export class AnalysisReads {
    private readonly deadline = performance.now() + 14000;
    constructor(private readonly connection: PartnerConnection) {}

    private async read<T extends z.ZodObject>(path: Path, query: Query, schema: T, page?: Page): Promise<z.infer<T>> {
        const timeout = Math.floor(this.deadline - performance.now());
        if (timeout <= 0) throw new Error('Analysis deadline exceeded');
        const result = await callPartner(this.connection, { path, query, page }, schema,
            getLang() === 'fr' ? 'Lecture Kash indisponible. Réessayer plus tard.' : 'Kash read unavailable. Try again later.',
            Math.min(timeout, path === '/products' ? 2500 : 10000));
        if (result.isError || !result.structuredContent) throw new AnalysisReadError(result);
        // callPartner projects the response through the explicit schema before returning it.
        return result.structuredContent as z.infer<T>;
    }

    async clock(register?: number): Promise<Clock> {
        const { data: { shop_id, ...clock } } = await this.read('/capabilities', {}, shopClock);
        if (shop_id !== this.connection.shopId) throw new Error('Inconsistent shop');
        return { ...clock, cash_register_id: register ?? null };
    }

    async sales(clock: Clock, period: AnalysisPeriod) {
        const { from, to } = period;
        const report = await this.read('/reports/sales-summary',
            { from, to, cash_register_id: clock.cash_register_id ?? undefined }, salesOutput);
        if (!samePeriod(report, clock, period) || (clock.cash_register_id !== null &&
            report.by_cash_register.some(row => String(row.cash_register_id) !== String(clock.cash_register_id)))) {
            throw new Error('Inconsistent sales summary');
        }
        return report;
    }

    private async groups(clock: Clock, period: AnalysisPeriod, axis: 'hour' | 'product', cursor?: string) {
        const { from, to } = period;
        const report = await this.read('/reports/sales-breakdown', {
            from, to, axis, cash_register_id: clock.cash_register_id ?? undefined,
        }, breakdown, { limit: axis === 'hour' ? 24 : 200, cursor });
        const s = report.summary;
        if (!samePeriod(s, clock, period) || s.axis !== axis || s.top !== null || s.cash_register_id !== clock.cash_register_id) {
            throw new Error('Inconsistent sales breakdown');
        }
        return report;
    }

    async hours(clock: Clock, period: AnalysisPeriod) {
        try {
            return await this.groups(clock, period, 'hour');
        } catch (error) {
            // An expired authorization must still prompt the user to reconnect.
            if (error instanceof AnalysisReadError && error.result._meta) throw error;
            return undefined;
        }
    }

    async products(clock: Clock, period: AnalysisPeriod) {
        const first = await this.groups(clock, period, 'product');
        const rows = [...first.data];
        let next = first.pagination.next_cursor;
        // Never use top here. A missing product can only be treated as zero after
        // reading a complete period. Cap the two periods at four pages combined.
        if (next) {
            const second = await this.groups(clock, period, 'product', next);
            if (JSON.stringify(first.summary) !== JSON.stringify(second.summary)) throw new Error('Report changed between pages');
            rows.push(...second.data);
            next = second.pagination.next_cursor;
        }
        return {
            rows, groups: first.summary.group_count,
            complete: first.summary.complete && first.summary.unallocated_order_count === 0 &&
                !next && rows.length === first.summary.group_count,
        };
    }

    labels(): ReadProductLabels | undefined {
        if (!this.connection.oauthScopes?.has('catalog.read')) return;
        return async id => {
            try {
                return await this.read('/products', { id, fields: 'id,name,short_name' }, productLabels, { limit: id ? 1 : 200 });
            } catch (error) {
                if (error instanceof AnalysisReadError && error.result._meta) throw error;
                return undefined;
            }
        };
    }

    balances(query: Query, page: Page) {
        return this.read('/inventory/balances', query, stockBalancePage, page);
    }
}
