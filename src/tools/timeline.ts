import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
    definePartnerTool, partnerIdempotencyKey, registerOAuthPartnerTools, registerStdioPartnerTools, type PartnerOAuthOptions,
} from '../support/partnerDomainTools.js';

export const timelineScopes = ['timeline.read', 'timeline.write'] as const;
const [read, write] = timelineScopes;
const reports = 'reports.read';
const prefix = '/timeline';
const errors = {
    version_conflict: 'This event changed. Read the current event and review the action again.',
    version_required: 'Read this event and use its current version before trying again.',
    idempotency_conflict: 'This request key is already associated with a different timeline request. Review the original request.',
    external_reference_conflict: 'This external event reference is already used with different data.',
    group_name_conflict: 'An active group already uses this name.',
    invalid_cursor: 'Start a new event search with the desired filters.',
    invalid_parameter: 'Check the timeline dates, text and identifiers in the connected shop.',
};
const strict = { strict: true };
const create = { strict: true, mutation: true, destructive: false };
const change = { strict: true, mutation: true, destructive: true, oauthReplayKey: true };
const confirm = z.literal(true).describe('Use only after the user has confirmed this action and its scope.');
const id = z.number().int().safe().positive();
const cashbox = z.union([id.max(2147483647), z.literal(-9), z.literal(-99)]);
const date = z.iso.date().refine(value => value >= '1000-01-01');
const timestamp = z.number().int().safe().nonnegative();
const nullableText = z.string().nullable();
const version = z.string().regex(/^[a-f0-9]{64}$/);
const current = {
    event_id: id,
    expected_version: version.describe('Exact version from the latest read of this event.'),
};
const range = {
    from: date.describe('First business date, inclusive (YYYY-MM-DD).'),
    to: date.describe('First business date to exclude (YYYY-MM-DD).'),
    cashbox_id: cashbox.optional().describe('Omit for all registers. -9 and -99 designate Webshop and Webservice.'),
};
const registerFilter = {
    cashbox_id: range.cashbox_id,
    include_global: z.boolean().optional().describe('With cashbox_id, also include events for the whole establishment.'),
};
const filter = {
    ...registerFilter,
    group_ids: z.array(z.number().int().safe().nonnegative()).optional()
        .describe('Match any selected group. Use 0 for events without an active group.'),
};
const state = { status: z.enum(['active', 'archived', 'all']).optional().describe('Defaults to active.') };
const rangeOutput = { from: date, to: date, cashbox_id: cashbox.nullable() };
const event = z.object({
    id, shop_id: id, title: z.string(), business_date: date, occurred_at: timestamp.nullable(), url: nullableText,
    integration_id: nullableText, external_id: nullableText, created_at: z.string(), updated_at: z.string(), version,
    archived_at: nullableText, group_ids: z.array(id), register_ids: z.array(cashbox),
});
const point = z.object({
    from: date, to: date, net_sales: z.string().regex(/^-?\d+\.\d{5}$/).nullable(),
    days: z.number().int().positive(), covered_days: z.number().int().nonnegative(),
});
const growth = z.object({
    event_id: id, title: z.string(), business_date: date, next_event_id: id.nullable(),
    next_business_date: date.nullable(), next_title: nullableText, duration_days: z.number().int().nonnegative().nullable(),
    sample_days: z.number().int().positive().nullable(), growth_pct_30d: z.number().finite().nullable(),
    status: z.enum(['calculated', 'interval_too_short', 'missing_days', 'non_positive_baseline', 'no_next_event']),
});
const text = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\x00-\x1f\x7f]+$/);
const title = text(200);
const editable = {
    occurred_at: timestamp.nullable().optional().describe('Unix timestamp in seconds, when known.'),
    url: z.string().url().regex(/^[Hh][Tt][Tt][Pp][Ss]?:\/\//).max(2048).refine(value => {
        const url = URL.parse(value);
        return url && !url.username && !url.password;
    }).nullable().optional(),
    group_ids: z.array(id).optional(),
    register_ids: z.array(cashbox).optional().describe('An empty list applies the event to the whole establishment.'),
};
const source = {
    integration_id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/).optional()
        .describe('Provide with external_id for an external publication.'),
    external_id: z.string().min(1).max(255).regex(/^[^\x00-\x1f\x7f]+$/)
        .refine(value => value === value.trim() && Buffer.byteLength(value, 'utf8') <= 255)
        .optional().describe('Stable publication reference from the source, up to 255 UTF-8 bytes.'),
};
const search = {
    ...filter, ...state, ...source,
    from: range.from.optional(), to: range.to.optional(),
    q: text(200).optional().describe('Search the event title.'),
    limit: z.number().int().min(1).max(200).optional().describe('Page size, default 50.'),
    cursor: z.string().min(1).optional().describe('Copy pagination.next_cursor, keeping the search filters unchanged.'),
};

