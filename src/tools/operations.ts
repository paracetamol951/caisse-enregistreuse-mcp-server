import { z } from 'zod';
import { deliveryMethodId } from '../schemas.js';
import { definePartnerTool, partnerPagination, partnerPaging } from '../support/partnerDomainTools.js';
import { courier } from '../support/partnerReadTransport.js';
import {
    change, confirmed, decimal, errorMessages, expectedTotal, id, normalize, numericId, orderScopes,
    reference, replayed, version, write,
} from './merchantWriteContract.js';

const read = { strict: true };
const sales = ['sales.read'] as const;
const dispatch = ['sales.write', 'sales.read', 'settings.read'] as const;
const page = <T extends z.ZodType>(item: T) => ({ data: z.array(item).max(200), pagination: partnerPagination });
const local = z.string().regex(/^[1-9]\d{3}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/)
    .refine(value => z.iso.date().safeParse(value.slice(0, 10)).success);
const timestamp = z.iso.datetime({ offset: true, precision: 0 }).refine(value => value >= '1000-01-01');
const preparationErrors = {
    ...errorMessages,
    preparation_disabled: 'Preparation is disabled in this shop.',
    station_unavailable: 'Choose a station accessible to this profile with preparation_station_list.',
    invalid_preparation_status: 'Choose pending, prepared or all when reading. Only prepared is supported for updates.',
    preparation_unavailable: 'Check the preparation settings and this order at the register.',
    line_not_pending: 'The line is no longer pending. Reload preparation_order_list for this station.',
    invalid_line: 'Choose an original preparation line from preparation_order_list.',
    step_blocked: 'Complete the earlier preparation step first.',
    automatic_validation: 'Review and validate the order separately before confirming this line.',
    version_conflict: 'Reload preparation_order_list for this station and review the current lines before confirming again.',
};
const stationId = id.max(31);
const step = id.max(20001);
const station = z.object({
    station_id: stationId, name: z.string(), position: id, manual_send: z.boolean(), requires_validation: z.boolean(),
    auto_validation: z.boolean(), auto_complete: z.boolean(), step_markers: z.boolean(),
});
const line = z.object({
    line_id: id, station_id: stationId.nullable(), step, kind: z.enum(['item', 'marker']),
    name: z.string(), quantity: decimal, instructions: z.string().nullable(), status: z.enum(['pending', 'prepared']),
});
const progress = {
    order_id: id, step, remaining_lines: z.number().int().nonnegative(), version,
};
const ticket = z.object({
    ...progress, invoice_number: id.nullable(), paid: z.boolean(), scheduled_at: timestamp, priority: id,
    requires_validation: z.boolean(), lines: z.array(line),
});
const prepared = z.object({
    ...progress, line_id: id, station_id: stationId, status: z.literal('prepared'), completed: z.boolean(),
});
const deliveryErrors = {
    ...errorMessages,
    price_changed: (error: unknown) => {
        const quote = z.object({ fee: expectedTotal, total: expectedTotal, currency: z.string().regex(/^[A-Z]{3}$/) }).safeParse(error);
        const amounts = quote.success ? 'New fee ' + quote.data.fee + ' ' + quote.data.currency
            + ', gross total ' + quote.data.total + ' ' + quote.data.currency + '. ' : '';
        return amounts + 'Review the revised fee and order total with the user before requesting confirmation again.';
    },
    invalid_transition: 'Check the current assignment and delivery status with order_fulfillment_get.',
    version_conflict: 'Read order_fulfillment_get again and confirm the current assignment, slot and charges.',
    courier_unavailable: 'Check the active couriers in this shop with courier_list.',
    delivery_unavailable: 'Review this order and the shop’s delivery settings in Kash.',
    delivery_conflict: 'Another courier or operation changed this delivery. Check its current assignment.',
    invalid_scheduled_at: 'Choose an available handoff time with an explicit UTC offset and seconds set to 00.',
};
const address = z.object({
    line1: z.string(), line2: z.string(), postal_code: z.string(), city: z.string(), country: z.string(),
});
const delivery = z.object({
    order_id: numericId, delivery_method_id: deliveryMethodId, scheduled_at: timestamp.nullable(),
    status: z.enum(['available', 'assigned', 'completed', 'not_applicable']),
    courier_id: id.nullable(), zone_id: id.nullable(), pickup_point_id: id.nullable(), shipping_status: z.string().nullable(),
    fee: decimal, total: decimal, currency: z.string().regex(/^[A-Z]{3}$/), version,
    address: address.nullable(), instructions: z.string().nullable(),
});
// Only order_fulfillment_get with explicit address consent may carry personal delivery details.
const masked = delivery.extend({ address: z.null().catch(null), instructions: z.null().catch(null) });
const transition = z.enum(['claim', 'release', 'complete']);
const resultStatus = { claim: 'assigned', release: 'available', complete: 'completed' } as const;
const updated = masked.extend({ action: z.literal('update'), changed_at: timestamp });
const assigned = masked.extend({ action: transition, changed_at: timestamp });
const fulfillmentVersion = version.describe('Copy data.version from a fresh order_fulfillment_get for this order.');

