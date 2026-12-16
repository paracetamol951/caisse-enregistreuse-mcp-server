import { z } from 'zod';
import { definePartnerTool, partnerPagination, partnerPaging } from '../support/partnerDomainTools.js';
import { change, confirmed, decimal, errorMessages, id, normalize, numericId, replayed, version, write } from './merchantWriteContract.js';

const read = { strict: true };
const sales = ['sales.read'] as const;
const date = z.iso.date().refine(value => value >= '1000-01-01');
const status = z.enum(['todo', 'prep', 'pack', 'label', 'handover', 'sent', 'issue']);
const progress = z.enum(['empty', 'partial', 'packed', 'unknown']);
const count = z.number().int().nonnegative();
const summary = z.object({
    order_id: numericId, scheduled_at: z.iso.datetime({ offset: true, precision: 0 }), status, progress,
    line_count: count, remaining_lines: count.nullable(), parcel_count: count, sent_parcels: count, weight_kg: decimal, version,
});
const line = z.object({ line_id: id, quantity: decimal });
const parcel = z.object({ number: id, status, weight_kg: decimal, lines: z.array(line).nullable() });
const address = z.object({
    name: z.string(), line1: z.string(), line2: z.string(), postal_code: z.string(),
    city: z.string(), country: z.string(), instructions: z.string(),
});
const detail = summary.extend({
    lines: z.array(line.extend({ name: z.string(), remaining_quantity: decimal.nullable() })),
    parcels: z.array(parcel), address: address.nullable(),
});
const masked = detail.extend({ address: z.null().catch(null) });
const packedLine = z.object({
    line_id: id.describe('Copy the order line ID from order_shipment_get.'),
    quantity: z.string().regex(/^(?:0|[1-9]\d{0,8})(?:\.\d{1,5})?$/).refine(value => Number(value) > 0),
}).strict();
const composition = z.object({
    weight_kg: z.string().regex(/^(?:0|[1-9]\d{0,3})(?:\.\d{1,3})?$/).refine(value => Number(value) <= 1000)
        .describe('Weight in kilograms, 0 to 1000, with up to three decimal places.'),
    lines: z.array(packedLine).min(1).max(100)
        .refine(rows => new Set(rows.map(row => row.line_id)).size === rows.length, 'Combine duplicate lines per parcel.'),
}).strict();
const shipmentErrors = {
    ...errorMessages,
    version_conflict: 'Reload order_shipment_get and confirm the revised parcel contents before retrying.',
    shipment_not_found: 'Choose a shipping order from shipment_list in this shop.',
    shipment_locked: 'Check whether a parcel is labelled, handed over, shipped or needs manual review in Kash.',
    invalid_parcel: 'Check parcel limits, line counts and weights. Keep the generated contents text within 1000 bytes per parcel.',
    invalid_shipment_quantity: 'Review line IDs and quantities across all parcels against order_shipment_get.',
};

function matchesParcels(rows: z.infer<typeof parcel>[], expected: z.infer<typeof composition>[]) {
    return rows.length === expected.length && rows.every((row, i) => {
        const input = expected[i];
        if (normalize(row.weight_kg) !== normalize(input.weight_kg) || row.lines?.length !== input.lines.length) return false;
        const quantities = new Map(row.lines.map(line => [line.line_id, normalize(line.quantity)]));
        return input.lines.every(line => quantities.get(line.line_id) === normalize(line.quantity));
    });
}

export const shipmentTools = [
    definePartnerTool('shipment_list', 'List orders for shipping',
        'Check packing progress, remaining lines, parcel counts and weights by shop-local date. Sent shipments are excluded by default. Carrier tracking is separate.',
        sales, {
            from: date.optional().describe('Inclusive local date, YYYY-MM-DD.'),
            to: date.optional().describe('Exclusive local date, YYYY-MM-DD.'),
            status: status.optional(), progress: progress.optional(), ...partnerPaging,
        }, { data: z.array(summary).max(200), pagination: partnerPagination }, ({ limit, cursor, ...query }) => {
            if (query.from && query.to && query.from >= query.to) return { error: 'The end date must follow the start date.' };
            return { path: '/shipments', query, page: { limit, cursor }, errorMessages: shipmentErrors };
        }, read),
    definePartnerTool('order_shipment_get', 'Inspect shipment contents',
        'Read order lines, quantities still to pack, parcel contents, weight and the current version. Only request the shipping address if needed.',
        sales, { order_id: id, include_address: z.boolean().optional().describe('Requires customers.read and an authorized active profile.') },
        { data: detail }, ({ order_id, include_address }) => ({
            path: '/orders/' + order_id + '/shipment', query: { include_address: include_address ? 'true' : undefined },
            projection: z.object({ data: include_address ? detail : masked }).refine(({ data }) => data.order_id === String(order_id)),
            errorMessages: shipmentErrors,
        }), read),
    definePartnerTool('order_shipment_update', 'Save the full parcel composition',
        'Read order_shipment_get first. Confirm the full replacement, quantities per line and parcel weights. This action neither ships parcels nor notifies customers.',
        ['sales.write', 'sales.read', 'settings.read'], {
            ...confirmed, order_id: id, expected_version: version.describe('Copy data.version from the latest order_shipment_get.'),
            parcels: z.array(composition).min(1).max(50).refine(
                rows => rows.reduce((count, row) => count + row.lines.length, 0) <= 500, 'At most 500 entries across parcels.'),
        }, { data: masked, replayed }, ({ order_id, ...args }) => ({
            ...write('/orders/' + order_id + '/shipment', args, 'PUT'),
            projection: z.object({ data: masked.refine(row => row.order_id === String(order_id)
                && row.parcel_count === args.parcels.length && matchesParcels(row.parcels, args.parcels)), replayed }),
            errorMessages: shipmentErrors,
        }), change),
];
