import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
    definePartnerTool, partnerPagination, partnerPaging, registerOAuthPartnerTools,
    registerStdioPartnerTools, type PartnerOAuthOptions,
} from '../support/partnerDomainTools.js';
import { cartQuoteInputSchema } from './cartQuote.js';

export const agendaScopes = ['agenda.read', 'agenda.write'] as const;
const [read, write] = agendaScopes;
const change = [write, read] as const;
const create = [...change, 'sales.write', 'sales.read', 'catalog.read'] as const;
const strict = { strict: true };
const mutation = { strict: true, mutation: true };
const appointments = '/agenda/appointments';
const errorMessages = {
    agenda_profile_required: 'Use an active shop profile with access to the appointment calendar.',
    agenda_consultation_only: 'This profile can only consult the calendar.',
    agenda_disabled: 'Scheduling is disabled. Read the shop’s order history with agenda_appointment_list.',
    agenda_review_required: 'Check the operation in the shop calendar before any retry.',
    staff_not_found: 'Check the staff members available to this profile with agenda_staff_list.',
    invalid_cursor: 'Start a fresh search or reuse the same shop, dates and filters with the previous next_cursor.',
    invalid_parameter: 'Check the shop, identifiers, dates and booking parameters.',
    invalid_start: 'Use an available local start time from agenda_availability.',
    invalid_staff: 'Select an active staff member from agenda_staff_list.',
    invalid_status: 'Choose a supported appointment status.',
    invalid_update: 'Change the appointment start, staff member or both.',
    invalid_lines: 'Check the service IDs, quantities and choices with agenda_service_list.',
    invalid_duration: 'Choose a service with a duration and check agenda_availability.',
    invalid_quantity: 'Check the service quantity. Whole units require integer quantities.',
    item_not_found: 'Find services available to this profile with agenda_service_list.',
    slot_unavailable: 'Check availability again. Ask the user to confirm a new slot before retrying.',
    version_conflict: 'Read agenda_appointment_get again. Review the current appointment before requesting confirmation.',
    invalid_transition: 'Check the current appointment status in agenda_appointment_get before choosing an action.',
    appointment_locked: 'This appointment cannot be changed here. Check its current state in Kash.',
    price_changed: 'Recalculate the entire cart with calculate_cart and confirm the revised total.',
    stock_reservation_required: 'This order requires an immediate stock change. Complete the booking in Kash.',
    insufficient_stock: 'Check product availability before attempting the booking again.',
    external_id_conflict: 'This reference has already been used. Check the original booking.',
    idempotency_conflict: 'This key is linked to another request. Review the original operation.',
};
const nonnegative = z.number().int().min(0).max(2147483647);
const id = nonnegative.positive();
const staff = id.describe('Use a staff_id from agenda_staff_list.');
const version = z.string().regex(/^[a-f0-9]{64}$/);
const date = z.iso.date().refine(value => value >= '1900-01-01' && value <= '2099-12-31');
const range = {
    from: date.describe('First shop-local date to include, YYYY-MM-DD.'),
    to: date.describe('First shop-local date to exclude, YYYY-MM-DD.'),
};
const localTime = z.string().regex(/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/)
    .refine(value => date.safeParse(value.slice(0, 10)).success);