export const operationsTools = [
    definePartnerTool('preparation_station_list', 'List preparation stations',
        'Find the preparation stations available to this profile, in display order. Check step markers, validation and completion settings.',
        sales, {}, page(station), () => ({ path: '/preparation/stations', errorMessages: preparationErrors }), read),
    definePartnerTool('preparation_order_list', 'Read the preparation queue',
        'Read tickets in preparation priority order, including paid orders. Use the connected shop’s local time without an offset. Only pending work is listed by default.',
        sales, {
            station_id: stationId.optional(), step: step.optional(), status: z.enum(['pending', 'prepared', 'all']).optional(),
            from: local.optional().describe('Inclusive shop-local start, YYYY-MM-DDTHH:mm:ss.'),
            to: local.optional().describe('Exclusive shop-local end, YYYY-MM-DDTHH:mm:ss.'), ...partnerPaging,
        }, page(ticket), ({ limit, cursor, ...query }) => {
            if (query.from && query.to && query.from >= query.to) return { error: 'The end must follow the start of the preparation window.' };
            return { path: '/preparation/orders', query, page: { limit, cursor }, errorMessages: preparationErrors };
        }, read),
    definePartnerTool('order_line_preparation_update', 'Mark a preparation line ready',
        'Check the station and latest ticket in preparation_order_list. Confirm this line and any stock changes. Remaining work at other stations can keep the ticket open.',
        orderScopes, {
            ...confirmed, order_id: id, line_id: id, station_id: stationId, status: z.literal('prepared'),
            expected_version: version.describe('Copy the order version from preparation_order_list.'),
            confirm_stock: z.literal(true).describe('Only after the user approves stock changes for this line.'),
        }, { data: prepared, replayed }, ({ order_id, line_id, ...args }) => ({
            ...write('/orders/' + order_id + '/lines/' + line_id + '/preparation', args, 'PATCH'),
            errorMessages: preparationErrors,
            projection: z.object({ data: prepared.refine(row => row.order_id === order_id && row.line_id === line_id
                && row.station_id === args.station_id && (!row.completed || row.remaining_lines === 0)), replayed }),
        }), change),
    definePartnerTool('courier_list', 'List shop couriers and their status',
        'Find courier IDs, names and shop membership statuses. Use this list for delivery assignments.',
        ['settings.read'], {}, { data: z.array(courier) }, () => ({ path: '/couriers', errorMessages: deliveryErrors }), read),
    definePartnerTool('delivery_list', 'Read the delivery queue',
        'Filter orders by time, handoff method, zone, pickup point and courier. Addresses and instructions are withheld from the queue.',
        sales, {
            status: z.enum(['available', 'assigned', 'completed']).optional(),
            from: timestamp.optional().describe('Inclusive start, RFC 3339 with offset.'),
            to: timestamp.optional().describe('Exclusive end, RFC 3339 with offset.'),
            zone_id: z.number().int().min(0).max(2147483647).optional(), pickup_point_id: reference.optional(),
            courier_id: reference.optional(), delivery_method_id: deliveryMethodId.optional(), ...partnerPaging,
        }, page(masked), ({ limit, cursor, ...query }) => {
            if (query.from && query.to && Date.parse(query.from) >= Date.parse(query.to)) return { error: 'The end must follow the start of the delivery window.' };
            return { path: '/deliveries', query, page: { limit, cursor }, errorMessages: deliveryErrors };
        }, read),
    definePartnerTool('order_fulfillment_get', 'Read order handoff details',
        'Check the method, slot, fee, total, status and current version before making any change. Request address and instructions only if needed.',
        sales, { order_id: id, include_address: z.boolean().optional().describe('Requires customers.read and an authorized active profile.') },
        { data: delivery }, ({ order_id, include_address }) => ({
            path: '/orders/' + order_id + '/fulfillment', query: { include_address: include_address ? 'true' : undefined },
            errorMessages: deliveryErrors,
            projection: z.object({ data: include_address ? delivery : masked }).refine(({ data }) => data.order_id === String(order_id)),
        }), read),
    definePartnerTool('order_fulfillment_update', 'Plan an order handoff',
        'Review order_fulfillment_get first. Confirm the new method, time, fee and resulting gross total with the user.',
        ['sales.write', 'sales.read', 'customers.read', 'settings.read'], {
            ...confirmed, order_id: id, expected_version: fulfillmentVersion, delivery_method_id: deliveryMethodId,
            scheduled_at: timestamp.refine(value => value.slice(17, 19) === '00').describe('RFC 3339 with an offset and seconds set to 00.'),
            pickup_point_id: reference.optional().describe('Pickup point ID for method 5 when configured.'),
            expected_fee: expectedTotal.describe('Confirmed handoff fee as a decimal string.'),
            expected_total: expectedTotal.describe('Confirmed gross total including the new fee.'),
        }, { data: updated, replayed }, ({ order_id, ...args }) => {
            if (args.pickup_point_id !== undefined && args.delivery_method_id !== 5) return { error: 'A pickup point requires delivery method 5.' };
            return {
                ...write('/orders/' + order_id + '/fulfillment', args, 'PUT'), errorMessages: deliveryErrors,
                projection: z.object({ data: updated.refine(row => row.order_id === String(order_id)
                    && row.delivery_method_id === args.delivery_method_id && row.scheduled_at !== null
                    && Date.parse(row.scheduled_at) === Date.parse(args.scheduled_at)
                    && (args.pickup_point_id === undefined || row.pickup_point_id === args.pickup_point_id)
                    && normalize(row.fee) === normalize(args.expected_fee) && normalize(row.total) === normalize(args.expected_total)), replayed }),
            };
        }, change),
    definePartnerTool('delivery_transition', 'Assign, release or complete a delivery',
        'Confirm the courier and physical handoff action. Claim an available order, release an assignment or finish delivery. Completion records no payment.',
        dispatch, { ...confirmed, order_id: id, courier_id: reference, action: transition, expected_version: fulfillmentVersion },
        { data: assigned, replayed }, ({ order_id, action, ...args }) => ({
            ...write('/deliveries/' + order_id + '/transitions/' + action, args), errorMessages: deliveryErrors,
            projection: z.object({ data: assigned.refine(row => row.order_id === String(order_id) && row.action === action
                && row.status === resultStatus[action] && row.courier_id === (action === 'release' ? null : args.courier_id)), replayed }),
        }), change),
];
