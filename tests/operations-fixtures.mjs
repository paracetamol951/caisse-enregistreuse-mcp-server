const version = 'a'.repeat(64);
const changes = { confirm: true, expected_version: version };
const updated = { version: 'b'.repeat(64), changed_at: '2026-03-11T12:15:00+01:00' };
const local = '2026-03-11T12:00:00';
const scheduled_at = local + '+01:00';
const pagination = { next_cursor: null };
const fulfillment = {
    order_id: '12', delivery_method_id: 1, scheduled_at, status: 'available', courier_id: null,
    zone_id: 1, pickup_point_id: null, shipping_status: null, fee: '2.00', total: '14.00', currency: 'EUR',
    address: null, instructions: null, version,
};
const ticket = {
    order_id: 12, invoice_number: 84, paid: true, scheduled_at, priority: 1, step: 1, remaining_lines: 1,
    requires_validation: false, version,
    lines: [{ line_id: 7, station_id: 2, step: 1, kind: 'item', name: 'Coffee', quantity: '2.000',
        instructions: 'No sugar', status: 'pending' }],
};
const station = {
    station_id: 2, name: 'Bar', position: 1, manual_send: true, requires_validation: false,
    auto_validation: false, auto_complete: true, step_markers: true,
};
const sales = ['sales.read'];
const dispatch = ['sales.write', 'sales.read', 'settings.read'];
export const operationsCases = [
    {
        name: 'preparation_station_list', scopes: sales, path: '/preparation/stations', args: {},
        payload: { data: [station], pagination },
    },
    {
        name: 'preparation_order_list', scopes: sales, path: '/preparation/orders',
        args: { station_id: 2, step: 1, from: local, status: 'pending', limit: 3 },
        query: { station_id: '2', step: '1', from: local, status: 'pending', limit: '3' },
        payload: { data: [ticket], pagination },
    },
    {
        name: 'order_line_preparation_update', scopes: ['sales.write', 'sales.read', 'catalog.read'], method: 'PATCH',
        path: '/orders/12/lines/7/preparation', args: { order_id: 12, line_id: 7 },
        body: { ...changes, station_id: 2, status: 'prepared', confirm_stock: true },
        payload: { data: { order_id: 12, line_id: 7, station_id: 2, step: 1, status: 'prepared', completed: true,
            remaining_lines: 0, version: updated.version }, replayed: false },
    },
    {
        name: 'courier_list', scopes: ['settings.read'], path: '/couriers', args: {},
        payload: { data: [{ id: 7, nom: 'Martin', prenom: 'Alex', statut: 1 }] },
    },
    {
        name: 'delivery_list', scopes: sales, path: '/deliveries',
        args: { status: 'available', zone_id: 1, from: scheduled_at, limit: 50 },
        query: { status: 'available', zone_id: '1', from: scheduled_at, limit: '50' },
        payload: { data: [fulfillment], pagination },
    },
    {
        name: 'order_fulfillment_get', scopes: sales, path: '/orders/12/fulfillment', args: { order_id: 12 },
        payload: { data: fulfillment },
    },
    {
        name: 'order_fulfillment_update', scopes: ['sales.write', 'sales.read', 'customers.read', 'settings.read'], method: 'PUT',
        path: '/orders/12/fulfillment', args: { order_id: 12 },
        body: { ...changes, delivery_method_id: 1, scheduled_at, expected_fee: '2', expected_total: '14.0' },
        payload: { data: { ...fulfillment, ...updated, action: 'update' }, replayed: false },
    },
    {
        name: 'delivery_transition', scopes: dispatch, method: 'POST',
        path: '/deliveries/12/transitions/claim', args: { order_id: 12, action: 'claim' },
        body: { ...changes, courier_id: 7 },
        payload: { data: { ...fulfillment, ...updated, action: 'claim', courier_id: 7, status: 'assigned' }, replayed: false },
    },
].map(item => {
    const key = item.body ? 'request-' + item.name : undefined;
    return { method: 'GET', ...item, key, args: { ...item.args, ...item.body, ...(key ? { idempotency_key: key } : {}) } };
});