const startTime = localTime.describe('Shop-local YYYY-MM-DDTHH:mm:ss. Copy the start value from agenda_availability, without an offset.');
const timezone = z.string().min(1).max(100);
const status = z.enum(['pending', 'confirmed', 'arrived', 'in_progress', 'completed', 'cancelled', 'absent']);
const transitionResult = {
    confirm: 'confirmed', arrive: 'arrived', start: 'in_progress', complete: 'completed', cancel: 'cancelled', absent: 'absent',
} as const;
const phase = z.object({
    item_id: nonnegative, kind: z.enum(['active', 'processing']), offset_seconds: nonnegative,
    duration_seconds: nonnegative, releases_staff: z.boolean(),
});
const service = z.object({
    item_id: id, title: z.string(), duration_seconds: nonnegative, phases: z.array(phase), online: z.boolean(),
    variants: z.array(z.object({
        id, slot: nonnegative.max(4), title: z.string(),
        options: z.array(z.object({ id, title: z.string(), ending: z.boolean() })),
    })),
});
const staffMember = z.object({
    staff_id: id, name: z.string(), online: z.boolean(), service_rule: z.literal('all'),
    slot_step_minutes: z.number().min(5).max(120), buffer_before_minutes: z.number().min(0).max(240),
    buffer_after_minutes: z.number().min(0).max(240), allow_overlap: z.boolean(),
});
const appointment = z.object({
    order_id: id, staff_id: nonnegative, start: localTime.nullable(), end: localTime.nullable(),
    duration_seconds: nonnegative, status, explicit_appointment: z.boolean(), validated: z.boolean(), needs_recalculation: z.boolean(),
    version, phases: z.array(phase), date_source: z.enum(['created', 'planned']).optional(),
});
const customer = z.object({ id, name: z.string() }).optional();
const deposit = z.object({ amount: z.string().regex(/^-?\d+(?:\.\d+)?$/), currency: z.string().regex(/^[A-Z]{3}$/) }).optional();
const context = { timezone, history_only: z.boolean() };
const page = <T extends z.ZodType>(item: T) => ({ ...context, data: z.array(item).max(200), pagination: partnerPagination });
const duration = id.max(1440);
const availability = z.object({
    slots: z.array(z.object({ start: localTime, end: localTime, staff_id: id })).max(300),
    duration_minutes: z.number().nonnegative(), timezone, truncated: z.boolean(), reserved: z.literal(false),
});
const lines = cartQuoteInputSchema.shape.lines;
const external_id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/)
    .describe('Unique, stable reference for this booking in the source system.');
const confirmed = {
    confirm: z.literal(true).describe('Only after the user confirms this exact operation in the selected shop.'),
    idempotency_key: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{7,127}$/)
        .describe('Save a new key per change. Retry with the identical key and arguments after a timeout.'),
};
const current = {
    ...confirmed, order_id: id, expected_version: version.describe('Copy data.version from agenda_appointment_get.'),
};
const saved = z.object({
    id, order_id: id, staff_id: nonnegative, start: localTime, end: localTime, timezone, status, version,
    effects: z.object({
        planning: z.enum(['reserved', 'rescheduled', 'released', 'unchanged']),
        stock: z.literal('unchanged'), deposit: z.literal('unchanged'),
        messages: z.object({ sent: z.literal(0), queued: z.literal(0), planned: z.array(z.string()) }),
    }),
});
const receipt = { data: saved, replayed: z.boolean() };
const booked = saved.extend({ external_id });

function validRange({ from, to }: { from: string; to: string }, days: number) {
    return from < to && Date.parse(to) - Date.parse(from) <= days * 86400000;
}

function existingReceipt(orderId: number, matches: (row: z.infer<typeof saved>) => boolean) {
    return z.object({ ...receipt, data: saved.refine(row => row.order_id === orderId && row.id === orderId && matches(row)) });
}