function invalidRange(from: string, to: string) {
    return from >= to || new Date(to).getTime() > Date.UTC(Number(from.slice(0, 4)) + 20,
        Number(from.slice(5, 7)) - 1, Number(from.slice(8)));
}

function eventQuery(path: string, { include_global, group_ids, ...query }: z.infer<z.ZodObject<typeof search>>) {
    if (include_global !== undefined && query.cashbox_id === undefined) return { error: 'Use include_global only with cashbox_id.' };
    if (query.external_id !== undefined && query.integration_id === undefined) {
        return { error: 'Supply integration_id with external_id.' };
    }
    if (query.from || query.to) {
        if (!query.from || !query.to || invalidRange(query.from, query.to)) {
            return { error: 'Use an inclusive from and exclusive to covering up to twenty years.' };
        }
    } else if (path === '/events' && query.external_id === undefined) {
        return { error: 'Provide a date range or both external reference fields.' };
    }
    return {
        path: prefix + path, errorMessages: errors,
        query: {
            ...query, group_ids: group_ids?.length ? group_ids.join(',') : undefined,
            include_global: include_global === undefined ? undefined : Number(include_global),
        },
    };
}

const tools = [
    definePartnerTool('timeline_sales', 'Read timeline sales',
        'Read cached net sales by business date. Granularity is automatic. A missing amount is null, distinct from a calculated zero.', [reports],
        range, { ...rangeOutput, currency: z.string().regex(/^[A-Z]{3}$/), granularity: z.enum(['day', 'week', 'month']),
            covered_days: z.number().int().nonnegative(), data: z.array(point) },
        query => eventQuery('/sales', query), strict),
    definePartnerTool('timeline_get_range', 'Read timeline bounds',
        'Get the available timeline dates and current business day in the connected shop.', [reports],
        {}, { history_from: date, history_to: date, today: date, cashbox_id: cashbox.nullable() },
        () => ({ path: prefix + '/range' }), strict),
    definePartnerTool('timeline_list_events', 'List timeline events',
        'Find events by business date range, source integration_id, title, register, groups and status. Dates may be omitted for an exact external reference pair.', [read],
        search, { from: date.nullable(), to: date.nullable(), today: date, cashbox_id: cashbox.nullable(), data: z.array(event).max(200),
            pagination: z.object({ next_cursor: nullableText }) },
        args => eventQuery('/events', { ...args, limit: args.limit ?? 50 }), strict),
    definePartnerTool('timeline_get_event', 'Read timeline event',
        'Read one event, its version and links. Use status archived to check an event before restoration.', [read],
        { event_id: id, ...registerFilter, ...state }, { data: event },
        ({ event_id, ...query }) => eventQuery('/events/' + event_id, query), strict),
    definePartnerTool('timeline_event_growth', 'Rank timeline events by growth',
        'Compare sales growth normalized to 30 days. Group filters keep the next chronological event as the endpoint. This does not establish cause.', [reports],
        { ...range, ...filter }, { ...rangeOutput, data: z.array(growth) },
        args => eventQuery('/event-growth', args), strict),
    definePartnerTool('timeline_list_groups', 'List timeline groups', 'List active groups with the number of active events linked to each group.', [read],
        {}, { data: z.array(z.object({ id, name: z.string(), archived_at: nullableText, event_count: z.number().int().nonnegative().optional() })) },
        () => ({ path: prefix + '/groups' }), strict),
    definePartnerTool('timeline_list_cash_registers', 'List timeline cash registers',
        'List register IDs usable as filters or event links.', [read],
        {}, { data: z.array(z.object({ id: cashbox, name: z.string(), state: nullableText })) },
        () => ({ path: prefix + '/cash-registers' }), strict),
    definePartnerTool('timeline_create_event', 'Create timeline event',
        'Record an event on its business date. Use a unique idempotency_key unless the source provides both external identifiers.', [write],
        { title, business_date: date, ...editable, ...source, idempotency_key: partnerIdempotencyKey.optional() },
        { id, replayed: z.boolean() }, ({ idempotency_key, ...body }) => {
            if ((body.integration_id === undefined) !== (body.external_id === undefined)) {
                return { error: 'Supply both integration_id and external_id.' };
            }
            if (!idempotency_key && !body.external_id) return { error: 'Provide an idempotency_key for a manual event.' };
            return { path: prefix + '/events', body, idempotencyKey: idempotency_key, errorMessages: errors };
        }, create),
    definePartnerTool('timeline_update_event', 'Edit timeline event',
        'Change only supplied fields of an active event. Confirm before clearing register_ids, which applies it to the whole establishment.', [write],
        { ...current, title: title.optional(), business_date: date.optional(), ...editable, confirmed: confirm.optional() }, { id },
        ({ event_id, expected_version, confirmed, ...body }) => {
            if (!Object.keys(body).length) return { error: 'Provide at least one field to update.' };
            if (body.register_ids?.length === 0 && !confirmed) return { error: 'Confirm applying this event to the whole establishment.' };
            return { path: prefix + '/events/' + event_id, method: 'PATCH', ifMatch: expected_version, body, errorMessages: errors };
        }, change),
    definePartnerTool('timeline_archive_event', 'Archive timeline event',
        'Archive an active event after confirming its title and date with the user.', [write],
        { ...current, confirmed: confirm }, { id, archived: z.literal(true) },
        ({ event_id, expected_version }) => ({ path: prefix + '/events/' + event_id, method: 'DELETE', ifMatch: expected_version, errorMessages: errors }), change),
    definePartnerTool('timeline_restore_event', 'Restore timeline event',
        'Restore an archived event after checking its details and obtaining confirmation.', [write],
        { ...current, confirmed: confirm }, { id, archived: z.literal(false) },
        ({ event_id, expected_version }) => ({ path: prefix + '/events/' + event_id + '/restore', method: 'POST', ifMatch: expected_version, errorMessages: errors }), change),
    definePartnerTool('timeline_create_group', 'Create timeline group', 'Create an event group in the connected shop.', [write],
        { name: text(80) }, { id }, body => ({ path: prefix + '/groups', body, errorMessages: errors }), { ...create, idempotent: false, oauthReplayKey: true }),
    definePartnerTool('timeline_update_group', 'Rename timeline group', 'Rename an active event group in the connected shop.', [write],
        { group_id: id, name: text(80) }, { id },
        ({ group_id, ...body }) => ({ path: prefix + '/groups/' + group_id, method: 'PATCH', body, errorMessages: errors }), change),
    definePartnerTool('timeline_archive_group', 'Archive timeline group',
        'Review event_count with timeline_list_groups and confirm before archiving a group. Historical event links remain intact.', [write],
        { group_id: id, confirmed: confirm }, { id, archived: z.literal(true) },
        ({ group_id }) => ({ path: prefix + '/groups/' + group_id, method: 'DELETE', errorMessages: errors }), change),
];

export function timelineToolScopes(name: string) {
    return [...(tools.find(tool => tool.name === name)?.scopes ?? [])];
}

export function registerStdioTimelineTools(server: McpServer): string[] {
    return registerStdioPartnerTools(server, tools);
}

export function registerOAuthTimelineTools(server: McpServer, options: PartnerOAuthOptions): void {
    registerOAuthPartnerTools(server, tools, options);
}
