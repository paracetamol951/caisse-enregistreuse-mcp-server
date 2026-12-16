import { operationsCases } from './operations-fixtures.mjs';
import { webshopCases } from './webshop-fixtures.mjs';

export const version = 'a'.repeat(64);
const customer = {
    id: 8, version, fields: { nom: 'Durand', email: 'alex@example.test', codeBarre: '000123' },
    billing_address: {}, delivery_address: {}, delivery_same_as_billing: true, masked_fields: ['pieceID'],
};
const order = {
    id: '12', archived: false, state: 'open', preparation_status: 'pending', scheduled_at: null,
    timezone: '+01:00', version: 'b'.repeat(64), snapshot_version: version, allowed_transitions: [], history: [],
    order: { id: '12', seller_id: 0, invoice_number: null, cashbox_id: 2, status: 'open', completed: false,
        delivery_method_id: 0, created_at: null, validated_at: null, value_at: null, business_day: '2026-03-11',
        timezone: '+01:00', total: '12.00', paid: '0.00', currency: 'EUR' },
    lines: [{ id: 7, product_id: 2, department_id: 1, label: 'Article', quantity: '1.00',
        unit_price: '12.00', stored_total: '12.00', total: '12.00' }],
};
const payment = {
    cash_register_id: 2, payments: [{ payment_method_id: 1, amount: '3.50' }, { payment_method_id: 5, amount: '1.00' }],
};
const result = {
    order_id: '12', cash_register_id: '2', version, total_amount: '12.00',
    before: { paid_amount: '0.00', balance: '12.00', validated: false, closed: false },
    after: { paid_amount: '4.50', balance: '7.50', validated: true, closed: false },
};
function split(recorded) {
    return payment.payments.map(({ amount, payment_method_id }, i) => ({
        amount, payment_method_id: String(payment_method_id), payment_id: recorded ? String(10 + i) : null,
    }));
}
export const writeCases = [
    ['customer_create', ['customers.write', 'customers.read'], '/customers',
        { external_id: 'CRM:123', fields: customer.fields, confirm: true }, { data: { ...customer, external_id: 'CRM:123' }, replayed: false }],
    ['customer_update', ['customers.write', 'customers.read'], '/customers/8',
        { fields: { prenom: null, ville: 'Nantes' }, expected_version: version, confirm: true },
        { data: { ...customer, billing_address: { ville: 'Nantes' } }, replayed: true }],
    ['order_create_json', ['sales.write', 'sales.read', 'catalog.read'], '/orders',
        { type: 'open', lines: [{ item_id: 2, quantity: 1, variant_ids: [101] }], customer_id: 8, cash_register_id: 2,
            context: 'on_premises', expected_total: '12.00', external_id: 'web-123', confirm: true },
        { data: { ...order, external_id: 'web-123' }, replayed: false }],
    ['order_update', ['sales.write', 'sales.read', 'catalog.read'], '/orders/12',
        { operations: [{ op: 'set_quantity', line_id: 7, quantity: 1.5 }, { op: 'remove', line_id: 8 },
            { op: 'add', item_id: 4, quantity: 1 }], expected_total: '24.00', expected_version: version, customer_id: null, confirm: true },
        { data: order, replayed: false }],
    ['order_payment_preview', ['sales.read', 'payments.read'], '/orders/12/payments/preview',
        payment, { data: { ...result, preview: true, payments: split(false) } }],
    ['order_payment_record', ['sales.write', 'sales.read', 'payments.read'], '/orders/12/payments',
        { ...payment, expected_version: version, external_id: 'settled-123', confirm: true },
        { data: { ...result, preview: false, payments: split(true), external_id: 'settled-123' }, replayed: false }],
].map(([name, scopes, path, body, payload]) => {
    const key = body.confirm ? 'request-' + name : undefined;
    const method = name.endsWith('_update') ? 'PATCH' : 'POST';
    const args = { ...body, ...(key ? { idempotency_key: key } : {}),
        ...(path.startsWith('/orders/') ? { order_id: 12 } : path.startsWith('/customers/') ? { customer_id: 8 } : {}) };
    return { name, scopes, path, body, payload, key, method, args };
});

