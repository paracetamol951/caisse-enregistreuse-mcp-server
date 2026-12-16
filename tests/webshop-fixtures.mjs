const version = 'a'.repeat(64);
const settings = ['settings.read'];
const preview = ['settings.read', 'catalog.read'];
const sales = ['sales.read'];
const timezone = 'Europe/Paris';
const from = '2030-03-11';
const scheduled_at = from + 'T12:15:00+01:00';
const summary = {
    order_id: '12', scheduled_at, status: 'pack', progress: 'empty', line_count: 1, remaining_lines: 1,
    parcel_count: 0, sent_parcels: 0, weight_kg: '0.000', version,
};
const line = { line_id: 7, name: 'Coffee', quantity: '2.00', remaining_quantity: '2.00' };
const shipment = { ...summary, lines: [line], parcels: [], address: null };
const parcel = { weight_kg: '0.50', lines: [{ line_id: 7, quantity: '1' }] };
const updated = {
    ...shipment, progress: 'partial', lines: [{ ...line, remaining_quantity: '1.00' }], parcel_count: 1,
    weight_kg: '0.500', version: 'b'.repeat(64),
    parcels: [{ number: 1, status: 'pack', weight_kg: '0.500', lines: [{ line_id: 7, quantity: '1.00' }] }],
};

export const webshopCases = [
    {
        name: 'webshop_status_get', path: '/webshop/status', scopes: settings,
        payload: { data: { published: true, open_now: true, accepting_orders: true, timezone, checked_at: scheduled_at,
            delivery_method_ids: [0, 1], payment_methods: ['cash'], reasons: [] } },
    },
    {
        name: 'webshop_opening_hours_get', path: '/webshop/opening-hours', scopes: settings,
        payload: { data: { timezone, opening_mode: 'weekly', delivery_method_ids: [0, 1],
            days: [{ weekday: 1, periods: [{ start: '09:00', end: '15:00' }] }], exceptions: [],
            schedule_mode: 'slots', minimum_delay_minutes: 15, slot_minutes: 15, max_horizon_days: 5 } },
    },
    {
        name: 'fulfillment_availability', path: '/fulfillment/availability', method: 'POST', scopes: preview,
        body: { delivery_method_id: 1, from, days: 2, lines: [{ item_id: 1, quantity: 1.5 }], zone_id: 3 },
        payload: { data: { timezone, delivery_method_id: 1, slots: [{ start: scheduled_at, end: from + 'T12:30:00+01:00' }],
            excluded: [{ date: '2030-03-12', reason: 'closed', count: 1 }], reasons: [], reserved: false } },
    },
    {
        name: 'delivery_quote', path: '/delivery-quotes', method: 'POST', scopes: preview,
        body: { amount: '12.00', scheduled_at, zone_id: 3 },
        payload: { data: { eligible: true, zone_id: 3, minimum: '5.00', fee: '2.00', total: '14.00', currency: 'EUR',
            valid_until: scheduled_at, reasons: [] } },
    },
    {
        name: 'shipment_list', path: '/shipments', scopes: sales,
        args: { from, status: 'pack', progress: 'empty', limit: 3 }, query: { from, status: 'pack', progress: 'empty', limit: '3' },
        payload: { data: [summary], pagination: { next_cursor: null } },
    },
    {
        name: 'order_shipment_get', path: '/orders/12/shipment', scopes: sales, args: { order_id: 12 },
        payload: { data: shipment },
    },
    {
        name: 'order_shipment_update', path: '/orders/12/shipment', method: 'PUT', scopes: ['sales.write', 'sales.read', 'settings.read'],
        args: { order_id: 12 }, body: { expected_version: version, confirm: true, parcels: [parcel] },
        payload: { data: updated, replayed: false },
    },
].map(item => {
    const key = item.body?.confirm ? 'request-' + item.name : undefined;
    return { method: 'GET', ...item, key, args: { ...item.args, ...item.body, ...(key ? { idempotency_key: key } : {}) } };
});
