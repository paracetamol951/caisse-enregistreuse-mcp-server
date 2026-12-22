import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';
import { Client as ModernClient, StreamableHTTPClientTransport as ModernHttpTransport } from '@modelcontextprotocol/client';
import { mountKashOAuthMcp } from '../src/support/kashOAuthMcp.ts';
import { workerOutput } from '../src/support/workerOutputs.ts';
import { calls as detailedCalls, dates as reportDates, version as documentVersion } from './detailed-reads-fixtures.mjs';
import { merchantCases as sharedCases } from './merchant-writes-fixtures.mjs';

// Preserve the mixed edit fixture for STDIO. OAuth uses a dedicated removal.
const merchantCases = sharedCases.map(entry => {
    if (entry.name !== 'order_update') return entry;
    const operations = entry.args.operations.filter(op => op.op !== 'remove');
    return { ...entry, args: { ...entry.args, operations }, body: { ...entry.body, operations } };
});

function assertPortablePatterns(schema, path) {
    if (!schema || typeof schema !== 'object') return;
    if (typeof schema.pattern === 'string') {
        assert.doesNotThrow(() => new RegExp(schema.pattern), path + '.pattern');
    }
    for (const [key, value] of Object.entries(schema)) {
        assertPortablePatterns(value, path + '.' + key);
    }
}

test('mailbox_get publishes a JSON object and normalizes only the empty PHP array', () => {
    const schema = workerOutput('mailbox_get');
    const sent = schema.toJSONSchema().properties.mailbox.properties.sent;
    assert.equal(sent.properties.statuses.type, 'object');
    const counts = { total: 0, unread: 0 };
    const response = (statuses, total = 0) => ({ mailbox: {
        address: null, sender_address: null, sending_enabled: false,
        all: counts, inbox: counts, sent: { total, statuses },
    } });
    assert.deepEqual(schema.parse(response([])), response({}));
    assert.deepEqual(schema.parse(response({})), response({}));
    const partial = response({ delivered: 2, bounced: 1 }, 3);
    assert.deepEqual(schema.parse(partial), partial);
    for (const invalid of [null, undefined, [1], { unknown: 1 }, { sent: -1 }, { sent: 1.5 }, { sent: '1' }]) {
        assert.equal(schema.safeParse(response(invalid)).success, false);
    }
});