// Requests and replies used by the managed client and both OAuth protocol versions.
const orderScopes = ['sales.write', 'sales.read', 'catalog.read'];
const paymentScopes = ['sales.read', 'payments.read'];
const returnScopes = [...paymentScopes, 'catalog.read'];
const changes = { confirm: true, expected_version: version };
const stock = { ...changes, confirm_stock: true, expected_total: '12.00' };
const receipt = {
    id: '12', state: 'quote', preparation_status: 'pending', snapshot_version: 'c'.repeat(64), total: '12.00',
    line_id: null, invoice_number: null,
};
const paymentDetail = {
    id: 21, order_id: 12, invoice_number: 87, customer_id: 8, cashbox_id: 2, payment_method_id: 5, payment_type_id: 1,
    paid_at: '2026-03-11T12:15:00+01:00', kind: 'payment', amount: '5.00', tendered_amount: '6.00', change_amount: '1.00',
    tip_amount: '0.00', parent_payment_id: null, reference: '****1234', original_payment_id: null, reversed_by_payment_id: 22,
    currency: 'EUR', status: 'reversed', source: 'archive',
    allocation: { order_id: 12, currency: 'EUR', amount: '5.00', destination: 'cash', customer_credit_delta: null },
};
const advance = {
    order_id: '12', payment_id: '23', cash_register_id: '2', payment_method_id: '9', amount: '2.50',
    paid_amount: '2.50', total_amount: '12.00', balance: '9.50', currency: 'EUR', validated: false, external_id: 'advance-023',
};
const returned = {
    order_id: '12', currency: 'EUR', total: '12.00', returned_amount: '3.00', remaining_amount: '9.00',
    uncertain: false, eligible: true, reason: null,
    lines: [{ line_id: '7', product_id: '2', quantity: '2.000', amount: '12.00',
        returned_quantity: '0.500', remaining_quantity: '1.500', remaining_amount: '9.00' }],
    credits: [{ order_id: '8', invoice_number: '13', amount: '3.00', tracked: true }],
};
const refund = {
    cash_register_id: 2, payment_method_id: 5, lines: [{ line_id: 7, quantity: 0.75, restock: true }],
};
const plan = {
    order_id: '12', currency: 'EUR', cash_register_id: '2', payment_method_id: '5', version,
    amount: '4.50', vat: '0.75', discount: '0.00', external_refund_initiated: false,
    lines: [{ line_id: '7', quantity: '0.750', amount: '4.50', vat: '0.75', discount: '0.00', restock: true,
        product_stock_delta: '0.750', department_stock_delta: '0.000' }],
};
export const lifecycleCases = [
    ['order_transition', orderScopes, 'POST', '/orders/12/transitions/validate', { order_id: 12, action: 'validate' },
        { ...stock, confirm_invoice: true, cash_register_id: 2 },
        { ...receipt, action: 'validate', state: 'validated', invoice_number: '87' }],
    ['order_line_remove', orderScopes, 'DELETE', '/orders/12/lines/9', { order_id: 12, line_id: 9 },
        { ...stock, expected_total: '9.5' }, { ...receipt, action: 'remove_line', line_id: '9', total: '9.50' }],
    ['order_draft_discard', orderScopes, 'DELETE', '/orders/12', { order_id: 12 },
        stock, { ...receipt, action: 'discard', state: 'discarded', preparation_status: null, snapshot_version: null }],
    ['payment_get', paymentScopes, 'GET', '/payments/21', { payment_id: 21 }, undefined, paymentDetail],
    ['order_advance_record', ['sales.write', ...paymentScopes], 'POST', '/orders/12/advances', { order_id: 12 },
        { ...changes, cash_register_id: 2, payment_method_id: 9, amount: '2.5', external_id: advance.external_id }, advance],
    ['order_return_list', paymentScopes, 'GET', '/orders/12/returns', { order_id: 12 }, undefined, returned],
    ['order_return_preview', returnScopes, 'POST', '/orders/12/returns/preview', { order_id: 12 }, refund, plan],
    ['order_return_create', ['sales.write', ...returnScopes, 'catalog.write'], 'POST', '/orders/12/returns', { order_id: 12 },
        { ...changes, ...refund, external_id: 'credit-088' },
        { ...plan, id: '112', invoice_number: '88', payment_id: '24', external_id: 'credit-088' }],
].map(([name, scopes, method, path, ids, body, data]) => {
    const key = body?.confirm ? 'request-' + name : undefined;
    const args = { ...body, ...ids, ...(key ? { idempotency_key: key } : {}) };
    const payload = { data, ...(key ? { replayed: false } : {}) };
    return { name, scopes, path, body, payload, key, method, args };
});
export const merchantCases = [...writeCases, ...lifecycleCases, ...operationsCases, ...webshopCases];
