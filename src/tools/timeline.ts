import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { definePartnerTool, registerOAuthPartnerTools, registerStdioPartnerTools, type PartnerOAuthOptions } from '../support/partnerDomainTools.js';

const prefix = '/timeline';
const reports = 'reports.read';
const readSettings = 'settings.read';
const writeSettings = 'settings.write';
const id = z.number().int().safe().positive();
const cashbox = z.union([id.max(2147483647), z.literal(-9), z.literal(-99)]);
const date = z.string().date();
const timestamp = z.number().int().safe().nonnegative();
const nullableText = z.string().nullable();
const range = {
    from: date.describe('First business date, inclusive (YYYY-MM-DD).'),
    to: date.describe('End of the business-date range, exclusive (YYYY-MM-DD).'),
    cashbox_id: cashbox.optional().describe('Omit for the whole establishment. -9 and -99 designate Webshop and Webservice.'),
};
const filter = {
    ...range,
    group_ids: z.array(z.number().int().safe().nonnegative()).optional()
        .describe('Match any selected group. Use 0 for events without an active group.'),
};
const rangeOutput = { from: date, to: date, cashbox_id: cashbox.nullable() };
const event = z.object({
    id, shop_id: id, title: z.string(), business_date: date, occurred_at: timestamp.nullable(), url: nullableText,
    integration_id: nullableText, external_id: nullableText, created_at: z.string(), updated_at: z.string(),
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
const title = z.string().trim().min(1).describe('Event title, up to 200 characters.');
const editable = {
    occurred_at: timestamp.nullable().optional().describe('Unix timestamp in seconds, when known.'),
    url: z.string().url().regex(/^https?:\/\//i).max(2048).nullable().optional(),
    group_ids: z.array(id).optional(),
    register_ids: z.array(cashbox).optional().describe('An empty list applies the event to the whole establishment.'),
};
const source = {
    integration_id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/).optional()
        .describe('Provide with external_id to replay the same event safely.'),
    external_id: z.string().min(1).max(255).optional()
        .describe('Stable publication reference. Reuse it with the same integration_id and data on retry.'),
};
const groupName = z.string().trim().min(1).describe('Group name, up to 80 characters.');
const strict = { strict: true };
const create = { strict: true, mutation: true, idempotent: false, destructive: false };
const update = { strict: true, mutation: true, destructive: false };
const archive = { strict: true, mutation: true };

function timelineQuery({ group_ids, ...query }: z.infer<z.ZodObject<typeof filter>>) {
    return { ...query, group_ids: group_ids?.length ? group_ids.join(',') : undefined };
}

const tools = [
    definePartnerTool('timeline_sales', 'Read timeline sales',
        'Read cached net sales by business date. Granularity is automatic. A missing amount is null, distinct from a calculated zero.', [reports],
        range, { ...rangeOutput, currency: z.string().regex(/^[A-Z]{3}$/), granularity: z.enum(['day', 'week', 'month']),
            covered_days: z.number().int().nonnegative(), data: z.array(point) },
        (query) => ({ path: prefix + '/sales', query }), strict),
    definePartnerTool('timeline_get_range', 'Read timeline bounds',
        'Get the available timeline dates and current business day in the connected shop.', [reports],
        {}, { history_from: date, history_to: date, today: date, cashbox_id: cashbox.nullable() },
        () => ({ path: prefix + '/range' }), strict),
    definePartnerTool('timeline_list_events', 'List timeline events',
        'List active events chronologically for a business-date range, with optional register and group filters.', [readSettings],
        filter, { ...rangeOutput, data: z.array(event) },
        (args) => ({ path: prefix + '/events', query: timelineQuery(args) }), strict),
    definePartnerTool('timeline_get_event', 'Read timeline event', 'Read one active event and its links in the connected shop.', [readSettings],
        { event_id: id, cashbox_id: range.cashbox_id }, { data: event },
        ({ event_id, ...query }) => ({ path: prefix + '/events/' + event_id, query }), strict),
    definePartnerTool('timeline_event_growth', 'Rank timeline events by growth',
        'Rank events by sales growth normalized to 30 days. The calculation keeps the next event as the endpoint even if the group filter hides it.', [reports],
        filter, { ...rangeOutput, data: z.array(growth) },
        (args) => ({ path: prefix + '/event-growth', query: timelineQuery(args) }), strict),
    definePartnerTool('timeline_list_groups', 'List timeline groups', 'List active event groups in the connected shop.', [readSettings],
        {}, { data: z.array(z.object({ id, name: z.string(), archived_at: nullableText })) },
        () => ({ path: prefix + '/groups' }), strict),
    definePartnerTool('timeline_list_cash_registers', 'List timeline cash registers',
        'List cash register IDs that can be used as timeline filters or event links.', [readSettings],
        {}, { data: z.array(z.object({ id: cashbox, name: z.string(), state: nullableText })) },
        () => ({ path: prefix + '/cash-registers' }), strict),
    definePartnerTool('timeline_create_event', 'Create timeline event',
        'Record an event on its business date. Supply integration_id and external_id together when retries must return the same event.', [writeSettings],
        { title, business_date: date, ...editable, ...source }, { id, replayed: z.boolean() },
        (body) => ({ path: prefix + '/events', body }), create),
    definePartnerTool('timeline_update_event', 'Edit timeline event',
        'Change supplied fields of an active event. Omitted fields and links retain their values.', [writeSettings],
        { event_id: id, title: title.optional(), business_date: date.optional(), ...editable }, { id },
        ({ event_id, ...body }) => ({ path: prefix + '/events/' + event_id, method: 'PATCH', body }), update),
    definePartnerTool('timeline_archive_event', 'Archive timeline event', 'Archive an active event in the connected shop.', [writeSettings],
        { event_id: id }, { id, archived: z.literal(true) },
        ({ event_id }) => ({ path: prefix + '/events/' + event_id, method: 'DELETE' }), archive),
    definePartnerTool('timeline_create_group', 'Create timeline group', 'Create an event group in the connected shop.', [writeSettings],
        { name: groupName }, { id }, (body) => ({ path: prefix + '/groups', body }), create),
    definePartnerTool('timeline_update_group', 'Rename timeline group', 'Rename an active event group in the connected shop.', [writeSettings],
        { group_id: id, name: groupName }, { id },
        ({ group_id, ...body }) => ({ path: prefix + '/groups/' + group_id, method: 'PATCH', body }), update),
    definePartnerTool('timeline_archive_group', 'Archive timeline group', 'Archive an active event group while preserving its historical event links.', [writeSettings],
        { group_id: id }, { id, archived: z.literal(true) },
        ({ group_id }) => ({ path: prefix + '/groups/' + group_id, method: 'DELETE' }), archive),
];

export function timelineToolScopes(name: string) {
    return [...(tools.find((tool) => tool.name === name)?.scopes ?? [])];
}

export function registerStdioTimelineTools(server: McpServer): string[] {
    return registerStdioPartnerTools(server, tools);
}

export function registerOAuthTimelineTools(server: McpServer, options: PartnerOAuthOptions): void {
    registerOAuthPartnerTools(server, tools, options);
}
