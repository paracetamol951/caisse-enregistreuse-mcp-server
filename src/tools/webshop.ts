import { z } from 'zod';
import { deliveryMethodId } from '../schemas.js';
import { definePartnerTool } from '../support/partnerDomainTools.js';
import { cartQuoteInputSchema } from './cartQuote.js';
import { decimal, errorMessages, expectedTotal, id, reference } from './merchantWriteContract.js';

const read = { strict: true };
const settings = ['settings.read'] as const;
const preview = ['settings.read', 'catalog.read'] as const;
const timezone = z.string();
const timestamp = z.iso.datetime({ offset: true, precision: 0 }).refine(value => value >= '1000-01-01');
const date = z.iso.date().refine(value => value >= '1000-01-01');
const zone = z.number().int().min(0).max(2147483647);
const reasons = z.array(z.string());
const delivery_method_ids = z.array(deliveryMethodId);
const storefront = z.object({
    published: z.boolean(), open_now: z.boolean(), accepting_orders: z.boolean(), timezone, checked_at: timestamp,
    delivery_method_ids, payment_methods: z.array(z.string()), reasons,
});
const period = z.object({ start: z.string(), end: z.string() });
const hours = z.object({
    timezone, opening_mode: z.enum(['always', 'closed', 'weekly', 'presence']), delivery_method_ids,
    days: z.array(z.object({ weekday: id.max(7), periods: z.array(period) })),
    exceptions: z.array(z.never()).max(0), schedule_mode: z.enum(['immediate', 'flexible', 'slots']),
    minimum_delay_minutes: z.number().int().nonnegative(), slot_minutes: id.nullable(),
    max_horizon_days: z.number().int().nonnegative(),
});
const slots = z.object({
    timezone, delivery_method_id: deliveryMethodId,
    slots: z.array(z.object({ start: timestamp, end: timestamp })),
    excluded: z.array(z.object({ date, reason: z.string(), count: id })), reasons, reserved: z.literal(false),
});
const quote = z.object({
    eligible: z.boolean(), zone_id: id.nullable(), minimum: decimal, fee: decimal.nullable(),
    total: decimal.nullable(), currency: z.string().regex(/^[A-Z]{3}$/), valid_until: timestamp, reasons,
}).refine(row => row.eligible ? row.fee !== null && row.total !== null : row.fee === null && row.total === null);
const webshopErrors = {
    ...errorMessages,
    delivery_unavailable: 'Check the delivery zone, schedule and webshop settings.',
    zone_not_found: 'Choose a delivery zone configured for the connected shop.',
    pickup_not_found: 'Select an active pickup point for the connected shop.',
    unsupported_pricing: 'Check the cart and delivery rules at the register.',
    invalid_scheduled_at: 'Supply a future handoff time with an explicit UTC offset and seconds set to 00.',
};

export const webshopTools = [
    definePartnerTool('webshop_status_get', 'Check webshop availability',
        'Check publication, current opening, enabled handoff methods, payment options and reasons the webshop may reject an order.',
        settings, {}, { data: storefront }, () => ({ path: '/webshop/status', errorMessages: webshopErrors }), read),
    definePartnerTool('webshop_opening_hours_get', 'Read webshop opening hours',
        'Read regular hours by weekday, shop time zone, minimum delay, scheduling mode and booking horizon.',
        settings, {}, { data: hours }, () => ({ path: '/webshop/opening-hours', errorMessages: webshopErrors }), read),
    definePartnerTool('fulfillment_availability', 'Check webshop handoff times',
        'Find eligible slots for a cart, handoff method and local date range of up to seven days. Review exclusions. No slot or stock is reserved.',
        preview, {
            delivery_method_id: deliveryMethodId, from: date.describe('First local date, YYYY-MM-DD.'),
            days: id.max(7).optional(), lines: cartQuoteInputSchema.shape.lines,
            pickup_point_id: reference.optional().describe('Required for method 5 when pickup points are managed.'),
            zone_id: zone.optional().describe('Required for method 1 when zones are enabled. Use 0 outside all zones.'),
        }, { data: slots }, body => {
            if (body.pickup_point_id !== undefined && body.delivery_method_id !== 5) return { error: 'A pickup point requires method 5.' };
            if (body.zone_id !== undefined && body.delivery_method_id !== 1) return { error: 'A delivery zone requires method 1.' };
            return {
                path: '/fulfillment/availability', body, errorMessages: webshopErrors,
                projection: z.object({ data: slots.refine(row => row.delivery_method_id === body.delivery_method_id) }),
            };
        }, read),
    definePartnerTool('delivery_quote', 'Quote a webshop delivery',
        'Estimate eligibility, minimum order amount, fee and total for a slot. Supply either a zone or destination coordinates. Check again at checkout.',
        preview, {
            amount: expectedTotal.describe('Gross amount before delivery as a decimal string. The webshop checks the minimum before adding the fee.'),
            scheduled_at: timestamp.refine(value => value.slice(17, 19) === '00').describe('RFC 3339 with an offset and seconds set to 00.'),
            zone_id: zone.optional(), address: z.object({
                latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180),
            }).strict().refine(point => point.latitude !== 0 || point.longitude !== 0, 'Choose a valid destination.').optional(),
        }, { data: quote }, body => {
            if ((body.zone_id === undefined) === (body.address === undefined)) return { error: 'Supply either zone_id or address.' };
            return {
                path: '/delivery-quotes', body, errorMessages: webshopErrors,
                projection: z.object({ data: quote.refine(row => body.zone_id === undefined || row.zone_id === (body.zone_id || null)) }),
            };
        }, { ...read, oauthOmit: ['address'], oauthInput: {
            zone_id: zone.describe('Delivery zone configured in this shop, or 0 outside all zones.'),
        } }),
];
