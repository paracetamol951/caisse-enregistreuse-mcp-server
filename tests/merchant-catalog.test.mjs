import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { mountKashOAuthMcp } from '../src/support/kashOAuthMcp.ts';

// Independent review list. Any newly exposed operation needs an explicit decision
// about its effects, even when its implementation sits behind an existing grant.
const names = text => text.trim().split(/\s+/);
const reads = names(`
    account_show_infos agenda_appointment_get agenda_appointment_list agenda_availability agenda_service_list
    agenda_staff_list calculate_cart coupon_check courier_list customer_get customer_list customer_statement
    data_list_cashboxes data_list_clients data_list_delivery_men data_list_delivery_methods data_list_delivery_zones
    data_list_department_groups data_list_departments data_list_discounts data_list_orders data_list_payments_modes
    data_list_pending_orders data_list_products data_list_relay_points data_list_tables data_list_users data_list_variations
    data_list_vats delivery_list delivery_quote document_dispatch_get fulfillment_availability get_async_operation
    get_async_operation_result gift_card_check gift_card_list_movements inventory_balances list_invoice_documents
    loyalty_get_account loyalty_get_program loyalty_list_movements loyalty_quote mailbox_get mailbox_get_message
    mailbox_list_folders mailbox_list_messages mailbox_list_replies mailbox_open_attachment material_reorder_suggest
    order_detail order_dispatch_preview order_document_download order_document_list order_fulfillment_get order_get
    order_list order_payment_preview order_return_list order_return_preview order_shipment_get payment_get payment_list
    personal_voucher_list personal_voucher_quote plu_get preparation_order_list preparation_station_list product_dependencies
    product_list product_options product_reorder_suggest product_unit_list production_batch_get production_batch_list
    production_batch_preview production_recipe_get production_recipe_list purchase_capabilities purchase_dispatch_get
    purchase_expense_attachment_get purchase_expense_get purchase_expense_list purchase_material_get purchase_material_list
    purchase_order_dispatch_preview purchase_order_get purchase_order_list purchase_order_pdf purchase_order_receipt_preview
    purchase_order_reminder_list purchase_reminder_preview purchase_stock_lot_list purchase_stock_valuation receivable_list
    report_get report_sales_breakdown report_vat sales_summary shipment_list shop_get_capabilities stock_receipt_get
    stock_receipt_list supplier_get supplier_import_preview supplier_list supplier_product_list timeline_event_growth
    timeline_get_event timeline_get_range timeline_list_cash_registers timeline_list_events timeline_list_groups
    timeline_sales webshop_opening_hours_get webshop_status_get
`);
// Creating a draft for separate approval and queueing a job are both writes.
const additions = names(`
    agenda_appointment_create customer_create export_data_async export_sales_async mailbox_create_folder
    mailbox_request_reply mailbox_request_send prepare_catalog_import prepare_customer_import product_create
    production_recipe_create purchase_expense_attachment_add purchase_expense_create purchase_material_create
    purchase_order_create_draft supplier_create timeline_create_event timeline_create_group
`);
const changes = names(`
    agenda_appointment_transition agenda_appointment_update client_add client_delete client_edit confirm_catalog_import
    confirm_customer_import coupon_issue customer_update delivery_transition mailbox_delete_folder mailbox_move_message
    mailbox_rename_folder mailbox_update_message order_advance_record order_create order_create_json order_dispatch
    order_draft_discard order_edit order_fulfillment_update order_line_preparation_update order_line_remove
    order_payment_record order_return_create order_shipment_update order_transition order_update personal_voucher_issue
    product_archive product_update production_batch_cancel production_batch_correct production_batch_create
    production_recipe_replace purchase_direct_receive purchase_expense_mark_paid purchase_material_initialize
    purchase_material_update purchase_material_value purchase_order_cancel purchase_order_close_remainder
    purchase_order_dispatch purchase_order_mark_sent purchase_order_receive purchase_order_reopen_remainder
    purchase_order_replace_draft purchase_reminder_send stock_receipt_cancel stock_receipt_correct stock_receive
    supplier_archive supplier_restore supplier_update timeline_archive_event timeline_archive_group
    timeline_restore_event timeline_update_event timeline_update_group
`);
const external = names(`
    client_add order_create order_edit confirm_catalog_import purchase_order_dispatch purchase_reminder_send
    product_create product_update product_archive order_dispatch
`);
const reviewed = [...reads, ...additions, ...changes].sort();
const exportTypes = names('sales sales_lines payments vat purchase_orders expenses catalog customers');
const authOnly = ['shop_get_capabilities', 'purchase_capabilities'];

function checkSchema(schema, tool, input) {
    if (!schema || typeof schema !== 'object') return;
    if (typeof schema.pattern === 'string') assert.doesNotThrow(() => new RegExp(schema.pattern), tool);
    for (const key of Object.keys(schema.properties ?? {})) {
        assert.doesNotMatch(key, /^(identificationID|pieceID|passport|password|apiKey|card_number|cvv|paymentLink|checkout_url)$/i, tool);
        if (input) assert.doesNotMatch(key, /^(lat|lng|latitude|longitude)$/i, tool);
    }
    for (const value of Object.values(schema)) checkSchema(value, tool, input);
}