let legacyTools;
const testProtocol = protocolVersion => test(`PHP OAuth protects Kash MCP tools over ${protocolVersion}`, async () => {
    const modern = protocolVersion === '2026-07-28';
    const issuer = 'https://issuer.example';
    const resource = 'https://mcp.example/mcp';
    const serviceToken = 's'.repeat(64);
    const token = 'a'.repeat(80);
    const reference = 'b'.repeat(64);
    const originalFetch = globalThis.fetch;
    process.env.MCP_KASH_OAUTH_ISSUER = issuer;
    process.env.MCP_KASH_OAUTH_RESOURCE = resource;
    process.env.MCP_KASH_OAUTH_SERVICE_TOKEN = serviceToken;
    let authMode = 'allowed';
    let calls = 0;
    let products = 0;
    const workerCalls = [];
    const v1MailboxPaths = {
        getMailbox: '/mailbox', getMailboxMessages: '/mailbox/messages',
        getMailboxMessage: '/mailbox/message', getMailboxReplies: '/mailbox/replies',
        getMailboxFolders: '/mailbox/folders', downloadMailboxAttachment: '/mailbox/attachment',
    };
    const shopToken = 'mcp2_' + 'c'.repeat(80);
    const otherToken = 'mcp2_' + 'd'.repeat(80);
    const shopReference = 'e'.repeat(64);
    const otherReference = 'f'.repeat(64);
    const claudeClient = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
    const chatGptClient = 'https://chatgpt.com/oauth/client.json';
    let shopClient = chatGptClient;
    let workerStatus = 200;
    let saleReply;
    let shopCanWriteCustomers = false;
    let shopCanReadSales = false;
    let shopCanReadCustomers = true;
    let catalogAccess = 'catalog.read catalog.write';
    const stockCalls = [];
    const purchaseCalls = [];
    const merchantReads = [];
    const merchantWrites = [];
    const dispatchCalls = [];
    let dispatchReply;
    const inventoryReads = [];
    const reportReads = [];
    const detailed = detailedCalls('31');
    const documentUrl = issuer + '/oauth/order-document?ref=' + 'b'.repeat(160);
    const openDocument = { data: { order_id: 100, document_id: 'quote', version: documentVersion,
        open_url: documentUrl, expires_at: new Date(Date.now() + 540000).toISOString() } };
    const readScopes = {
        shop_get_capabilities: [], customer_list: ['customers.read'], customer_get: ['customers.read'],
        order_list: ['sales.read'], order_get: ['sales.read'], payment_list: ['sales.read', 'payments.read'],
        receivable_list: ['sales.read', 'payments.read'], customer_statement: ['sales.read', 'payments.read', 'customers.read'],
        report_vat: ['reports.read'], report_sales_breakdown: ['reports.read'],
        business_overview: ['reports.read'], sales_compare: ['reports.read'],
        product_performance: ['reports.read'], sales_patterns: ['reports.read'],
        stock_recommendations: ['catalog.read'],
        order_document_list: ['sales.read', 'invoices.read'], order_document_download: ['sales.read', 'invoices.read'],
    };
    const timelineCalls = [];
    const agendaCalls = [];
    let agendaAccess = '';
    const agendaScopes = {
        agenda_service_list: ['agenda.read'], agenda_staff_list: ['agenda.read'],
        agenda_appointment_list: ['agenda.read'], agenda_appointment_get: ['agenda.read'], agenda_availability: ['agenda.read'],
        agenda_appointment_create: ['agenda.write', 'agenda.read', 'sales.write', 'sales.read', 'catalog.read'],
        agenda_appointment_update: ['agenda.write', 'agenda.read'],
        agenda_appointment_transition: ['agenda.write', 'agenda.read'],
    };
    let timelineAccess = 'settings.read settings.write';
    const timelineScopes = {
        timeline_sales: 'reports.read', timeline_get_range: 'reports.read', timeline_event_growth: 'reports.read',
        timeline_list_events: 'timeline.read', timeline_get_event: 'timeline.read', timeline_list_groups: 'timeline.read',
        timeline_list_cash_registers: 'timeline.read', timeline_create_event: 'timeline.write',
        timeline_update_event: 'timeline.write', timeline_archive_event: 'timeline.write', timeline_restore_event: 'timeline.write',
        timeline_create_group: 'timeline.write', timeline_update_group: 'timeline.write', timeline_archive_group: 'timeline.write',
    };
    const orderVersion = 'f'.repeat(64);
    const linkedDelivery = {
        id: '60', order_id: '13', status: 'PartiellementRecue', version: 'a'.repeat(64), remainder: [],
        lines: [{ order_line_id: '71', product_id: '2', previous_stock: '4', added: '6', new_stock: '10', remaining: '4' }],
    };
    const coffee = { id: '2', title: 'Coffee', price: '2.00', barcode: '000123', stock: '4.125', buyingPrice: '0.75' };
    const coffeeListed = { ...coffee, deptID: '7', deptName: 'Drinks', stockAlert: '5.50', stockThreshold: '5.50', stockThresholdSource: 'product' };
    const defaultThreshold = { deptID: '0', deptName: null, stockAlert: null, stockThreshold: '5.00', stockThresholdSource: 'default' };
    const productDetails = { data: { ...coffee, unitID: '53', internalID: 'B-10', stockAlert: '1', supplierID: '42' } };
    const receipt = { data: { receiptID: '11', items: [{ productID: '2', previousStock: '4.125', added: '3', newStock: '7.125' }] }, replayed: false };
    const directReceipt = {
        id: '11', order_id: null, supplier_id: null, supplier: 'Coffee', origin: 'direct',
        received_at: '2026-03-19', closed_order: false, status: 'active', version: '0',
    };
    const lineWithoutCost = {
        id: '71', order_line_id: null, destination: 'article', stock_id: '2', label: 'Coffee', stock_unit: 'pieces',
        pack_name: 'Box', packs: '1', pack_size: '3', quantity: '3', order_quantity: null,
    };
    const pricedLine = { ...lineWithoutCost, unit_buying_price_ht: '1.23', purchase_cost: '3.69', cost_currency: 'EUR' };
    let mailboxAccess = 'mailbox.read mailbox.write mailbox.send';
    const mailboxRequestId = 'c'.repeat(64);
    const mailboxKey = 'd'.repeat(32);
    const approvalUrl = issuer + '/oauth/mailbox/approve?request=' + mailboxRequestId;
    const downloadUrl = issuer + '/oauth/mailbox/attachment?ref=' + 'e'.repeat(1024);
    const messageUrl = issuer + '/oauth/mailbox/message?ref=' + 'a'.repeat(160);
    const expiresAt = new Date(Date.now() + 300000).toISOString();
    const inboxMessage = { id: 12, box: 'inbox', subject: 'Example', read: false };
    const mailboxCounts = { total: 1, unread: 1 };
    const listPage = { total: 1, page: 1, per_page: 25, pages: 1, has_more: false };
    const pendingApproval = { approval_required: true, status: 'pending', request_id: mailboxRequestId, expires_at: Math.floor(Date.now() / 1000) + 400, approval_url: approvalUrl };
    const mailboxCases = [
        ['mailbox_get', 'mailbox.read', 'GET', 'getMailbox', {}, {},
            { mailbox: { address: null, sender_address: null, sending_enabled: false, provisioned: false,
                all: mailboxCounts, inbox: mailboxCounts, sent: { total: 0, statuses: [] } } }],
        ['mailbox_list_messages', 'mailbox.read', 'GET', 'getMailboxMessages',
            { page: 1, read: false, search: 'Example', from: '2026-01-10' },
            { box: 'inbox', page: '1', read: '0', search_header: '1', from: '2026-01-10' },
            { box: 'inbox', messages: [inboxMessage], ...listPage }],
        ['mailbox_get_message', 'mailbox.read', 'GET', 'getMailboxMessage', { id: 12, box: 'inbox' }, { id: '12', box: 'inbox' },
            { message: { ...inboxMessage, text_body: 'Hello', text_truncated: false, html_body: '<img src="example">',
                has_html_body: true, attachment_count: 1, open_url: messageUrl, expires_at: expiresAt,
                attachments: [{ id: 7, name: 'receipt.pdf', available: true, content_type: 'application/pdf',
                    download_url: '/legacy?key=secret', content_base64: 'binary' }], postmark_message_id: 'private' } }],
        ['mailbox_list_replies', 'mailbox.read', 'GET', 'getMailboxReplies', { message_id: 12, status: 'sent' },
            { message_id: '12', status: 'sent' }, { box: 'sent', messages: [{ id: 13, box: 'sent', status: 'sent' }], ...listPage }],
        ['mailbox_open_attachment', 'mailbox.read', 'GET', 'downloadMailboxAttachment', { id: 7, box: 'inbox' },
            { id: '7', box: 'inbox' },
            { attachment: { id: 7, box: 'inbox', name: 'receipt.pdf', available: true, open_url: downloadUrl, expires_at: expiresAt, content_base64: 'binary' } }],
        ['mailbox_list_folders', 'mailbox.read', 'GET', 'getMailboxFolders', {}, {},
            { folders: [{ id: 5, name: 'Example', ...mailboxCounts }], all: mailboxCounts, inbox: mailboxCounts }],
        ['mailbox_update_message', 'mailbox.write', 'POST', 'editMailboxMessage',
            { message_id: 12, read: false, replied: true }, { message_id: '12', read: '0', replied: '1' }, { message: inboxMessage }],
        ['mailbox_move_message', 'mailbox.write', 'POST', 'moveMailboxMessage',
            { message_id: 12, folder_id: 0 }, { message_id: '12', folder_id: '0' }, { message_id: 12, folder_id: null }],
        ['mailbox_create_folder', 'mailbox.write', 'POST', 'addMailboxFolder',
            { name: 'Example' }, { name: 'Example' }, { folder_id: 5 }],
        ['mailbox_rename_folder', 'mailbox.write', 'POST', 'editMailboxFolder',
            { folder_id: 5, name: 'Renamed' }, { folder_id: '5', name: 'Renamed' }, { folder_id: 5 }],
        ['mailbox_delete_folder', 'mailbox.write', 'POST', 'delMailboxFolder', { folder_id: 5, confirm: true }, { folder_id: '5', confirm: '1' }, { folder_id: 5 }],
        ['mailbox_request_send', 'mailbox.send', 'POST', 'sendMailboxMessage',
            { to: 'client@example.test', subject: 'Order', body: 'Hello\nWorld', request_key: mailboxKey },
            { to: 'client@example.test', subject: 'Order', body: 'Hello\nWorld', request_key: mailboxKey }, pendingApproval],
        ['mailbox_request_reply', 'mailbox.send', 'POST', 'replyMailboxMessage',
            { message_id: 12, body: 'Thanks', request_key: mailboxKey },
            { message_id: '12', body: 'Thanks', request_key: mailboxKey }, pendingApproval],
    ];
    const mailboxResponses = new Map(mailboxCases.map(([, , , worker, , , data]) => [worker, data]));
    globalThis.fetch = async (url, options) => {
        const target = new URL(url);
        assert.equal(target.origin, issuer);
        assert.equal(options.headers.Authorization, 'Bearer ' + serviceToken);
        if (target.pathname === '/oauth/introspect') {
            calls++;
            const received = options.body.get('token');
            assert.ok([token, shopToken, otherToken].includes(received));
            if (received !== token) {
                const mine = received === shopToken;
                return Response.json({
                    active: true, iss: issuer, aud: resource,
                    client_id: mine ? shopClient : undefined,
                    scope: mine
                        ? catalogAccess + (shopCanReadCustomers ? ' customers.read' : '') + ' sales.write ' + timelineAccess
                            + (shopCanWriteCustomers ? ' customers.write' : '')
                            + (shopCanReadSales ? ' sales.read' : '')
                            + ' ' + mailboxAccess + ' ' + agendaAccess
                        : 'customers.read',
                    exp: Math.floor(Date.now() / 1000) + 60,
                    token_ref: mine ? shopReference : otherReference,
                    shop_id: mine ? '31' : 32,
                });
            }
            if (authMode === 'revoked') return Response.json({ active: false });
            if (authMode === 'down') return Response.json({}, { status: 503 });
            return Response.json({
                active: true, iss: authMode === 'issuer' ? 'https://other-issuer.example' : issuer,
                aud: authMode === 'audience' ? issuer : resource,
                scope: authMode === 'scope' ? 'sales.read' : 'catalog.read',
                exp: Math.floor(Date.now() / 1000) + (authMode === 'expired' ? -10 : 60), token_ref: reference,
            });
        }
        if (dispatchReply && /\/(dispatch(-preview)?|purchase-reminders\/(preview|send))$/.test(target.pathname)) {
            assert.equal(options.headers['X-Kash-Mcp-Token-Ref'], shopReference);
            assert.equal(options.redirect, 'error');
            dispatchCalls.push({ path: target.pathname, body: JSON.parse(options.body), key: options.headers['Idempotency-Key'] });
            return Response.json(dispatchReply, { status: dispatchReply.error ? 403 : 200 });
        }
        const write = merchantCases.find(({ path, method }) => target.pathname === '/api/partner/v1' + path && options.method === method);
        if (write) {
            assert.equal(options.headers['X-Kash-Mcp-Token-Ref'], shopReference);
            assert.equal(options.headers['Content-Type'], write.body ? 'application/json' : undefined);
            assert.equal(options.redirect, 'error');
            merchantWrites.push({ path: write.path, method: options.method, query: Object.fromEntries(target.searchParams),
                body: options.body && JSON.parse(options.body), key: options.headers['Idempotency-Key'] });
            return Response.json(write.payload, { status: write.body?.external_id ? 201 : 200 });
        }
        const detail = detailed.find(([, , path]) => target.pathname === '/api/partner/v1' + path);
        if (detail) {
            assert.equal(options.headers['X-Kash-Mcp-Token-Ref'], shopReference);
            assert.equal(options.redirect, 'error');
            assert.equal(options.method, 'GET');
            reportReads.push([detail[2], Object.fromEntries(target.searchParams)]);
            return detail[0] === 'order_document_download'
                ? Response.json(openDocument) : Response.json(detail[4]);
        }
        if (target.pathname === '/api/partner/v1/inventory/balances'
            || (target.pathname === '/api/partner/v1/products' && target.searchParams.has('fields'))) {
            assert.equal(options.headers['X-Kash-Mcp-Token-Ref'], shopReference);
            assert.equal(options.redirect, 'error');
            assert.equal(options.method, 'GET');
            inventoryReads.push([target.pathname, Object.fromEntries(target.searchParams)]);
            return Response.json({ data: [], pagination: { next_cursor: null } });
        }
        if (target.pathname === '/api/partner/v1/payments' || target.pathname === '/api/partner/v1/orders') {
            assert.equal(options.headers['X-Kash-Mcp-Token-Ref'], shopReference);
            assert.equal(options.redirect, 'error');
            assert.equal(options.method, 'GET');
            merchantReads.push([target.pathname, Object.fromEntries(target.searchParams)]);
            return Response.json({ data: [], pagination: { next_cursor: null } });
        }
        if (target.pathname === '/api/partner/v1/agenda/availability') {
            assert.equal(options.headers['X-Kash-Mcp-Token-Ref'], shopReference);
            assert.equal(options.redirect, 'error');
            agendaCalls.push([options.method, Object.fromEntries(target.searchParams), JSON.parse(options.body)]);
            return Response.json({ data: {
                slots: [], duration_minutes: 45, timezone: 'Europe/Paris', truncated: false, reserved: false,
            } });
        }
        if (target.pathname.startsWith('/api/partner/v1/timeline/')) {
            assert.equal(options.headers['X-Kash-Mcp-Token-Ref'], shopReference);
            assert.equal(options.redirect, 'error');
            timelineCalls.push({
                path: target.pathname, method: options.method, query: Object.fromEntries(target.searchParams),
                body: options.body ? JSON.parse(options.body) : undefined, key: options.headers['Idempotency-Key'],
                version: options.headers['If-Match'],
            });
            switch (target.pathname) {
            case '/api/partner/v1/timeline/groups':
                return Response.json({ data: [{ id: 3, name: 'Trade fair', archived_at: null }] });
            case '/api/partner/v1/timeline/range':
                return Response.json({ history_from: '2025-01-01', history_to: '2027-01-01', today: '2026-12-01', cashbox_id: null });
            case '/api/partner/v1/timeline/events':
                return Response.json({ id: 8, replayed: false, internal: serviceToken }, { status: 201 });
            case '/api/partner/v1/timeline/events/8':
                return Response.json({ id: 8 }, { headers: { 'Idempotency-Replayed': 'true' } });
            default:
                throw new Error('Unexpected timeline path');
            }
        }
        if (target.pathname === '/api/partner/v1/purchase-orders/13/receipts') {
            assert.equal(options.redirect, 'error');
            assert.equal(options.headers.Authorization, 'Bearer ' + serviceToken);
            assert.equal(options.headers['X-Kash-Mcp-Token-Ref'], shopReference);
            assert.equal(options.headers['X-Kash-Mcp-Confirmed'], 'purchase_order_receive');
            purchaseCalls.push({
                method: options.method, query: Object.fromEntries(target.searchParams),
                body: JSON.parse(options.body), key: options.headers['Idempotency-Key'],
            });
            return Response.json({ data: { ...linkedDelivery, internal: serviceToken } },
                { headers: { 'Idempotency-Replayed': String(purchaseCalls.length > 1) } });
        }
        if (target.pathname === '/api/partner/v1/stock-receipts/11') {
            return Response.json({ data: {
                ...directReceipt, lines: [pricedLine], closure: null,
                revisions: [{ id: '1', action: 'correct', recorded_at: '2026-03-20', reason: '', order_reopened: false,
                    changes: [{ before: pricedLine, after: pricedLine }] }],
            } });
        }
        if (['/api/partner/v1/product-lookup', '/api/partner/v1/stock-receipts'].includes(target.pathname)) {
            assert.equal(options.redirect, 'error');
            assert.equal(options.headers['X-Kash-Mcp-Token-Ref'], shopReference);
            assert.equal(options.headers['X-Kash-Mcp-Confirmed'], options.body === undefined ? undefined
                : JSON.parse(options.body).lines ? 'purchase_direct_receive' : 'stock_receive');
            stockCalls.push({
                path: target.pathname, method: options.method, query: Object.fromEntries(target.searchParams),
                body: options.body === undefined ? undefined : JSON.parse(options.body), key: options.headers['Idempotency-Key'],
            });
            if (workerStatus === 409) {
                return Response.json({ error: { code: 'ambiguous_barcode', message: serviceToken } }, { status: 409 });
            }
            if (stockCalls.at(-1).body?.lines) return Response.json({ data: directReceipt });
            return Response.json(options.method === 'POST' ? receipt : productDetails);
        }
        if (target.pathname.startsWith('/api/partner/v1/')) {
            assert.equal(options.method, 'GET');
            assert.equal(options.redirect, 'error');
            const { searchParams } = target;
            assert.equal(searchParams.has('key'), false);
            const ref = options.headers['X-Kash-Mcp-Token-Ref'];
            assert.equal(searchParams.get('shop_id'), ref === shopReference ? '31' : '32');
            workerCalls.push({ path: target.pathname, method: 'GET', ref, idempotencyKey: undefined,
                values: Object.fromEntries(searchParams) });
            if (target.pathname === '/api/partner/v1/shop-settings') return Response.json({ shopName: 'Demo' });
            if (target.pathname === '/api/partner/v1/payment-methods' || target.pathname === '/api/partner/v1/vat-rates') {
                return Response.json({ data: [{ id: 12 }], pagination: { next_cursor: null } });
            }
            if (target.pathname === '/api/partner/v1/customers') {
                return Response.json({ data: [{ id: Number(searchParams.get('shop_id')) }], pagination: { next_cursor: null } }, { status: workerStatus });
            }
            if (target.pathname === '/api/partner/v1/products') {
                const after = searchParams.get('after_id');
                return Response.json({ data: [{ id: after === null ? 2 : 4, name: '', short_name: 'Coffee', price: '2.00',
                    privateField: serviceToken,
                    ...(after === null ? { barcode: coffee.barcode, stock_quantity: coffee.stock, buying_price: coffee.buyingPrice,
                        department_id: 7, department_name: 'Drinks', stock_threshold_override: '5.50',
                        stock_threshold: '5.50', stock_threshold_source: 'product' }
                        : { barcode: '', stock_quantity: null, department_id: 0, department_name: null,
                            stock_threshold_override: null, stock_threshold: null, stock_threshold_source: null }) }],
                    pagination: { next_cursor: after === null ? 'opaque-sample' : null } }, { status: workerStatus });
            }
            const worker = Object.keys(v1MailboxPaths).find(key => '/api/partner/v1' + v1MailboxPaths[key] === target.pathname);
            assert.ok(worker, 'registered V1 read');
            if (worker === 'getMailboxMessages') assert.equal(options.headers['X-Kash-Mailbox-Search'], 'Example');
            return Response.json(mailboxResponses.get(worker), { status: workerStatus });
        }
        if (target.pathname.startsWith('/workers/')) {
            const parameters = options.body || target.searchParams;
            assert.equal(options.redirect, 'error');
            assert.equal(parameters.has('key'), false);
            assert.equal(parameters.has('token'), false);
            assert.equal(parameters.has('token_ref'), false);
            assert.equal(parameters.has('idUser'), false);
            workerCalls.push({
                path: target.pathname, method: options.method, ref: options.headers['X-Kash-Mcp-Token-Ref'],
                idempotencyKey: options.headers['Idempotency-Key'],
                values: Object.fromEntries(parameters),
            });
            if (target.pathname === '/workers/getLivreurs.php') {
                assert.equal(parameters.get('format'), 'csv');
                return new Response('id,nom,prenom,statut\n7,Martin,Alex,1', { headers: { 'Content-Type': 'text/csv' } });
            }
            if (target.pathname === '/workers/getOrders.php') {
                const orders = parameters.get('validatedOrders') === 'true' ? [{ id: 7 }] : null;
                return Response.json(orders, { status: workerStatus });
            }
            if (target.pathname === '/workers/webapp.php' || target.pathname === '/workers/editOrder.php') {
                return saleReply ? saleReply() : Response.json({ result: 'ok', orderID: 456 }, { status: workerStatus });
            }
            const mailboxReply = mailboxResponses.get(target.pathname.slice('/workers/'.length, -'.php'.length));
            if (mailboxReply) return Response.json({ success: true, ...mailboxReply }, {
                status: workerStatus, headers: target.pathname.endsWith('/editMailboxFolder.php') ? { 'Idempotency-Replayed': 'true' } : {},
            });
            return Response.json({ shop: parameters.get('shopID') }, { status: workerStatus });
        }
        products++;
        assert.equal(target.pathname, '/oauth/catalog');
        assert.equal(options.body.has('token'), false);
        assert.equal(options.body.has('shop'), false);
        const tokenRef = options.body.get('token_ref');
        if (tokenRef === shopReference) {
            assert.deepEqual(Object.fromEntries(options.body), { token_ref: shopReference, after: '2', limit: '1' });
            return Response.json({ items: [{ ...coffee, id: '4', ...defaultThreshold, privateField: serviceToken }], nextCursor: null });
        }
        assert.equal(tokenRef, reference);
        if (authMode === 'mid-call') return Response.json({}, { status: 401 });
        return Response.json({ items: [{ id: '2', title: 'Coffee', price: '2.00' }], nextCursor: null });
    };

    const app = express();
    mountKashOAuthMcp(app);
    const http = app.listen(0, '127.0.0.1');
    await once(http, 'listening');
    const base = 'http://127.0.0.1:' + http.address().port;
    const clientInfo = { name: 'kash-test', version: '1' };
    const request = (method, params, headers = {}) => originalFetch(base + '/mcp', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
            'MCP-Protocol-Version': protocolVersion,
            ...(modern ? {
                'Mcp-Method': method,
                ...(method === 'tools/call' ? { 'Mcp-Name': params.name } : {}),
                ...(method === 'resources/read' ? { 'Mcp-Name': params.uri } : {}),
            } : {}),
            ...headers,
        },
        body: JSON.stringify({
            jsonrpc: '2.0', id: 1, method,
            params: modern ? { ...params, _meta: {
                'io.modelcontextprotocol/protocolVersion': protocolVersion,
                'io.modelcontextprotocol/clientInfo': clientInfo,
                'io.modelcontextprotocol/clientCapabilities': {},
            } } : params,
        }),
    });
    const call = (headers) => request('tools/call', { name: 'data_list_products', arguments: { limit: 1 } }, headers);
    const bearer = { Authorization: 'Bearer ' + token };
    const toolsCall = (name, args, id = shopToken) => request('tools/call', {
        name, arguments: args,
    }, { Authorization: 'Bearer ' + id, 'X-Shop-Id': '99', 'X-Api-Key': 'legacy' });
    try {
        const metadata = await originalFetch(base + '/.well-known/oauth-protected-resource/mcp');
        assert.deepEqual(await metadata.json(), {
            resource, authorization_servers: [issuer],
            scopes_supported: [
                'catalog.read', 'catalog.write', 'customers.read', 'customers.write',
                'sales.read', 'sales.write', 'reports.read', 'settings.read', 'settings.write',
                'invoices.read', 'invoices.send', 'accounting_transmissions.read', 'payments.read',
                'mailbox.read', 'mailbox.write', 'mailbox.send',
                'purchase_orders.read', 'purchase_orders.write', 'receipts.read', 'receipts.write', 'receipts.correct',
                'suppliers.read', 'suppliers.write', 'purchase_costs.read',
                'purchase_costs.write', 'materials.read', 'materials.write', 'expenses.read', 'expenses.write',
                'expenses.settle', 'expense_files.read', 'expense_files.write',
                'production.read', 'production.write', 'purchase_orders.send',
                'timeline.read', 'timeline.write',
                'agenda.read', 'agenda.write',
            ],
            bearer_methods_supported: ['header'],
        });
        const initialized = modern ? await request('server/discover', {}) :
            await request('initialize', { protocolVersion, capabilities: {}, clientInfo });
        assert.equal(initialized.status, 200, await initialized.clone().text());
        const discovery = (await initialized.json()).result;
        assert.match(JSON.stringify(discovery), /kash-catalog/);
        assert.ok(discovery.instructions.includes('kash://guide/start'));
        assert.ok(discovery.capabilities.resources);
        assert.ok(JSON.stringify(discovery).includes(protocolVersion));
        assert.equal(initialized.headers.has('mcp-session-id'), false);
        if (!modern) {
            const unsupportedDiscovery = await request('server/discover', {});
            assert.equal(unsupportedDiscovery.status, 401);
        }
        const list = await request('tools/list', {});
        assert.equal(list.status, 200, await list.clone().text());
        const tools = (await list.json()).result.tools;
        const materialAndExpenseTools = [
            'purchase_material_list', 'purchase_material_get', 'purchase_material_create',
            'purchase_material_update', 'purchase_material_initialize', 'purchase_material_value',
            'material_reorder_suggest', 'purchase_direct_receive', 'purchase_expense_list',
            'purchase_expense_get', 'purchase_expense_create', 'purchase_expense_mark_paid',
            'purchase_expense_attachment_get', 'purchase_expense_attachment_add',
        ];
        for (const name of materialAndExpenseTools) assert.ok(tools.some(tool => tool.name === name),name);
        const productionAndDispatchScopes = {
            production_recipe_list: ['production.read'],
            production_recipe_get: ['production.read'],
            production_recipe_create: ['production.write'],
            production_recipe_replace: ['production.write'],
            production_batch_list: ['production.read'],
            production_batch_get: ['production.read'],
            production_batch_preview: ['production.read', 'materials.read', 'catalog.read'],
            production_batch_create: ['production.write', 'materials.write', 'catalog.write'],
            production_batch_correct: ['production.write', 'materials.write', 'catalog.write'],
            production_batch_cancel: ['production.write', 'materials.write', 'catalog.write'],
            purchase_order_dispatch_preview: ['purchase_orders.read', 'suppliers.read', 'purchase_costs.read'],
            purchase_order_dispatch: ['purchase_orders.send', 'purchase_orders.write', 'purchase_costs.read'],
            purchase_order_reminder_list: ['purchase_orders.read'],
            purchase_reminder_preview: ['purchase_orders.read', 'suppliers.read'],
            purchase_reminder_send: ['purchase_orders.read', 'purchase_orders.send'],
            purchase_dispatch_get: ['purchase_orders.read'],
            supplier_import_preview: ['suppliers.read', 'suppliers.write'],
        };
        for (const name of Object.keys(productionAndDispatchScopes)) assert.ok(tools.some(tool => tool.name === name), name);
        assert.ok(!tools.some(tool => ['supplier_import', 'supplier_export'].includes(tool.name)));
        const catalogWrite = ['catalog.write', 'catalog.read'];
        const docs = ['sales.read', 'invoices.read', 'customers.read'];
        const extensions = {
            product_unit_list: ['catalog.read'], product_options: ['catalog.read'], product_dependencies: ['catalog.read'],
            product_create: catalogWrite, product_update: catalogWrite, product_archive: catalogWrite,
            order_dispatch_preview: docs, order_dispatch: [...docs, 'invoices.send'], document_dispatch_get: docs,
            prepare_customer_import: ['customers.read'], confirm_customer_import: ['customers.read', 'customers.write'],
        };
        for (const [name, scopes] of Object.entries(extensions)) {
            assert.deepEqual(tools.find(tool => tool.name === name)?.securitySchemes, [{ type: 'oauth2', scopes }], name);
        }
        assert.ok(tools.some(tool => tool.name === 'export_data_async'));
        const expectedToolCount = 87 + Object.keys(extensions).length + 1 + merchantCases.length + Object.keys(timelineScopes).length + materialAndExpenseTools.length
            + Object.keys(productionAndDispatchScopes).length + Object.keys(readScopes).length + Object.keys(agendaScopes).length;
        assert.equal(tools.length, expectedToolCount);
        const attached = tools.filter(tool => tool._meta?.ui?.resourceUri);
        assert.deepEqual(attached.map(tool => tool.name).sort(), [
            'business_overview', 'product_performance', 'report_sales_breakdown', 'report_vat',
            'sales_compare', 'sales_patterns', 'sales_summary', 'stock_recommendations', 'timeline_sales',
        ]);
        for (const tool of attached) {
            assert.equal(tool.annotations.readOnlyHint, true, tool.name);
            assert.deepEqual(tool._meta.ui.visibility, ['model'], tool.name);
            assert.equal(tool._meta.ui.resourceUri, 'ui://kash-click/merchant-dashboard-v1.html', tool.name);
            assert.equal(tool._meta['openai/outputTemplate'], tool._meta.ui.resourceUri, tool.name);
        }
        for (const { name, scopes, key } of merchantCases) {
            const tool = tools.find(t => t.name === name);
            assert.deepEqual(tool?.securitySchemes, [{ type: 'oauth2', scopes }], name);
            assert.equal(tool.annotations.readOnlyHint, !key, name);
            assert.equal(tool.annotations.idempotentHint, true, name);
            assert.equal(tool.inputSchema.additionalProperties, false, name);
        }
        for (const tool of tools) {
            assert.ok(tool.securitySchemes?.length, tool.name);
            assert.deepEqual(tool.securitySchemes, tool._meta.securitySchemes, tool.name);
            assertPortablePatterns(tool.inputSchema, tool.name + '.inputSchema');
            assertPortablePatterns(tool.outputSchema, tool.name + '.outputSchema');
        }
        if (modern) {
            for (const [index, tool] of tools.entries()) {
                const { execution, ...legacyTool } = legacyTools[index];
                assert.deepEqual(execution, { taskSupport: 'forbidden' });
                assert.deepEqual(tool, legacyTool, tool.name);
            }
        } else legacyTools = tools;
        const toolByName = Object.fromEntries(tools.map(tool => [tool.name, tool]));
        for (const [name, scopes] of Object.entries(readScopes)) {
            assert.deepEqual(toolByName[name].securitySchemes, [{ type: 'oauth2', scopes }], name);
            assert.equal(toolByName[name].annotations.readOnlyHint, true);
            assert.equal(toolByName[name].annotations.destructiveHint, false);
        }
        for (const [name, scope] of Object.entries(timelineScopes)) {
            const schemes = [{ type: 'oauth2', scopes: [scope] }];
            if (scope.startsWith('timeline.')) schemes.push({ type: 'oauth2', scopes: [scope.replace('timeline.', 'settings.')] });
            assert.deepEqual(toolByName[name].securitySchemes, schemes, name);
        }
        for (const [name, scopes] of Object.entries(agendaScopes)) {
            const tool = toolByName[name];
            assert.deepEqual(tool.securitySchemes, [{ type: 'oauth2', scopes }], name);
            assert.equal(tool.annotations.readOnlyHint, !scopes.includes('agenda.write'), name);
            assert.equal(tool.annotations.idempotentHint, true, name);
            assert.equal(tool.inputSchema.additionalProperties, false, name);
        }
        assert.equal(new Set(tools.map(tool => tool.name)).size, tools.length);
        for (const [name, scope] of Object.entries({
            data_list_products: 'catalog.read', plu_get: 'catalog.read', data_list_departments: 'catalog.read', data_list_variations: 'catalog.read',
            product_list: 'catalog.read', inventory_balances: 'catalog.read',
            data_list_clients: 'customers.read', client_add: 'customers.write', order_detail: 'sales.read',
            order_create: 'sales.write', report_get: 'reports.read', account_show_infos: 'settings.read',
            data_list_vats: 'catalog.read', data_list_payments_modes: 'settings.read',
            data_list_delivery_men: 'settings.read', data_list_delivery_methods: 'settings.read',
        })) {
            assert.deepEqual(toolByName[name]._meta.securitySchemes, [{ type: 'oauth2', scopes: [scope] }]);
            assert.equal(toolByName[name].annotations.readOnlyHint, scope.endsWith('.read'));
        }
        assert.notEqual(toolByName.data_list_delivery_men.title, toolByName.data_list_delivery_methods.title);
        for (const name of ['account_list', 'account_create', 'auth_logout']) {
            assert.equal(toolByName[name], undefined);
        }
        assert.equal(tools.some(tool => /otp|\blogin\b/i.test(tool.name)), false);
        assert.equal(toolByName.order_create.inputSchema.properties.idUser, undefined);
        for (const name of ['order_create', 'order_edit']) {
            assert.equal(toolByName[name].inputSchema.properties.paymentAmount, undefined);
            assert.match(toolByName[name].description, /unpaid|non payé/i);
            const fields = toolByName[name].outputSchema.properties;
            assert.ok(fields.document_url && !fields.quote && !fields.invoice && !fields.receiptLink);
            assert.equal(fields.paymentLink, undefined);
            assert.equal(fields.stripePaymentLink, undefined);
        }
        assert.deepEqual(toolByName.stock_receive.securitySchemes, [{ type: 'oauth2', scopes: ['catalog.read', 'catalog.write'] }]);
        assert.equal(toolByName.stock_receive.annotations.readOnlyHint, false);
        assert.equal(toolByName.stock_receive.annotations.destructiveHint, true);
        assert.equal(toolByName.purchase_order_receive.annotations.destructiveHint, true);
        assert.deepEqual(toolByName.purchase_capabilities.securitySchemes, [{ type: 'oauth2', scopes: [] }]);
        for (const [name, scopes] of Object.entries(productionAndDispatchScopes)) {
            assert.deepEqual(toolByName[name].securitySchemes, [{ type: 'oauth2', scopes }], name);
            assert.equal(toolByName[name].annotations.openWorldHint, ['purchase_order_dispatch', 'purchase_reminder_send'].includes(name));
        }
        for (const [name, scopes] of Object.entries({
            purchase_material_value: ['materials.write', 'purchase_costs.write'],
            material_reorder_suggest: ['materials.read', 'purchase_orders.read'],
            purchase_direct_receive: ['receipts.write'],
            purchase_expense_mark_paid: ['expenses.read', 'expenses.settle'],
            purchase_expense_attachment_get: ['expenses.read', 'expense_files.read'],
            purchase_expense_attachment_add: ['expenses.write', 'expense_files.write'],
        })) assert.deepEqual(toolByName[name].securitySchemes, [{ type: 'oauth2', scopes }], name);
        assert.deepEqual(toolByName.purchase_order_receive.securitySchemes, [
            { type: 'oauth2', scopes: ['purchase_orders.read', 'receipts.write'] },
        ]);
        assert.deepEqual(toolByName.stock_receipt_correct.securitySchemes, [
            { type: 'oauth2', scopes: ['receipts.read', 'receipts.correct'] },
        ]);
        assert.deepEqual(toolByName.purchase_stock_valuation.securitySchemes, [
            { type: 'oauth2', scopes: ['purchase_orders.read', 'purchase_costs.read'] },
        ]);
        for (const name of ['order_create', 'order_edit', 'stock_receive']) {
            assert.ok(toolByName[name].inputSchema.required.includes('idempotencyKey'));
            assert.equal(toolByName[name].annotations.idempotentHint, true);
        }
        for (const name of ['stock_receive', 'purchase_order_receive', 'purchase_direct_receive', 'stock_receipt_correct', 'stock_receipt_cancel']) {
            assert.ok(toolByName[name].inputSchema.required.includes('confirmed'), name);
            assert.ok(toolByName[name].inputSchema.required.includes('idempotencyKey'), name);
            assert.equal(toolByName[name].annotations.destructiveHint, true, name);
        }
        for (const name of ['order_create', 'order_edit', 'client_delete', 'product_archive']) {
            assert.equal(toolByName[name].annotations.destructiveHint, true);
        }
        const missing = await call();
        assert.equal(missing.status, 401);
        assert.match(missing.headers.get('www-authenticate'), /resource_metadata="https:\/\/mcp\.example\/\.well-known\/oauth-protected-resource\/mcp"/);
        const oversized = await request('tools/call', {
            name: 'data_list_products', arguments: { padding: 'x'.repeat(1536 * 1024) },
        }, bearer);
        assert.equal(oversized.status, 413);
        assert.deepEqual(await oversized.json(), { error: 'request_too_large' });
        assert.equal((await call({ ...bearer, Origin: 'https://unregistered.example' })).status, 403);
        assert.equal(calls, 0);
        assert.equal((await call({ 'x-shop-id': '2', 'x-api-key': 'legacy' })).status, 401);
        const result = await call(bearer);
        assert.equal(result.status, 200);
        assert.deepEqual((await result.json()).result.structuredContent.items, [{ id: '2', title: 'Coffee', price: '2.00' }]);
        for (const [mode, status] of [['revoked', 401], ['issuer', 401], ['audience', 401], ['expired', 401], ['scope', 403], ['down', 503]]) {
            authMode = mode;
            assert.equal((await call(bearer)).status, status);
        }
        assert.equal(products, 1);
        authMode = 'mid-call';
        const expired = (await (await call(bearer)).json()).result;
        assert.equal(expired.isError, true);
        assert.match(expired._meta['mcp/www_authenticate'][0], /error="invalid_token"/);

        authMode = 'allowed';
        const legacyGrant = await toolsCall('data_list_departments', {}, token);
        assert.match((await legacyGrant.json()).result._meta['mcp/www_authenticate'][0], /error="invalid_token"/);
        assert.equal(workerCalls.length, 0);
        const rejected = await toolsCall('stock_receive', { confirmed: true, items: [{ productID: 2, quantity: 1 }], idempotencyKey: 'test-create-key-189' }, otherToken);
        assert.equal(rejected.status, 200);
        assert.match((await rejected.json()).result._meta['mcp/www_authenticate'][0], /scope="catalog.read catalog.write".*error="insufficient_scope"/);
        const wrongPrefix = await toolsCall('data_list_clients', {}, shopToken.toUpperCase());
        assert.equal(wrongPrefix.status, 401);
        const missingSalesRead = await toolsCall('order_detail', { order_id: 7 });
        assert.equal(missingSalesRead.status, 200);
        assert.equal(missingSalesRead.headers.has('www-authenticate'), false);
        assert.match((await missingSalesRead.json()).result._meta['mcp/www_authenticate'][0], /scope="sales.read".*error="insufficient_scope"/);
        const missingCatalog = await toolsCall('data_list_products', {}, otherToken);
        assert.match((await missingCatalog.json()).result._meta['mcp/www_authenticate'][0], /scope="catalog.read".*error="insufficient_scope"/);
        assert.equal(workerCalls.length, 0);

        shopClient = claudeClient;
        const claudeChallenge = async (name, args, scopes) => {
            const response = await toolsCall(name, args);
            assert.equal(response.status, 403, name);
            assert.deepEqual(await response.json(), { error: 'insufficient_scope' });
            const challenge = response.headers.get('www-authenticate');
            assert.ok(challenge.startsWith('Bearer resource_metadata="https://mcp.example/.well-known/oauth-protected-resource/mcp"'));
            assert.ok(challenge.includes('scope="' + scopes + '"'), challenge);
            assert.match(challenge, /error="insufficient_scope"/);
            assert.equal(workerCalls.length, 0);
        };
        await claudeChallenge('order_detail', { order_id: 7 }, 'sales.read');
        await claudeChallenge('customer_statement', { customerID: 8, from: '2026-03-01', to: '2026-04-01' },
            'sales.read payments.read customers.read');
        await claudeChallenge('order_list', { customerID: 8, paymentMethodID: 2 }, 'sales.read customers.read payments.read');
        await claudeChallenge('order_get', { orderID: 12, include: ['customer', 'documents'] }, 'sales.read customers.read invoices.read');
        for (const { name, args, scopes } of merchantCases) {
            const requiresSettings = scopes.includes('settings.read');
            if (requiresSettings) timelineAccess = 'settings.write';
            const required = args.customer_id ? [...new Set([...scopes, 'customers.read'])] : scopes;
            await claudeChallenge(name, args, required.join(' '));
            if (requiresSettings) timelineAccess = 'settings.read settings.write';
        }
        assert.deepEqual(merchantWrites, []);
        shopCanReadSales = true;
        shopCanReadCustomers = false;
        await claudeChallenge('order_fulfillment_get', { order_id: 12, include_address: true }, 'sales.read customers.read');
        await claudeChallenge('order_shipment_get', { order_id: 12, include_address: true }, 'sales.read customers.read');
        shopCanReadCustomers = true;
        await claudeChallenge('order_get', { orderID: 12, include: ['documents'] }, 'sales.read invoices.read');
        await claudeChallenge('payment_list', {}, 'sales.read payments.read');
        await claudeChallenge('report_vat', reportDates, 'reports.read');
        await claudeChallenge('report_sales_breakdown', { ...reportDates, axis: 'product' }, 'reports.read');
        await claudeChallenge('order_document_list', { orderID: 100 }, 'sales.read invoices.read');
        await claudeChallenge('order_dispatch', {}, 'sales.read invoices.read customers.read invoices.send');
        await claudeChallenge('product_create', { fields: { buying_price: '1.00' } }, 'catalog.write catalog.read purchase_costs.read purchase_costs.write');
        catalogAccess = 'catalog.read';
        catalogAccess = 'catalog.read catalog.write';
        assert.equal(toolByName.order_dispatch.annotations.openWorldHint, true);
        await claudeChallenge('order_document_download', { orderID: 100, documentID: 'quote' }, 'sales.read invoices.read');
        timelineAccess = 'reports.read';
        await claudeChallenge('report_sales_breakdown', { ...reportDates, axis: 'seller' }, 'reports.read settings.read');
        assert.deepEqual(reportReads, []);
        timelineAccess = 'settings.read settings.write';
        const conditional = [
            ['product_list', { departmentID: 7, atOrBelowThreshold: true, fields: ['name', 'department_name', 'buying_price'] }, 'catalog.read purchase_costs.read'],
            ['inventory_balances', { includeExpected: true, atOrBelowThreshold: false }, 'catalog.read purchase_orders.read'],
        ];
        for (const [name, args, scopes] of conditional) await claudeChallenge(name, args, scopes);
        shopClient = chatGptClient;
        for (const [name, args, scopes] of conditional) {
            const denied = (await (await toolsCall(name, args)).json()).result;
            assert.ok(denied._meta['mcp/www_authenticate'][0].includes('scope="' + scopes + '"'), name);
        }
        assert.deepEqual(inventoryReads, []);
        const denied = (await (await toolsCall('order_list', { paymentMethodID: 2 })).json()).result;
        assert.match(denied._meta['mcp/www_authenticate'][0], /scope="sales.read payments.read".*error="insufficient_scope"/);
        assert.deepEqual(merchantReads, []);
        catalogAccess = 'invoices.read invoices.send purchase_orders.read purchase_orders.send purchase_orders.write purchase_costs.read suppliers.read';
        const dispatchToken = 'a'.repeat(64);
        const privatePreview = { recipient: 'hidden@example.invalid', message: 'Hidden body', subject: 'Hidden subject' };
        const previewBase = { channel: 'email', cost_credits: 0, version: dispatchToken, test_mode: true, ...privatePreview };
        const supplierPreview = { ...previewBase, supplier_id: '9', supplier_name: 'Supplier', order_ids: ['12'],
            fingerprint: dispatchToken, confirmation: dispatchToken, expires_at: Math.floor(Date.now()/1000) + 540 };
        const reviews = [
            ['order_dispatch_preview', { order_id: 12, document_id: 'quote', channel: 'email' }, 'd-',
                { ...previewBase, order_id: 12, document_id: 'quote', document_type: 'quote', customer_id: 5, quota: 'exempt',
                    preview_token: dispatchToken, expires_at: new Date(Date.now()+540000).toISOString() }],
            ['purchase_order_dispatch_preview', { orderID: 12, channel: 'postal' }, 'p-',
                { ...supplierPreview, order_id: '12', channel: 'postal', cost_credits: 5,
                    document: { type: 'order', filename: 'order.pdf', total: '12.00', currency: 'EUR', version: dispatchToken } }],
            ['purchase_reminder_preview', { orderIDs: [12] }, 'r-', { ...supplierPreview, orders: [] }],
        ];
        for (const [name, args, prefix, preview] of reviews) {
            for (const origin of [issuer, 'https://other.example', null]) {
                const approval_url = origin && origin + '/oauth/mailbox/approve?request=' + prefix + 'b'.repeat(62);
                const row = { ...preview, approval_url };
                dispatchReply = { data: prefix === 'r-' ? { groups: [row], excluded: [] } : row };
                const result = (await (await toolsCall(name, args)).json()).result;
                assert.doesNotMatch(JSON.stringify(result), /hidden@example|Hidden body|Hidden subject|other\.example/);
                if (origin && origin !== issuer) assert.equal(result.isError, true);
                else {
                    const data = result.structuredContent?.data;
                    assert.equal((prefix === 'r-' ? data?.groups[0] : data)?.approval_url, approval_url, name);
                }
            }
        }
        assert.equal(dispatchCalls.splice(0).length, 9);
        dispatchReply = { error: { code: 'merchant_approval_required' } };
        for (const [name, args, flag] of [
            ['order_dispatch', { order_id: 12, preview_token: dispatchToken, expected_version: dispatchToken, idempotency_key: 'email-001' }, 'confirm'],
            ['purchase_order_dispatch', { orderID: 12, channel: 'postal', expectedVersion: dispatchToken, confirmation: dispatchToken, idempotencyKey: 'post-001' }, 'confirmed'],
            ['purchase_reminder_send', { confirmations: [dispatchToken], idempotencyKey: 'remind-001' }, 'confirmed'],
        ]) {
            for (const change of [{}, { [flag]: false }, { [flag]: true, merchant_review: true }]) {
                const invalid = await (await toolsCall(name, { ...args, ...change })).json();
                assert.ok(invalid.error || invalid.result?.isError);
            }
            assert.equal(dispatchCalls.length, 0);
            const blocked = (await (await toolsCall(name, { ...args, [flag]: true })).json()).result;
            assert.equal(blocked.isError, true);
            assert.match(blocked.content[0].text, /merchant_approval_required/);
            const sent = dispatchCalls.shift();
            assert.equal(sent.body.merchant_review, true);
            assert.equal(sent.key, args.idempotency_key ?? args.idempotencyKey);
        }
        dispatchReply = undefined;
        shopCanWriteCustomers = true;
        catalogAccess = 'payments.read catalog.read catalog.write';
        const mixed = sharedCases.find(row => row.name === 'order_update').args;
        for (const operations of [mixed.operations, [{ op: 'remove', line_id: 8 }], [{ op: 'set_quantity', line_id: 8, quantity: 0 }]]) {
            const response = await (await toolsCall('order_update', { ...mixed, operations })).json();
            assert.ok(response.error || response.result?.isError);
        }
        for (const { name, args } of merchantCases.filter(row =>
            ['order_draft_discard', 'order_line_remove', 'order_return_create'].includes(row.name))) {
            const tool = toolByName[name];
            assert.equal(tool.annotations.destructiveHint, true, name);
            const fields = ['confirm', 'expected_version', 'idempotency_key'];
            if (name !== 'order_return_create') fields.push('expected_total', 'confirm_stock');
            for (const field of fields) {
                assert.ok(tool.inputSchema.required.includes(field), name + ' ' + field);
                const response = await (await toolsCall(name, { ...args, [field]: undefined })).json();
                assert.ok(response.error || response.result?.isError, name + ' ' + field);
            }
        }
        assert.deepEqual(merchantWrites, []);
        for (const { name, args, payload, path, body, method, key, query } of merchantCases) {
            const result = (await (await toolsCall(name, args)).json()).result;
            assert.deepEqual(result.structuredContent, payload, name + ' ' + JSON.stringify(result.content));
            assert.deepEqual(merchantWrites.shift(), { path, method, query: { shop_id: '31', ...query }, body, key });
        }
        shopCanWriteCustomers = false;
        catalogAccess = 'catalog.read catalog.write';
        const page = { data: [], pagination: { next_cursor: null } };
        assert.deepEqual((await (await toolsCall('order_list', { customerID: 8 })).json()).result.structuredContent, page);
        catalogAccess = 'payments.read';
        assert.deepEqual((await (await toolsCall('payment_list', { orderID: 12 })).json()).result.structuredContent, page);
        assert.deepEqual(merchantReads, [
            ['/api/partner/v1/orders', { shop_id: '31', customer_id: '8' }],
            ['/api/partner/v1/payments', { shop_id: '31', order_id: '12' }],
        ]);
        for (const [name, args, scopes] of conditional) {
            catalogAccess = scopes;
            const response = (await (await toolsCall(name, args)).json()).result;
            assert.deepEqual(response.structuredContent, page, name);
        }
        assert.deepEqual(inventoryReads, [
            ['/api/partner/v1/products', { shop_id: '31', department_id: '7', at_or_below_threshold: 'true', fields: 'name,department_name,buying_price' }],
            ['/api/partner/v1/inventory/balances', { shop_id: '31', include_expected: 'true', at_or_below_threshold: 'false' }],
        ]);
        catalogAccess = 'reports.read invoices.read';
        for (const [name, args, path, query, expected] of detailed) {
            const result = (await (await toolsCall(name, args)).json()).result;
            const browser = name === 'order_document_download';
            assert.deepEqual(result.structuredContent, browser ? openDocument : expected, name);
            assert.deepEqual(reportReads.shift(), [path, { ...query, ...(browser ? { delivery: 'browser' } : {}), shop_id: '31' }]);
            if (browser) assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify(openDocument) }]);
        }
        catalogAccess = 'catalog.read catalog.write';
        shopCanReadSales = false;
        shopClient = claudeClient;
        await claudeChallenge('purchase_order_receive', {}, 'purchase_orders.read receipts.write');
        await claudeChallenge('purchase_order_dispatch', {}, 'purchase_orders.send purchase_orders.write purchase_costs.read');
        await claudeChallenge('production_batch_create', {}, 'production.write materials.write catalog.write');
        await claudeChallenge('purchase_expense_create', { payment: 'paid' }, 'expenses.write expenses.settle');
        await claudeChallenge('purchase_material_initialize', { stockValue: 0 }, 'materials.write purchase_costs.write');
        await claudeChallenge('purchase_direct_receive', { lines: [{ destination: 'material', purchaseCost: 9 }] },
            'receipts.write materials.write purchase_costs.write');
        const zeroPrice = { productID: 2, quantity: '1', unitBuyingPriceHT: '0' };
        const updatePrice = { ...zeroPrice, unitBuyingPriceHT: '1.2300', updateProductBuyingPrice: true };
        await claudeChallenge('stock_receive', { items: [zeroPrice] }, 'catalog.read catalog.write purchase_costs.write');
        await claudeChallenge('stock_receive', { items: [updatePrice] }, 'catalog.read catalog.write purchase_costs.write');
        await claudeChallenge('purchase_direct_receive', { lines: [{ destination: 'article', unitBuyingPriceHT: '0' }] },
            'receipts.write catalog.write purchase_costs.write');
        await claudeChallenge('purchase_direct_receive', { lines: [{ destination: 'article', unitBuyingPriceHT: '9', updateProductBuyingPrice: true }] },
            'receipts.write catalog.write purchase_costs.write');
        await claudeChallenge('purchase_order_create_draft', { lines: [{ materialID: 2, suggestionVersion: 'sample' }] },
            'purchase_orders.write materials.read purchase_orders.read');
        const availability = { staff_id: 7, duration_minutes: 45, from: '2026-12-20', to: '2026-12-21' };
        await claudeChallenge('agenda_availability', availability, 'agenda.read');
        await claudeChallenge('agenda_appointment_create', { customer_id: 5 },
            'agenda.write agenda.read sales.write sales.read catalog.read customers.read');
        agendaAccess = 'agenda.write';
        await claudeChallenge('agenda_appointment_update', {}, 'agenda.write agenda.read');
        agendaAccess = 'agenda.read';
        await claudeChallenge('agenda_appointment_transition', {}, 'agenda.write agenda.read');
        assert.deepEqual(agendaCalls, []);
        const slots = (await (await toolsCall('agenda_availability', availability)).json()).result;
        assert.equal(slots.structuredContent.data.reserved, false);
        assert.deepEqual(agendaCalls, [['POST', { shop_id: '31' }, availability]]);
        agendaAccess = '';
        const timelineEvent = { title: 'Market', business_date: '2026-12-01', idempotency_key: 'manual-8' };
        const missingTimeline = await request('tools/call', { name: 'timeline_create_event', arguments: timelineEvent });
        assert.equal(missingTimeline.status, 401);
        assert.match(missingTimeline.headers.get('www-authenticate'), /scope="timeline.write"/);
        timelineAccess = 'timeline.read';
        await claudeChallenge('timeline_create_event', timelineEvent, 'timeline.write');
        await claudeChallenge('timeline_get_range', {}, 'reports.read');
        await claudeChallenge('account_show_infos', {}, 'settings.read');
        timelineAccess = 'timeline.write';
        await claudeChallenge('timeline_list_events', {}, 'timeline.read');
        await claudeChallenge('data_list_payments_modes', {}, 'settings.read');
        assert.deepEqual(timelineCalls, []);
        for (const client of [claudeClient, chatGptClient]) {
            shopClient = client;
            for (const permission of ['timeline', 'settings']) {
                timelineAccess = permission + '.read';
                const groups = (await (await toolsCall('timeline_list_groups', {})).json()).result;
                assert.equal(groups.structuredContent.data[0].name, 'Trade fair');
                assert.deepEqual(timelineCalls.shift(), {
                    path: '/api/partner/v1/timeline/groups', method: 'GET', query: { shop_id: '31' },
                    body: undefined, key: undefined, version: undefined,
                });
                if (client === chatGptClient) {
                    const denied = (await (await toolsCall('timeline_create_event', timelineEvent)).json()).result;
                    assert.match(denied._meta['mcp/www_authenticate'][0], /scope="timeline.write".*insufficient_scope/);
                }
                timelineAccess = permission + '.write';
                const created = (await (await toolsCall('timeline_create_event', timelineEvent)).json()).result;
                assert.deepEqual(created.structuredContent, { id: 8, replayed: false });
                assert.deepEqual(timelineCalls.shift(), {
                    path: '/api/partner/v1/timeline/events', method: 'POST', query: { shop_id: '31' },
                    body: { title: 'Market', business_date: '2026-12-01' }, key: 'manual-8', version: undefined,
                });
            }
        }
        for (const [name, field] of [
            ...['client_delete', ...mailboxCases.filter(([, scope]) => scope === 'mailbox.write').map(([name]) => name)]
                .map(name => [name, 'idempotencyKey']),
            ...['create_group', 'update_group', 'archive_group', 'update_event', 'archive_event', 'restore_event']
                .map(action => ['timeline_' + action, 'idempotency_key']),
        ]) {
            assert.ok(toolByName[name].inputSchema.required.includes(field), name);
            assert.equal(toolByName[name].annotations.idempotentHint, true, name);
        }
        for (const key of [undefined, 'short', 'invalid key with spaces']) {
            const invalid = await toolsCall('timeline_create_group', { name: 'Market', idempotency_key: key });
            assert.equal((await invalid.json()).result.isError, true);
        }
        const patch = await toolsCall('timeline_update_event', {
            event_id: 8, expected_version: orderVersion, register_ids: [], confirmed: true, idempotency_key: 'timeline-update-01',
        });
        const patchReceipt = (await patch.json()).result;
        assert.equal(patchReceipt.structuredContent.id, 8);
        assert.match(patchReceipt.content[1].text, /Saved receipt/);
        assert.deepEqual(timelineCalls.shift(), {
            path: '/api/partner/v1/timeline/events/8', method: 'PATCH', query: { shop_id: '31' },
            body: { register_ids: [] }, key: 'timeline-update-01', version: '"' + orderVersion + '"',
        });
        timelineAccess = 'reports.read';
        const bounds = (await (await toolsCall('timeline_get_range', {})).json()).result;
        assert.equal(bounds.structuredContent.today, '2026-12-01');
        assert.equal(timelineCalls.shift().path, '/api/partner/v1/timeline/range');
        shopClient = claudeClient;
        timelineAccess = 'settings.read settings.write';
        await claudeChallenge('get_async_operation', { operationKind: 'export', operationId: 'd'.repeat(32) }, 'reports.read');
        assert.equal((await request('tools/list', {}, { Authorization: 'Bearer ' + shopToken })).status, 200);
        const shopHeaders = { Authorization: 'Bearer ' + shopToken };
        const resources = await request('resources/list', {}, shopHeaders);
        assert.equal(resources.status, 200, await resources.clone().text());
        const pages = (await resources.json()).result.resources;
        assert.ok(pages.some(page => page.uri === 'kash://guide/start'));
        assert.deepEqual(pages.filter(page => page.uri.startsWith('ui://')).map(page => page.uri),
            ['ui://kash-click/merchant-dashboard-v1.html']);
        assert.ok(!pages.some(page => page.uri === 'kash://guide/application'));
        const reading = await request('resources/read', { uri: 'kash://guide/receiving' }, shopHeaders);
        assert.equal(reading.status, 200, await reading.clone().text());
        assert.match((await reading.json()).result.contents[0].text, /purchase_capabilities/);
        shopClient = claudeClient + '/other';
        const otherClient = await toolsCall('order_detail', { order_id: 7 });
        assert.equal(otherClient.status, 200);
        assert.match((await otherClient.json()).result._meta['mcp/www_authenticate'][0], /error="insufficient_scope"/);
        shopCanReadSales = true;
        const offsetRange = {
            from_date_ISO8601: '2026-11-24T12:00:00+01:00',
            to_date_ISO8601: '2026-11-24T12:01:00+01:00',
        };
        const utcRange = {
            from_date_ISO8601: '2026-11-24T11:00:00Z',
            to_date_ISO8601: '2026-11-24T11:01:00Z',
        };
        for (const [clientId, range, validatedOrders, expected] of [
            [claudeClient, offsetRange, false, []],
            [chatGptClient, utcRange, true, [{ id: 7 }]],
        ]) {
            shopClient = clientId;
            const response = await toolsCall('data_list_orders', { ...range, validatedOrders });
            assert.equal(response.status, 200);
            assert.deepEqual((await response.json()).result.structuredContent, { data: expected });
            assert.deepEqual(workerCalls.splice(0), [{
                path: '/workers/getOrders.php', method: 'GET', ref: shopReference, idempotencyKey: undefined,
                values: { idboutique: '31', shopID: '31', ...range, cursor: '', validatedOrders: String(validatedOrders) },
            }]);
        }
        workerStatus = 503;
        const failedOrders = await toolsCall('data_list_orders', { ...offsetRange, validatedOrders: false });
        assert.equal((await failedOrders.json()).result.isError, true);
        assert.equal(workerCalls.splice(0).length, 1);
        workerStatus = 200;
        shopCanReadSales = false;

        const [client31, client32] = await Promise.all([
            toolsCall('data_list_clients', { shopID: 32, idboutique: 33, key: 'wrong' }),
            toolsCall('data_list_clients', { shopID: 31 }, otherToken),
        ]);
        assert.deepEqual((await client31.json()).result.structuredContent, { data: [{ id: '31' }] });
        assert.deepEqual((await client32.json()).result.structuredContent, { data: [{ id: '32' }] });
        assert.deepEqual(workerCalls.splice(0).sort((a, b) => a.ref.localeCompare(b.ref)), [
            { path: '/api/partner/v1/customers', method: 'GET', ref: shopReference,
                values: { shop_id: '31', limit: '200' }, idempotencyKey: undefined },
            { path: '/api/partner/v1/customers', method: 'GET', ref: otherReference,
                values: { shop_id: '32', limit: '200' }, idempotencyKey: undefined },
        ]);
        const catalog = await toolsCall('data_list_products', { limit: 1 });
        assert.deepEqual((await catalog.json()).result.structuredContent,
            { items: [coffeeListed], nextCursor: '2' });
        const nextCatalog = await toolsCall('data_list_products', { limit: 1, cursor: '2' });
        assert.deepEqual((await nextCatalog.json()).result.structuredContent,
            { items: [{ id: '4', title: 'Coffee', price: '2.00', barcode: '', stock: null,
                deptID: '0', deptName: null, stockAlert: null, stockThreshold: null, stockThresholdSource: null }], nextCursor: null });
        assert.deepEqual(workerCalls.splice(0).map(({ path, values }) => ({ path, values })), [
            { path: '/api/partner/v1/products', values: { limit: '1', shop_id: '31' } },
            { path: '/api/partner/v1/products', values: { limit: '1', after_id: '2', shop_id: '31' } },
        ]);

        const previousCatalogCalls = products;
        workerStatus = 503;
        const fallbackCatalog = await toolsCall('data_list_products', { limit: 1, cursor: '2' });
        assert.deepEqual((await fallbackCatalog.json()).result.structuredContent,
            { items: [{ ...coffee, id: '4', ...defaultThreshold }], nextCursor: null });
        workerStatus = 403;
        const deniedCatalog = await toolsCall('data_list_products', { limit: 1, cursor: '2' });
        assert.equal((await deniedCatalog.json()).result.isError, true);
        workerStatus = 200;
        assert.equal(products, previousCatalogCalls + 1, 'An access denial must not use the fallback');
        assert.deepEqual(workerCalls.splice(0).map(({ path, values }) => ({ path, values })), [
            { path: '/api/partner/v1/products', values: { limit: '1', after_id: '2', shop_id: '31' } },
            { path: '/api/partner/v1/products', values: { limit: '1', after_id: '2', shop_id: '31' } },
        ]);

        const delivery = { supplier: 'Café', items: [{ productID: '2', quantity: 3 }] };
        const deliveryArgs = {
            confirmed: true, orderID: '13', expectedVersion: orderVersion, idempotencyKey: 'bl-13',
            lines: [{ orderLineID: '71', packs: '2', packSize: '3' }],
        };
        shopClient = chatGptClient;
        const missingAccess = await request('tools/call', { name: 'purchase_order_receive', arguments: deliveryArgs });
        assert.equal(missingAccess.status, 401);
        assert.match(missingAccess.headers.get('www-authenticate'), /scope="purchase_orders.read receipts.write"/);
        for (const access of ['catalog.read catalog.write', 'purchase_orders.read', 'receipts.write']) {
            catalogAccess = access;
            const denied = (await (await toolsCall('purchase_order_receive', deliveryArgs)).json()).result;
            assert.match(denied._meta['mcp/www_authenticate'][0], /scope="purchase_orders.read receipts.write".*insufficient_scope/);
        }
        assert.deepEqual(purchaseCalls, []);
        catalogAccess = 'purchase_orders.read receipts.write';
        for (const confirmed of [undefined, false, 'true', 1]) {
            const invalid = await (await toolsCall('purchase_order_receive', { ...deliveryArgs, confirmed })).json();
            assert.ok(invalid.error || invalid.result?.isError);
        }
        assert.deepEqual(purchaseCalls, []);
        for (const replayed of [false, true]) {
            const result = (await (await toolsCall('purchase_order_receive', deliveryArgs)).json()).result;
            assert.deepEqual(result.structuredContent, { data: linkedDelivery, replayed });
            assert.ok(!JSON.stringify(result).includes(serviceToken));
            assert.deepEqual(purchaseCalls.at(-1), {
                method: 'POST', query: { shop_id: '31' }, key: 'bl-13',
                body: { expected_version: orderVersion, lines: [{ order_line_id: '71', packs: '2', pack_size: '3' }] },
            });
        }
        const receiveArgs = { ...delivery, confirmed: true, idempotencyKey: 'receipt-1' };
        for (const access of ['catalog.read', 'catalog.write']) {
            catalogAccess = access;
            const denied = (await (await toolsCall('stock_receive', receiveArgs)).json()).result;
            assert.match(denied._meta['mcp/www_authenticate'][0], /scope="catalog.read catalog.write".*insufficient_scope/);
        }
        const deniedLookup = (await (await toolsCall('plu_get', { id: '2' })).json()).result;
        assert.match(deniedLookup._meta['mcp/www_authenticate'][0], /scope="catalog.read".*insufficient_scope/);
        assert.deepEqual(stockCalls, []);
        catalogAccess = 'catalog.read catalog.write';
        for (const confirmed of [undefined, false, 'true', 1]) {
            const invalid = await (await toolsCall('stock_receive', { ...receiveArgs, confirmed })).json();
            assert.ok(invalid.error || invalid.result?.isError);
        }
        assert.deepEqual(stockCalls, []);
        const anonymous = await request('tools/call', { name: 'stock_receive', arguments: receiveArgs });
        assert.match(anonymous.headers.get('www-authenticate'), /scope="catalog.read catalog.write"/);
        const details = (await (await toolsCall('plu_get', { barcode: coffee.barcode })).json()).result;
        // The MCP adds a status while preserving the original quantity and every other lookup field.
        assert.deepEqual(details.structuredContent, {
            ...productDetails, data: { ...productDetails.data, stock_state: 'in_stock' },
        });
        const received = (await (await toolsCall('stock_receive', receiveArgs)).json()).result;
        assert.deepEqual(received.structuredContent, receipt);
        assert.deepEqual(stockCalls.splice(0), [
            { path: '/api/partner/v1/product-lookup', method: 'GET', query: { shop_id: '31', barcode: coffee.barcode }, body: undefined, key: undefined },
            { path: '/api/partner/v1/stock-receipts', method: 'POST', query: { shop_id: '31' }, body: delivery, key: 'receipt-1' },
        ]);
        catalogAccess = 'catalog.read catalog.write purchase_costs.write';
        catalogAccess += ' purchase_costs.read receipts.write';
        for (const [name, params] of [
            ['stock_receive', { items: [zeroPrice, { ...updatePrice, productID: 3 }] }],
            ['purchase_direct_receive', { lines: [{ destination: 'article', productID: 2, packs: 1,
                unitBuyingPriceHT: '1.23', updateProductBuyingPrice: true }] }],
        ]) {
            const invalid = await (await toolsCall(name, { ...params, confirmed: true, idempotencyKey: 'denied-update' })).json();
            assert.ok(invalid.error || invalid.result?.isError, name);
        }
        assert.deepEqual(stockCalls, []);
        const zeroResult = (await (await toolsCall('stock_receive', { confirmed: true, items: [zeroPrice], idempotencyKey: 'free' })).json()).result;
        assert.deepEqual(zeroResult.structuredContent, receipt);
        assert.deepEqual(stockCalls.shift().body.items, [zeroPrice]);
        const pricedItems = Array.from({ length: 500 }, (_, i) => ({ ...updatePrice, updateProductBuyingPrice: false, productID: i + 1 }));
        const fullReceipt = (await (await toolsCall('stock_receive', { confirmed: true, items: pricedItems, idempotencyKey: 'full' })).json()).result;
        assert.deepEqual(fullReceipt.structuredContent, receipt);
        assert.deepEqual(stockCalls.shift().body.items, pricedItems);
        const packed = pricedItems.map(({ productID }) => ({
            productID, destination: 'article', packs: '1', unitBuyingPriceHT: '1', updateProductBuyingPrice: false,
        }));
        const packedResult = (await (await toolsCall('purchase_direct_receive', {
            confirmed: true, lines: packed, idempotencyKey: 'packed',
        })).json()).result;
        assert.deepEqual(packedResult.structuredContent?.data, directReceipt);
        const packedLines = stockCalls.shift().body.lines;
        assert.equal(packedLines.length, 500);
        assert.deepEqual(packedLines[499], { destination: 'article', product_id: '500', packs: '1',
            unit_buying_price_ht: '1', update_product_buying_price: false });
        for (const [scopes, line] of [['receipts.read', lineWithoutCost], ['receipts.read purchase_costs.read', pricedLine]]) {
            catalogAccess = scopes;
            const readReceipt = (await (await toolsCall('stock_receipt_get', { receiptID: 11 })).json()).result.structuredContent.data;
            assert.deepEqual(readReceipt.lines, [line]);
            assert.deepEqual(readReceipt.revisions[0].changes, [{ before: line, after: line }]);
        }
        catalogAccess = 'catalog.read catalog.write';
        workerStatus = 409;
        const ambiguous = (await (await toolsCall('plu_get', { barcode: '000124' })).json()).result;
        assert.equal(ambiguous.isError, true);
        assert.equal(ambiguous.structuredContent, undefined);
        assert.match(ambiguous.content[0].text, /ambiguous_barcode.*Several products/);
        assert.ok(!JSON.stringify(ambiguous).includes(serviceToken));
        workerStatus = 200;

        const key = '550e8400-e29b-41d4-a716-446655440000';
        const args = { items: [{ type: 'catalog', productId: '4' }], idUser: '99' };
        const assertInvalidArgs = async (response) => {
            const { error, result } = await (await response).json();
            if (error) assert.equal(error.code, -32602);
            else assert.equal(result?.isError, true);
        };
        await assertInvalidArgs(toolsCall('order_create', args));
        await assertInvalidArgs(toolsCall('order_create', { ...args, idempotencyKey: key, payment: -1 }));
        await assertInvalidArgs(toolsCall('order_create', { ...args, idempotencyKey: key, payment: '-1' }));
        assert.equal(workerCalls.length, 0);
        const created = await toolsCall('order_create', { ...args, idempotencyKey: key });
        const completed = { orderID: 456, replayed: false, result: 'ok' };
        assert.deepEqual((await created.json()).result.structuredContent, completed);
        assert.deepEqual(workerCalls.splice(0), [{
            path: '/workers/webapp.php', method: 'POST', ref: shopReference, idempotencyKey: key,
            values: { idboutique: '31', shopID: '31', 'itemsList[]': '4_1__' },
        }]);
        const quoteKey = '550e8400-e29b-41d4-a716-446655440008';
        for (const payment of [0, -2, '-2']) {
            const quote = await toolsCall('order_create', { ...args, idempotencyKey: quoteKey, payment });
            assert.equal(quote.status, 200);
            assert.deepEqual((await quote.json()).result.structuredContent, completed);
            assert.deepEqual(workerCalls.splice(0), [{
                path: '/workers/webapp.php', method: 'POST', ref: shopReference, idempotencyKey: quoteKey,
                values: { idboutique: '31', shopID: '31', payment: '0', 'itemsList[]': '4_1__' },
            }]);
        }
        // Simulate older worker responses, including pre-existing journal entries.
        const quoteFields = { quote: 'https://example.test/quote', receiptLink: 'https://example.test/receipt',
            invoice: 'https://example.test/invoice' };
        for (const [name, params] of [['order_create', args], ['order_edit', { orderID: 456, payment: -2 }]]) {
            for (const [documents, replayed] of [[false, false], [false, true], [true, false], [true, true]]) {
                catalogAccess = documents ? 'catalog.read catalog.write invoices.read' : 'catalog.read catalog.write';
                saleReply = () => Response.json({
                    result: 'ok', orderID: 456, ...quoteFields, document_url: documentUrl,
                    paymentLink: 'https://example.test/checkout', stripePaymentLink: 'https://example.test/stripe',
                }, { headers: { 'Idempotency-Replayed': String(replayed) } });
                const result = (await (await toolsCall(name, { ...params, idempotencyKey: quoteKey })).json()).result;
                const expected = { ...completed, replayed, ...(documents ? { document_url: documentUrl } : {}) };
                assert.deepEqual(result.structuredContent, expected);
                assert.deepEqual(JSON.parse(result.content[0].text), expected);
                assert.doesNotMatch(JSON.stringify(result), /paymentLink|checkout|stripe/i);
                assert.equal(workerCalls.splice(0).length, 1);
            }
        }
        catalogAccess = 'catalog.read catalog.write';
        saleReply = undefined;
        const inlineArgs = {
            items: [{ type: 'free', title: 'Coffee', price: '2,00' }],
            client: { firstname: 'Jane', country: 'France' }, confirmCustomerChange: true,
            idempotencyKey: '550e8400-e29b-41d4-a716-446655440001',
        };
        const anonymousSale = await request('tools/call', { name: 'order_create', arguments: inlineArgs });
        assert.equal(anonymousSale.status, 401);
        assert.match(anonymousSale.headers.get('www-authenticate'), /scope="sales.write customers.write"/);
        const inlineDenied = await toolsCall('order_create', inlineArgs);
        assert.match((await inlineDenied.json()).result._meta['mcp/www_authenticate'][0],
            /scope="sales.write customers.write".*error="insufficient_scope"/);
        assert.equal(workerCalls.length, 0);
        shopClient = claudeClient;
        await claudeChallenge('order_create', inlineArgs, 'sales.write customers.write');
        shopClient = chatGptClient;
        shopCanWriteCustomers = true;
        const inlineCreated = await toolsCall('order_create', inlineArgs);
        assert.deepEqual((await inlineCreated.json()).result.structuredContent, completed);
        assert.deepEqual(workerCalls.splice(0), [{
            path: '/workers/webapp.php', method: 'POST', ref: shopReference, idempotencyKey: inlineArgs.idempotencyKey,
            values: { idboutique: '31', shopID: '31', 'itemsList[]': 'Free_2.00_Coffee',
                'client[firstname]': 'Jane', 'client[country]': 'France', confirmCustomerChange: '1' },
        }]);
        shopCanWriteCustomers = false;
        const editKey = '550e8400-e29b-41d4-a716-446655440002';
        const editArgs = { orderID: 456, payment: -2, idClient: 17,
            client: inlineArgs.client, idempotencyKey: editKey };
        const edited = await toolsCall('order_edit', editArgs);
        assert.deepEqual((await edited.json()).result.structuredContent, completed);
        const [editRequest] = workerCalls.splice(0);
        // PHP hashes the parsed form in parameter order, including on replays of older edits.
        assert.deepEqual(Object.keys(editRequest.values), ['shopID', 'orderID', 'payment', 'idClient']);
        assert.deepEqual(editRequest, {
            path: '/workers/editOrder.php', method: 'POST', ref: shopReference, idempotencyKey: editKey,
            values: { shopID: '31', orderID: '456', payment: '-2', idClient: '17' },
        });
        saleReply = () => Response.json({ result: 'ok', orderID: 456 }, { headers: { 'Idempotency-Replayed': 'true' } });
        const replayedEdit = await toolsCall('order_edit', editArgs);
        assert.deepEqual((await replayedEdit.json()).result.structuredContent, { ...completed, replayed: true });
        assert.deepEqual(workerCalls.splice(0), [editRequest]);
        saleReply = undefined;

        // A cached catalogue must not enable an old write or silently trigger a return.
        for (const [name, params] of [
            ['order_delete_draft', { orderID: 456, idempotencyKey: key }],
            ['order_remove_draft_line', { orderID: 456, idempotencyKey: key, articleID: 17 }],
            ['order_cancel_validated', { orderID: 456, idempotencyKey: key, idcaisse: 17, confirm: true }],
            ['account_edit', { shopName: 'Boutique' }],
            ['payment_mode_add', { title: 'Cash', type: 'Cash', cashboxLock: 8 }],
            ['payment_mode_delete', { id: 12 }],
            ['vat_add', { title: 'VAT', rate: 20 }],
            ['vat_edit', { id: 12, rate: 20 }],
            ['vat_delete', { id: 12 }],
            ...['plu', 'dept', 'dept_group', 'variation', 'variation_choice'].flatMap(prefix => [
                [prefix + '_add', { title: 'Test', idempotencyKey: 'create-item' }],
                [prefix + '_edit', { id: 12, title: 'Changed', stock: 0, idempotencyKey: 'edit-item' }],
                [prefix + '_delete', { id: 12 }],
            ]),
        ]) {
            assert.equal(toolByName[name], undefined);
            const response = await (await toolsCall(name, params)).json();
            assert.ok(response.error || response.result?.isError, name);
            assert.match(JSON.stringify(response), /not found|unknown tool|not registered/i);
        }
        assert.deepEqual(workerCalls, []);
        assert.deepEqual(merchantWrites, []);

        // Old clients must not create even a draft when asking for an invoice or payment.
        for (const [name, saleArgs] of [['order_create', args], ['order_edit', { orderID: 456 }]]) {
            for (const forbidden of [
                ...[-3, '-3', -1, '-1', 9, '9', '09', 1.5, false, null].map(payment => ({ payment })),
                ...[0, '0', '000.000', '2.50', 2.5].map(paymentAmount => ({ payment: '9', paymentAmount })),
                { payment: -2, paymentAmount: '2.50' }, { payment: 0, paymentAmount: 0 },
                { payment: 0, multiPay: [{ method: 9, amount: 5 }] }, { payment: 0, paymentName: 'Cash' },
                { payment: 0, payment_amount: '2.50' }, { payment: 0, confirm_invoice: true },
            ]) {
                await assertInvalidArgs(toolsCall(name, { ...saleArgs, idempotencyKey: key, ...forbidden }));
                assert.equal(workerCalls.length, 0, name + ' ' + JSON.stringify(forbidden));
            }
        }
        await assertInvalidArgs(toolsCall('order_edit', { orderID: 456, idempotencyKey: editKey }));
        await assertInvalidArgs(toolsCall('order_create', { ...args, paymentAmount: '1', idempotencyKey: key }));
        assert.equal(workerCalls.length, 0);
        for (const payment of [0, '0', '-2']) {
            const draft = await toolsCall('order_edit', { orderID: 456, payment, idempotencyKey: editKey });
            assert.deepEqual((await draft.json()).result.structuredContent, completed);
            assert.deepEqual(workerCalls.shift().values, { shopID: '31', orderID: '456', payment: String(payment) });
        }

        const internalDetail = 'php-internal-detail';
        const jsonReply = (status, body) => () => Response.json({ result: internalDetail, ...body }, { status });
        const failureCases = [
            [jsonReply(409, { success: false, code: 'idempotency_conflict' }), { code: 'idempotency_conflict', replayed: false }],
            [jsonReply(409, { success: false, code: 'idempotency_unresolved', orderID: 456 }), { code: 'idempotency_unresolved', orderID: 456, replayed: false }],
            [jsonReply(503, { success: false, code: 'idempotency_unavailable' }), { code: 'idempotency_unavailable', replayed: false }],
            [jsonReply(400, { error: 'invalid_reference' }), { code: 'validation_failed', replayed: false }],
            [jsonReply(400, { success: false, code: 'idempotency_key_invalid' }), { code: 'idempotency_key_invalid', replayed: false }],
            [jsonReply(200, { success: false, code: 'order_not_draft', orderID: 456 }), { code: 'order_not_draft', orderID: 456, replayed: false }],
            [jsonReply(200, { success: false, code: 'draft_has_payment', orderID: 456 }), { code: 'draft_has_payment', orderID: 456, replayed: false }],
            [jsonReply(200, { success: false }), { code: 'validation_failed', replayed: false }],
            [jsonReply(503, { error: 'temporarily_unavailable' }), { code: 'unexpected_response', replayed: false }],
            [() => new Response(internalDetail, { status: 500 }), { code: 'unexpected_response', replayed: false }],
            [() => { throw new Error(internalDetail); }, { code: 'network_outcome_unknown' }],
            [() => new Response(new ReadableStream({ start(controller) { controller.error(new Error(internalDetail)); } })),
                { code: 'network_outcome_unknown' }],
        ];
        for (const [reply, expected] of failureCases) {
            saleReply = reply;
            const failed = await toolsCall('order_edit', editArgs);
            const { result } = await failed.json();
            assert.equal(result.isError, true);
            assert.deepEqual(result.structuredContent, expected);
            assert.equal(JSON.stringify(result).includes(internalDetail), false);
            assert.deepEqual(workerCalls.splice(0), [editRequest]);
        }

        for (const status of [401, 403]) {
            saleReply = jsonReply(status, { error: internalDetail });
            const denied = await toolsCall('order_edit', editArgs);
            const { result } = await denied.json();
            assert.equal(result.isError, true);
            assert.equal(JSON.stringify(result).includes(internalDetail), false);
            if (status === 401) assert.match(result._meta['mcp/www_authenticate'][0], /scope="sales.write".*error="invalid_token"/);
            assert.deepEqual(workerCalls.splice(0), [editRequest]);
        }
        saleReply = undefined;

        for (const [name, path] of [
            ['account_show_infos', '/shop-settings'],
            ['data_list_vats', '/vat-rates'],
            ['data_list_payments_modes', '/payment-methods'],
        ]) {
            const response = await (await toolsCall(name, {})).json();
            const shop = name === 'account_show_infos';
            assert.deepEqual(response.result.structuredContent, shop ? { shopName: 'Demo' } : { data: [{ id: '12' }] }, name);
            assert.deepEqual(workerCalls.splice(0), [{
                path: '/api/partner/v1' + path, method: 'GET', ref: shopReference, idempotencyKey: undefined,
                values: shop ? { shop_id: '31' } : { shop_id: '31', limit: '200' },
            }]);
        }
        const missingSettings = await toolsCall('data_list_delivery_men', {}, otherToken);
        assert.match((await missingSettings.json()).result._meta['mcp/www_authenticate'][0], /scope="settings.read".*error="insufficient_scope"/);
        const couriers = await toolsCall('data_list_delivery_men', { idboutique: 32 });
        assert.deepEqual((await couriers.json()).result.structuredContent, { data: [{ id: '7', nom: 'Martin', prenom: 'Alex', statut: '1' }] });
        assert.deepEqual(merchantWrites.splice(0), [{ path: '/couriers', method: 'GET', query: { shop_id: '31' }, body: undefined, key: undefined }]);
        const exportCouriers = await toolsCall('data_list_delivery_men', { format: 'csv' });
        assert.match((await exportCouriers.json()).result.content[0].text, /7,Martin,Alex,1/);
        assert.deepEqual(workerCalls.splice(0), [{
            path: '/workers/getLivreurs.php', method: 'GET', ref: shopReference, idempotencyKey: undefined,
            values: { idboutique: '31', shopID: '31', format: 'csv' },
        }]);

        for (const [name, scope, method, worker, input, values] of mailboxCases) {
            assert.deepEqual(toolByName[name]._meta.securitySchemes, [{ type: 'oauth2', scopes: [scope] }]);
            assert.equal(toolByName[name].annotations.readOnlyHint, method === 'GET');
            const idempotencyKey = scope === 'mailbox.write' ? 'oauth-fixture-' + name : undefined;
            if (idempotencyKey) {
                assert.equal((await (await toolsCall(name, input)).json()).result.isError, true);
            }
            const args = idempotencyKey ? { ...input, idempotencyKey } : input;
            const denied = await toolsCall(name, args, otherToken);
            assert.match((await denied.json()).result._meta['mcp/www_authenticate'][0], new RegExp('scope="' + scope + '".*error="insufficient_scope"'));
            assert.equal(workerCalls.length, 0);
            const extra = await toolsCall(name, { ...args, shopID: 32, key: 'ignored' });
            assert.equal((await extra.json()).result.isError, true, name);
            assert.equal(workerCalls.length, 0, name);
            const reply = await toolsCall(name, args);
            const { result, error } = await reply.json();
            assert.equal(error, undefined);
            assert.equal(result.isError, undefined);
            assert.deepEqual(workerCalls.splice(0), [{
                path: method === 'GET' ? '/api/partner/v1' + v1MailboxPaths[worker] : '/workers/' + worker + '.php',
                method, ref: shopReference, idempotencyKey,
                values: method === 'GET' ? { ...values, shop_id: '31', ...(name === 'mailbox_get' ? {} : { view: 'metadata' }) } : { ...values, shopID: '31' },
            }]);
            assert.ok(result.structuredContent);
            if (name === 'mailbox_rename_folder') assert.match(result.content[1].text, /Saved receipt/);
            if (name === 'mailbox_get') {
                assert.equal(toolByName[name].outputSchema.properties.mailbox.properties.sent.properties.statuses.type, 'object');
                assert.deepEqual(result.structuredContent.mailbox.sent, { total: 0, statuses: {} });
                assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
            }
            if (name === 'mailbox_get_message') {
                assert.deepEqual(result.structuredContent.message, {
                    id: 12, box: 'inbox', read: false, attachment_count: 1, open_url: messageUrl, expires_at: expiresAt,
                    attachments: [{ id: 7, available: true, content_type: 'application/pdf' }],
                });
                assert.ok(result.content[0].text.includes(messageUrl));
            }
            if (name === 'mailbox_open_attachment') {
                assert.equal(result.structuredContent.attachment.open_url, downloadUrl);
                assert.equal(result.structuredContent.attachment.content_base64, undefined);
            }
            if (scope === 'mailbox.send') {
                assert.deepEqual(result.structuredContent, pendingApproval);
                assert.ok(result.content[0].text.includes(approvalUrl));
            }
        }
        const sendInput = mailboxCases.at(-2)[4];
        await assertInvalidArgs(toolsCall('mailbox_request_send', { ...sendInput, body: 'é'.repeat(10001) }));
        await assertInvalidArgs(toolsCall('mailbox_request_send', { ...sendInput, body: 'Hello\u0007world' }));
        assert.equal(workerCalls.length, 0);
        const exactLimit = 'é'.repeat(9998) + '\r\n\tX';
        const maxLengthMail = await toolsCall('mailbox_request_send', { ...sendInput, body: exactLimit });
        assert.deepEqual((await maxLengthMail.json()).result.structuredContent, pendingApproval);
        assert.equal(workerCalls.shift().values.body, exactLimit);
        mailboxAccess = 'mailbox.read mailbox.write';
        const absentSendScope = await toolsCall('mailbox_request_send', sendInput);
        assert.match((await absentSendScope.json()).result._meta['mcp/www_authenticate'][0], /scope="mailbox.send".*error="insufficient_scope"/);
        assert.equal(workerCalls.length, 0);
        mailboxAccess = 'mailbox.send';
        const absentReadScope = await toolsCall('mailbox_get', {});
        assert.match((await absentReadScope.json()).result._meta['mcp/www_authenticate'][0], /scope="mailbox.read".*error="insufficient_scope"/);
        assert.equal(workerCalls.length, 0);
        mailboxResponses.set('sendMailboxMessage', { ...pendingApproval, approval_url: 'https://malicious.test/?request=' + mailboxRequestId });
        const unsafeApproval = await toolsCall('mailbox_request_send', sendInput);
        const unsafeResult = (await unsafeApproval.json()).result;
        assert.equal(unsafeResult.isError, true);
        assert.equal(unsafeResult.structuredContent, undefined);
        mailboxResponses.set('sendMailboxMessage', { accepted: true, message: { id: 14 } });
        const unexpectedSend = await toolsCall('mailbox_request_send', sendInput);
        assert.equal((await unexpectedSend.json()).result.isError, true);
        const { approval_url, ...terminal } = pendingApproval;
        mailboxResponses.set('sendMailboxMessage', { ...terminal, approval_required: false, status: 'declined' });
        const declined = await toolsCall('mailbox_request_send', sendInput);
        assert.deepEqual((await declined.json()).result.structuredContent, { ...terminal, approval_required: false, status: 'declined' });
        workerStatus = 403;
        const licenceRefusal = { success: false, error_code: 'paid_licence_required', result: 'Raw backend detail' };
        for (const [name, , , worker, input] of mailboxCases.slice(-2)) {
            mailboxResponses.set(worker, licenceRefusal);
            const refusal = (await (await toolsCall(name, input)).json()).result;
            assert.equal(refusal.isError, true);
            assert.deepEqual(refusal.structuredContent, { code: 'paid_licence_required' });
            assert.match(refusal.content[0].text, /active paid licence/);
            assert.doesNotMatch(refusal.content[0].text, /Raw backend detail/);
            assert.equal(refusal._meta?.['mcp/www_authenticate'], undefined);
        }
        workerStatus = 200;
        const quotaFailure = { ...terminal, approval_required: false, status: 'failed', error_code: 'email_quota', message_id: 14 };
        mailboxResponses.set('sendMailboxMessage', quotaFailure);
        const quotaResult = (await (await toolsCall('mailbox_request_send', sendInput)).json()).result;
        assert.equal(quotaResult.isError, true);
        assert.deepEqual(quotaResult.structuredContent, quotaFailure);
        assert.match(quotaResult.content[0].text, /email quota.*was not sent/);
        mailboxResponses.set('sendMailboxMessage', { ...terminal, approval_required: false, status: 'failed' });
        assert.equal((await (await toolsCall('mailbox_request_send', sendInput)).json()).result.isError, true);
        workerStatus = 401;
        const revoked = await toolsCall('data_list_clients', {});
        const revokedResult = (await revoked.json()).result;
        assert.equal(revokedResult.isError, true);
        assert.match(revokedResult._meta['mcp/www_authenticate'][0], /scope="customers.read".*error="invalid_token"/);

        if (modern) {
            authMode = 'allowed';
            const previousCatalogCalls = products;
            const conflicting = await call({ ...bearer, 'Mcp-Method': 'tools/list' });
            assert.equal(conflicting.status, 400);
            assert.equal(products, previousCatalogCalls);
            const incomplete = await originalFetch(base + '/mcp', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json, text/event-stream',
                    'MCP-Protocol-Version': protocolVersion,
                    'Mcp-Method': 'tools/list',
                },
                body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
            });
            assert.equal(incomplete.status, 400);
            assert.match((await incomplete.json()).error.message, /missing.*_meta/);

            const wireVersions = [];
            const client = new ModernClient(clientInfo, { versionNegotiation: { mode: 'auto' } });
            const transport = new ModernHttpTransport(new URL(base + '/mcp'), {
                requestInit: { headers: bearer },
                fetch: (url, options) => {
                    assert.equal(new URL(url).origin, base);
                    wireVersions.push(new Headers(options?.headers).get('MCP-Protocol-Version'));
                    return originalFetch(url, options);
                },
            });
            try {
                await client.connect(transport);
                const refreshed = await client.listTools();
                assert.equal(refreshed.tools.length, expectedToolCount);
                assert.ok(wireVersions.includes(protocolVersion));
            } finally {
                await client.close();
            }
        }
    } finally {
        globalThis.fetch = originalFetch;
        await new Promise((resolve, reject) => http.close(error => error ? reject(error) : resolve()));
    }
});

testProtocol('2025-11-25');
testProtocol('2026-07-28');