const tools = [
    definePartnerTool('agenda_service_list', 'List appointment services',
        'Find service IDs, durations, staff release phases, variant choices and online availability in the connected shop.',
        [read], partnerPaging, page(service), page => ({ path: '/agenda/services', page, errorMessages }), strict),
    definePartnerTool('agenda_staff_list', 'List appointment staff',
        'Find staff IDs, scheduling intervals, buffers and overlap policies for the connected shop.',
        [read], partnerPaging, page(staffMember), page => ({ path: '/agenda/staff', page, errorMessages }), strict),
    definePartnerTool('agenda_appointment_list', 'Find appointments',
        'Search up to 93 shop-local days. When history_only is true, these records are historical orders with estimated times.',
        [read], { ...range, ...partnerPaging, staff_id: nonnegative.optional().describe('Use 0 for unassigned appointments.'),
            status: status.optional() }, page(appointment), query => validRange(query, 93)
            ? { path: appointments, query, errorMessages }
            : { error: 'Use an inclusive from and exclusive to covering 1 to 93 days.' }, strict),
    definePartnerTool('agenda_appointment_get', 'Read an appointment',
        'Read status, staff, phases and version. Only explicit appointments can change. Customer and deposit details require customers.read and payments.read respectively.',
        [read], { order_id: id }, { ...context, data: appointment.extend({ customer, deposit }) }, ({ order_id }) => ({
            path: appointments + '/' + order_id, errorMessages,
            projection: (_shop, scopes) => z.object({
                ...context, data: appointment.extend({
                    ...(!scopes || scopes.has('customers.read') ? { customer } : {}),
                    ...(!scopes || scopes.has('payments.read') ? { deposit } : {}),
                }).refine(row => row.order_id === order_id),
            }),
        }), strict),
    definePartnerTool('agenda_availability', 'Check available appointment times',
        'Find slots for one staff member over up to 42 days. Specify exactly one of lines, duration_minutes or an existing order_id. No slot is held.',
        [read], { ...range, staff_id: staff, timezone: timezone.optional().describe('If supplied, use the shop time zone.'),
            lines: lines.optional(), duration_minutes: duration.optional(),
            order_id: id.optional().describe('Only explicit pending or confirmed appointments with validated and needs_recalculation both false.') },
        { data: availability }, body => {
            if (!validRange(body, 42)) return { error: 'Use an inclusive from and exclusive to covering 1 to 42 days.' };
            if ([body.lines, body.duration_minutes, body.order_id].filter(v => v !== undefined).length !== 1) {
                return { error: 'Supply exactly one of lines, duration_minutes or order_id.' };
            }
            return { path: '/agenda/availability', body, errorMessages,
                projection: z.object({ data: availability.refine(data =>
                    (body.timezone === undefined || body.timezone === data.timezone)
                    && data.slots.every(slot => slot.staff_id === body.staff_id
                        && slot.start >= body.from && slot.start < body.to)) }) };
        }, strict),
    definePartnerTool('agenda_appointment_create', 'Book an appointment',
        'Check agenda_availability and calculate_cart first. Confirm the local start, staff, customer, services and total. Creates an unpaid quote.',
        create, { ...confirmed, external_id, start: startTime, staff_id: staff, lines,
            expected_total: z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,4})?$/)
                .describe('Copy totals.gross from calculate_cart using the identical lines and on_premises context.'),
            customer_id: id.optional().describe('Link an existing customer with customers.read.'),
            status: z.enum(['pending', 'confirmed']).optional().describe('Defaults to confirmed.') },
        { ...receipt, data: booked }, ({ idempotency_key, ...body }) => ({
            path: appointments, body, idempotencyKey: idempotency_key, errorMessages,
            projection: z.object({ ...receipt, data: booked.refine(row => row.id === row.order_id
                && row.external_id === body.external_id && row.staff_id === body.staff_id && row.start === body.start
                && row.status === (body.status ?? 'confirmed') && row.effects.planning === 'reserved') }),
        }), { ...mutation, destructive: false }),
    definePartnerTool('agenda_appointment_update', 'Reschedule an appointment',
        'Check availability with the existing order_id. Confirm the new local start, staff member or both before changing the appointment.',
        change, { ...current, start: startTime.optional(), staff_id: staff.optional() }, receipt,
        ({ order_id, idempotency_key, ...body }) => {
            if (!body.start && !body.staff_id) return { error: 'Change the appointment start, staff member or both.' };
            return { path: appointments + '/' + order_id, method: 'PATCH', body, idempotencyKey: idempotency_key,
                errorMessages, projection: existingReceipt(order_id, row => row.effects.planning === 'rescheduled'
                    && (body.start === undefined || row.start === body.start)
                    && (body.staff_id === undefined || row.staff_id === body.staff_id)) };
        }, mutation),
    definePartnerTool('agenda_appointment_transition', 'Change an appointment status',
        'Check the current status first and confirm the exact action. Review planning, stock, deposit and message effects in the receipt.',
        change, { ...current, action: z.enum(['confirm', 'arrive', 'start', 'complete', 'cancel', 'absent']) }, receipt,
        ({ order_id, action, idempotency_key, ...body }) => ({
            path: appointments + '/' + order_id + '/transitions/' + action, body, idempotencyKey: idempotency_key,
            errorMessages, projection: existingReceipt(order_id, row => row.status === transitionResult[action]
                && row.effects.planning === (action === 'cancel' || action === 'absent' ? 'released' : 'unchanged')),
        }), mutation),
];

function additionalScopes(name: string, args: unknown) {
    return name === 'agenda_appointment_create' && args && typeof args === 'object'
        && 'customer_id' in args ? ['customers.read' as const] : [];
}

export function agendaToolScopes(name: string, args?: unknown) {
    const tool = tools.find(t => t.name === name);
    return tool ? [...tool.scopes, ...additionalScopes(name, args)] : [];
}

export function registerStdioAgendaTools(server: McpServer): string[] {
    return registerStdioPartnerTools(server, tools);
}

export function registerOAuthAgendaTools(server: McpServer, options: PartnerOAuthOptions): void {
    registerOAuthPartnerTools(server, tools, { ...options, operationScopes: additionalScopes });
}