function checkTool(t) {
    const { name, annotations: a, securitySchemes, inputSchema: input, outputSchema: output } = t;
    assert.match(name, /^[a-zA-Z0-9_-]{1,64}$/);
    assert.ok(t.title?.trim() && t.description?.trim(), name);
    assert.equal(a.title, t.title, name);
    assert.deepEqual([a.readOnlyHint, a.destructiveHint, a.openWorldHint, a.idempotentHint],
        [reads.includes(name), changes.includes(name), external.includes(name), true], name);
    assert.equal(input.type, 'object', name);
    assert.equal(output.type, 'object', name);
    checkSchema(input, name, true);
    checkSchema(output, name, false);
    assert.deepEqual(t._meta?.securitySchemes, securitySchemes, name);
    assert.ok(securitySchemes?.length, name);
    const alternatives = securitySchemes.map(s => {
        assert.equal(s.type, 'oauth2', name);
        assert.equal(s.scopes.length === 0, authOnly.includes(name), name);
        assert.equal(new Set(s.scopes).size, s.scopes.length, name);
        return [...s.scopes].sort().join(' ');
    });
    assert.equal(new Set(alternatives).size, alternatives.length, name);
    if (!a.readOnlyHint) {
        // Legacy quote adapters explicitly check keys and ignore the old staff override.
        if (!['order_create','order_edit'].includes(name)) assert.equal(input.additionalProperties, false, name);
        const required = input.required ?? [];
        if (['client_edit', 'export_sales_async'].includes(name)) {
            assert.ok(required.includes('confirm'), name);
            assert.equal(input.properties.confirm.const, true, name);
            assert.match(t.description, /confirm=true/, name);
        }
        if (name === 'timeline_create_event') {
            assert.ok(input.properties.idempotency_key && input.properties.external_id && input.properties.integration_id);
        } else if (['confirm_catalog_import','confirm_customer_import'].includes(name)) {
            for (const key of ['apply','operationId','previewToken']) assert.ok(required.includes(key), name);
        } else {
            assert.ok(required.some(key => /^(idempotency_?key|request_key)$/i.test(key)), name);
        }
    }
    return new Set(alternatives);
}

// Exercise the public challenge for every reviewed definition. No token, no shop,
// and no outbound HTTP. Scopes for async jobs depend on the chosen data type.
for (const version of ['2025-11-25', '2026-07-28']) {
    test('Hosted catalog matches the effects and OAuth challenges reviewed for every tool ' + version, async t => {
        const original = process.env;
        const app = express();
        try {
            process.env = { ...original, MCP_KASH_IMPORT_TRIAL: '', MCP_KASH_MERCHANT_CATALOG: 'full',
                MCP_KASH_OAUTH_ISSUER: 'https://issuer.example', MCP_KASH_OAUTH_RESOURCE: 'https://mcp.example/mcp',
                MCP_KASH_OAUTH_SERVICE_TOKEN: 'x'.repeat(64) };
            mountKashOAuthMcp(app);
        } finally { process.env = original; }
        const server = app.listen(0, '127.0.0.1');
        t.after(() => server.close());
        await once(server, 'listening');
        const send = globalThis.fetch;
        const upstream = t.mock.method(globalThis, 'fetch', () => { throw Error('Unexpected upstream request'); });
        t.mock.method(console, 'warn', () => {});
        const request = (name, args) => {
            const method = name ? 'tools/call' : 'tools/list';
            const params = name ? { name, arguments: args } : {};
            const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
                'MCP-Protocol-Version': version };
            if (version === '2026-07-28') {
                headers['Mcp-Method'] = method;
                if (name) headers['Mcp-Name'] = name;
                params._meta = { 'io.modelcontextprotocol/protocolVersion': version,
                    'io.modelcontextprotocol/clientInfo': { name: 'local-review', version: '1' },
                    'io.modelcontextprotocol/clientCapabilities': {} };
            }
            return send('http://127.0.0.1:' + server.address().port + '/mcp', {
                method: 'POST', redirect: 'error', headers,
                body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
            });
        };
        const { result } = await (await request()).json();
        assert.equal(result.nextCursor, undefined);
        assert.equal(reviewed.length, new Set(reviewed).size);
        assert.deepEqual(result.tools.map(t => t.name).sort(), reviewed);
        for (const tool of result.tools) {
            const alternatives = checkTool(tool);
            const { name } = tool;
            const jobs = name === 'export_data_async' ? exportTypes.map(type => ({ type }))
                : ['get_async_operation','get_async_operation_result'].includes(name)
                    ? exportTypes.map(operationType => ({ operationKind: 'export', operationType })) : [{}];
            const observed = new Set();
            for (const args of jobs) {
                const response = await request(name, args);
                await response.text();
                assert.equal(response.status, 401, name);
                const challenge = response.headers.get('www-authenticate');
                assert.match(challenge, /^Bearer resource_metadata=/, name);
                const scope = challenge.match(/scope="([^"]+)"/)?.[1]?.split(' ').sort().join(' ') ?? '';
                assert.ok(alternatives.has(scope), name + ' requests ' + scope);
                observed.add(scope);
            }
            if (jobs.length > 1) assert.deepEqual(observed, alternatives, name);
        }
        assert.equal(upstream.mock.callCount(), 0);
    });
}
