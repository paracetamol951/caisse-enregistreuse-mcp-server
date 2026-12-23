import { z } from 'zod';
import { validReportPeriod } from '../tools/detailedReports.js';

export const periodPreset = z.enum(['today', 'yesterday', 'this_week', 'last_week',
    'this_month', 'last_month', 'last_7_days', 'last_28_days', 'last_30_days']);
type Preset = z.infer<typeof periodPreset>;
const date = z.iso.date().min(10).max(10);
export const periodFields = {
    period: periodPreset.optional(),
    from: date.optional(), to: date.optional(),
    cash_register_id: z.number().int().safe().optional(),
};
export const comparisonFields = { ...periodFields, previous_from: date.optional(), previous_to: date.optional() };
type PeriodInput = z.infer<z.ZodObject<typeof comparisonFields>>;

export const periodOutput = z.object({
    from: date, to: date, days: z.number().int().positive().max(360), includes_open_day: z.boolean(),
});
export const analysisContext = z.object({
    business_day: date, timezone: z.string(), opening_time: z.string(), currency: z.string(),
    cash_register_id: z.number().int().nullable(), current: periodOutput,
});
export const comparisonContext = analysisContext.extend({
    previous: periodOutput,
    comparison_basis: z.enum(['previous_days', 'previous_week', 'previous_month', 'custom']),
    equal_duration: z.boolean(),
});
export type AnalysisPeriod = z.infer<typeof periodOutput>;

export class InvalidPeriod extends Error {}

// These are Kash business dates, not instants. UTC is used only for calendar
// arithmetic, including weeks that cross a daylight saving time change.
const day = 86400000;
function shift(date: string, days: number) {
    return new Date(Date.parse(date) + days * day).toISOString().slice(0, 10);
}
function monthStart(date: string) { return date.slice(0, 7) + '-01'; }
function valid(from: string, to: string) {
    return from >= '1000-01-01' && to < '9999-12-31' && validReportPeriod(from, to);
}
export function checkPeriodInput(input: PeriodInput) {
    const { period, from, to, previous_from: start, previous_to: end } = input;
    if ((from || to) && (period || !from || !to || !valid(from, to))) throw new InvalidPeriod();
    if ((start || end) && (!start || !end || !valid(start, end) || (from && end >= from))) throw new InvalidPeriod();
}

function presetRange(preset: Preset, today: string): [string, string] {
    const monday = shift(today, -((new Date(today).getUTCDay() + 6) % 7));
    const lastMonthEnd = shift(monthStart(today), -1);
    switch (preset) {
        case 'today': return [today, today];
        case 'yesterday': return [shift(today, -1), shift(today, -1)];
        case 'this_week': return [monday, today];
        case 'last_week': return [shift(monday, -7), shift(monday, -1)];
        case 'this_month': return [monthStart(today), today];
        case 'last_month': return [monthStart(lastMonthEnd), lastMonthEnd];
        case 'last_7_days': return [shift(today, -7), shift(today, -1)];
        case 'last_28_days': return [shift(today, -28), shift(today, -1)];
        case 'last_30_days': return [shift(today, -30), shift(today, -1)];
    }
}

function span(from: string, to: string, today: string): AnalysisPeriod {
    if (!valid(from, to) || to > today) throw new InvalidPeriod();
    return { from, to, days: (Date.parse(to) - Date.parse(from)) / day + 1, includes_open_day: to === today };
}

export function currentPeriod(input: PeriodInput, today: string, fallback: Preset) {
    checkPeriodInput(input);
    return input.from && input.to ? span(input.from, input.to, today)
        : span(...presetRange(input.period ?? fallback, today), today);
}

export function comparePeriods(input: PeriodInput, today: string, fallback: Preset) {
    const current = currentPeriod(input, today, fallback);
    const kind = input.from ? undefined : input.period ?? fallback;
    let previous: AnalysisPeriod;
    let comparison_basis: z.infer<typeof comparisonContext>['comparison_basis'];
    if (input.previous_from && input.previous_to) {
        previous = span(input.previous_from, input.previous_to, today);
        comparison_basis = 'custom';
    } else if (kind === 'this_month' || kind === 'last_month') {
        const end = shift(current.from, -1);
        const first = monthStart(end);
        const matchingDay = shift(first, current.days - 1);
        previous = span(first, kind === 'this_month' && matchingDay < end ? matchingDay : end, today);
        comparison_basis = 'previous_month';
    } else if (kind === 'this_week' || kind === 'last_week') {
        previous = span(shift(current.from, -7), shift(current.to, -7), today);
        comparison_basis = 'previous_week';
    } else {
        previous = span(shift(current.from, -current.days), shift(current.from, -1), today);
        comparison_basis = 'previous_days';
    }
    if (previous.to >= current.from) throw new InvalidPeriod();
    return { current, previous, comparison_basis, equal_duration: current.days === previous.days };
}
