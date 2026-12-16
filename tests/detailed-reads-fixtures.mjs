import { createHash } from 'node:crypto';

export const dates = { from: '2026-03-01', to: '2026-03-31' };
export const cursor = 'aBc-d_' + '.' + 'b'.repeat(43);
export const version = 'e'.repeat(64);
export const pdfBytes = Buffer.from('%PDF-1.7\n% CAFÉ\n%%EOF\n', 'utf8');
export const digest = createHash('sha256').update(pdfBytes).digest('hex');
export const pdfHeaders = {
    'Content-Type': 'application/pdf', 'Content-Length': String(pdfBytes.length),
    'Content-Disposition': 'attachment; filename="quote-100.pdf"; filename*=UTF-8\'\'quote-100.pdf',
    'X-Document-Version': version, 'X-Document-SHA256': digest,
};
const summary = {
    currency: 'EUR', timezone: 'Europe/Paris',
    period: { ...dates, start_at: '2026-03-01T04:00:00+01:00', end_at_exclusive: '2026-04-01T04:00:00+02:00' },
    business_day: { opening_time: '04:00:00', date_field: 'datevaleur' }, cash_register_id: -9,
    order_count: 2, complete: false, unallocated_order_count: 1,
};
export const vat = {
    data: [
        { kind: 'standard', rate: '20.00', taxable_amount: '10.00', net_amount: '10.00', vat_amount: '2.00', gross_amount: '12.00', order_count: 1 },
        { kind: 'unallocated', rate: null, taxable_amount: null, net_amount: '-1.00', vat_amount: '0.00', gross_amount: '-1.00', order_count: 1 },
    ],
    summary: { ...summary, totals: { net_amount: '9.00', vat_amount: '2.00', gross_amount: '11.00' }, rounding_adjustment: '0.00' },
};
export const sales = {
    data: [{ key: '2', quantity: null, order_count: 1, gross_sales_amount: '12.00', refund_amount: '0.00', net_sales_amount: '12.00' }],
    summary: { ...summary, axis: 'seller', top: 2, group_count: 2,
        totals: { gross_sales_amount: '12.00', refund_amount: '-1.00', net_sales_amount: '11.00' } },
    pagination: { next_cursor: cursor },
};
export function documents(shop) {
    return { data: { order_id: 100, version, documents: [
        { id: 'quote', type: 'quote', format: 'pdf', content_type: 'application/pdf', availability: 'available',
            download_path: '/api/partner/v1/orders/100/documents/quote?shop_id=' + shop },
    ] } };
}
export const pdfMetadata = {
    data: { order_id: 100, document_id: 'quote', filename: 'quote-100.pdf', content_type: 'application/pdf',
        size: pdfBytes.length, sha256: digest, version },
};
export const calls = shop => [
    ['report_vat', { ...dates, cashRegisterID: -9 }, '/reports/vat', { ...dates, cash_register_id: '-9' }, vat],
    ['report_sales_breakdown', { ...dates, axis: 'seller', cashRegisterID: -9, top: 2, limit: 1 },
        '/reports/sales-breakdown', { ...dates, axis: 'seller', cash_register_id: '-9', top: '2', limit: '1' }, sales],
    ['order_document_list', { orderID: '100' }, '/orders/100/documents', {}, documents(shop)],
    ['order_document_download', { orderID: 100, documentID: 'quote', version }, '/orders/100/documents/quote', {}, pdfMetadata],
];
