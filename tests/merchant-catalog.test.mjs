import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { mountKashOAuthMcp } from '../src/support/kashOAuthMcp.ts';
import { merchantToolMetadata } from '../src/support/merchantToolMetadata.ts';
import { asyncOperationScopes } from '../src/tools/asyncOperations.ts';
import { purchaseToolScopes } from '../src/tools/purchases.ts';

// Independent review list. Any newly exposed operation needs an explicit decision
// about its effects, even when its implementation sits behind an existing grant.
const names = text => text.trim().split(/\s+/);
const reads = names(`
    business_overview sales_compare product_performance sales_patterns stock_recommendations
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

function checkPermissionHelp(tools, lang) {
    const byName = new Map(tools.map(tool => [tool.name, tool]));
    const description = name => byName.get(name).description;
    const field = (name, key) => byName.get(name).inputSchema.properties[key].description;
    const sales = description('export_sales_async');
    assert.match(sales, /reports\.read/);
    assert.match(sales, /confirm=true/);
    assert.match(sales, /idempotencyKey/);
    assert.match(sales, lang === 'fr' ? /from inclus et to exclu/ : /from inclusive and to exclusive/);
    assert.match(description('export_data_async'), /confirm=true/);
    assert.match(field('export_data_async', 'parameters'), /catalog \(\{\} .*department_id\).*customers \(\{\} .*group_id.*366.*360/);

    // Alternative grants are not cumulative. Compare each named choice with its runtime scope list.
    for (const name of ['export_data_async', 'get_async_operation', 'get_async_operation_result']) {
        const submit = name === 'export_data_async';
        const text = submit ? description(name) : field(name, 'operationType');
        const grants = new Map([...text.matchAll(/(\w+) → ([a-z_]+\.read(?: \+ [a-z_]+\.read)*)/g)]
            .map(([, type, scopes]) => [type, scopes.split(' + ')]));
        assert.deepEqual([...grants.keys()].sort(), [...exportTypes].sort());
        for (const type of exportTypes) {
            const args = submit ? { type } : { operationKind: 'export', operationType: type };
            assert.deepEqual(grants.get(type), asyncOperationScopes(name, args), name + ' ' + type);
        }
        if (!submit) {
            assert.match(description(name), /operationId.*operationKind.*operationType/);
            assert.match(text, /sales .*export.*catalog .*import/);
        }
    }
    assert.match(description('get_async_operation'), /succeeded.*awaiting_confirmation.*previewToken/);
    const result = description('get_async_operation_result');
    assert.match(result, lang === 'fr' ? /Ne jamais les ouvrir ni les transférer/ : /Never fetch or forward/);
    assert.match(result, /nextAfter.*after/);
    assert.match(description('prepare_customer_import'), /customers\.read.*customers\.write/);
    assert.match(description('prepare_catalog_import'), /catalog\.read.*catalog\.write/);
    assert.match(description('confirm_customer_import'), /apply=true.*customers\.read.*customers\.write/);
    assert.match(description('confirm_catalog_import'), /apply=true.*catalog\.write.*templateVersion=2.*catalog\.read/);

    for (const [name, lines] of [
        ['purchase_order_create_draft', [{ materialID: 1, suggestionVersion: 'a'.repeat(64) }]],
        ['purchase_order_replace_draft', [{ materialID: 1, suggestionVersion: 'a'.repeat(64) }]],
        ['purchase_order_receipt_preview', [{ destination: 'material' }]],
        ['purchase_order_receive', [{ destination: 'material' }]],
        ['purchase_direct_receive', [{ destination: 'article' }, { destination: 'material', purchaseCost: '1' }]],
    ]) {
        for (const scope of purchaseToolScopes(name, { lines })) {
            assert.ok(description(name).includes(scope), name + ' ' + scope);
        }
    }
}

function checkDateHelp(tools, lang) {
    const byName = new Map(tools.map(tool => [tool.name, tool]));
    const field = (name, key) => byName.get(name).inputSchema.properties[key].description;
    const inclusive = ['sales_summary', 'report_vat', 'report_sales_breakdown', 'business_overview', 'sales_compare', 'product_performance', 'sales_patterns'];
    const mailbox = ['mailbox_list_messages', 'mailbox_list_replies'];
    const exclusive = names(`
        agenda_appointment_list agenda_availability customer_statement delivery_list export_sales_async
        order_list payment_list preparation_order_list production_batch_list purchase_expense_list
        purchase_order_list shipment_list stock_receipt_list timeline_event_growth timeline_list_events timeline_sales
    `);
    const ranges = tools.filter(({inputSchema: {properties: p}}) => p?.from && p.to);
    assert.deepEqual(ranges.map(t => t.name).sort(), [...inclusive, ...exclusive, ...mailbox].sort());
    for (const name of [...inclusive, ...exclusive, ...mailbox]) assert.match(field(name, 'from'), /inclu/i, name);
    for (const name of inclusive) {
        assert.match(field(name, 'to'), /inclu.*360.*from=2026-11-25.*to=2026-11-25/i, name);
    }
    for (const name of exclusive) assert.match(field(name, 'to'), /exclu/i, name);
    for (const name of mailbox) {
        assert.match(field(name, 'to'), /UTC.*inclu.*UTC.*exclu/i, name);
        assert.match(field(name, 'from'), /YYYY-MM-DDTHH:mm:ssZ/);
    }
    for (const name of ['order_list', 'export_sales_async']) {
        assert.match(field(name, 'to'), /from=2026-11-25.*to=2026-11-26/);
    }
    const end = field('data_list_orders', 'to_date_ISO8601');
    assert.match(end, /exclu.*2026-11-26T00:00:00\+01:00/i);
    assert.doesNotMatch(end, /23:59:59/);
    assert.match(field('data_list_orders', 'from_date_ISO8601'), /inclu.*2026-11-25T00:00:00\+01:00/i);
    assert.match(field('order_list', 'dateBasis'), /business.*created.*planned.*validated/);
    assert.match(field('export_data_async', 'parameters'), /from inclu.*to exclu.*366.*360.*sales_lines.*payments/);
    assert.match(byName.get('shop_get_capabilities').description, /timezone.*business_day.*opening_time/);
    assert.match(byName.get('report_get').description, lang === 'fr' ? /veille/ : /yesterday/);
    for (const name of ['agenda_appointment_create', 'agenda_appointment_update', 'preparation_order_list']) {
        assert.match(field(name, name === 'preparation_order_list' ? 'from' : 'start'), /without Z|sans Z/);
    }
    for (const name of ['order_fulfillment_update', 'delivery_quote']) assert.match(field(name, 'scheduled_at'), /RFC 3339.*00.*UTC/);
    for (const [name, cap] of [['agenda_availability', 42], ['agenda_appointment_list', 93], ['timeline_sales', 20]]) {
        assert.ok(field(name, 'to').includes(String(cap)), name);
    }
    assert.match(field('fulfillment_availability', 'days'), /1.*7/);
    assert.match(field('coupon_issue', 'valid_until'), /exclu/i);
    assert.match(field('personal_voucher_issue', 'expires_on'), /inclu/i);
    assert.match(field('receivable_list', 'dueTo'), /exclu/i);
    assert.match(field('product_list', 'expiryTo'), /exclu/i);
    assert.match(field('timeline_create_event', 'occurred_at'), /Unix/);
}

test('Merchant and Essential publish inclusive dates on independent copies of the shared schema', () => {
    const source = { name: 'sales_summary', description: 'Original', inputSchema: {
        type: 'object', properties: { from: { type: 'string', description: 'Shared' }, to: { type: 'string' } },
        required: ['from', 'to'],
    } };
    const original = structuredClone(source);
    const hosted = merchantToolMetadata(source);
    assert.match(hosted.inputSchema.properties.to.description, /360/);
    assert.deepEqual(source, original);
    const essential = merchantToolMetadata(source, true);
    assert.match(essential.inputSchema.properties.to.description, /360/);
    assert.match(essential.inputSchema.properties.to.description, /from=2026-11-25.*to=2026-11-25/);
    assert.deepEqual(essential.inputSchema.required, original.inputSchema.required);
    assert.notStrictEqual(essential.inputSchema.properties.to, hosted.inputSchema.properties.to);
    assert.deepEqual(source, original);
});

function checkConfirmationHelp(tools, lang, english) {
    const byName = new Map(tools.map(tool => [tool.name, tool]));
    const description = name => byName.get(name).description;
    const field = (name, key) => byName.get(name).inputSchema.properties[key].description;
    const fr = lang === 'fr';
    const conditional = [];
    let mandatory = 0;
    for (const { name, inputSchema: { properties, required = [] } } of tools) {
        const flags = Object.keys(properties ?? {}).filter(k => /^confirm|^apply$/.test(k));
        if (!flags.length) continue;
        const reference = english?.get(name);
        if (fr) assert.notEqual(description(name), reference.description, name);
        if (flags.some(k => required.includes(k))) mandatory++;
        else conditional.push(name);
        for (const key of flags) {
            const help = field(name, key);
            assert.ok(help?.trim(), name + '.' + key);
            if (fr) assert.notEqual(help, reference.inputSchema.properties[key].description, name + '.' + key);
            assert.doesNotMatch(help, /this exact (operation|action|change)\b/i, name + '.' + key);
            if (properties[key].type === 'boolean') assert.equal(properties[key].const, true, name + '.' + key);
        }
    }
    assert.equal(mandatory, 54);
    assert.deepEqual(conditional.sort(), names('client_add order_create order_edit purchase_expense_create timeline_update_event'));
    for (const name of ['client_add', 'order_create', 'order_edit']) {
        assert.match(field(name, 'confirmWelcomeEmail'), fr ? /automatique.*bienvenue/ : /automatic welcome/);
        if (name !== 'client_add') assert.match(field(name, 'confirmCustomerChange'), fr ? /fusion.*idClient/ : /merge.*idClient/);
    }
    assert.match(field('purchase_expense_create', 'confirmed'), /payment=paid.*allowDuplicate=true/);
    assert.match(field('purchase_expense_create', 'paidOn'), /YYYY-MM-DD/);
    assert.match(field('timeline_update_event', 'confirmed'), /register_ids=\[\]/);
    assert.match(field('client_delete', 'confirm'), fr ? /irréversible/ : /irreversible/);
    for (const name of ['confirm_catalog_import', 'confirm_customer_import']) {
        assert.match(field(name, 'apply'), /pages.*operationId.*previewToken/);
    }

    for (const name of ['order_transition', 'order_line_preparation_update', 'order_line_remove', 'order_draft_discard']) {
        assert.ok(byName.get(name).inputSchema.required.includes('confirm_stock'));
        assert.match(field(name, 'confirm_stock'), /stock/i);
        assert.notEqual(field(name, 'confirm_stock'), field(name, 'confirm'));
    }
    assert.match(description('order_line_preparation_update'), /confirm=true.*confirm_stock=true/);
    assert.match(field('order_transition', 'confirm_invoice'), fr ? /action=validate.*facture.*impayée/ : /action=validate.*unpaid invoice/);
    assert.match(field('order_transition', 'cash_register_id'), fr ? /action=validate.*Omettre/ : /action=validate.*Omit/);
    assert.match(field('order_line_remove', 'confirm'), fr ? /après retrait/ : /after removal/);
    for (const name of ['order_payment_preview', 'order_payment_record']) {
        assert.match(description(name), fr ? /partiel.*valide et numérote/ : /partial.*validates and numbers/);
    }
    assert.match(description('order_advance_record'), fr ? /non validée/ : /without validating/);
    assert.match(field('order_return_create', 'confirm'), fr ? /Aucun remboursement bancaire/ : /No bank or terminal refund/);

    for (const name of ['order_dispatch_preview', 'purchase_order_dispatch_preview', 'purchase_reminder_preview',
        'mailbox_request_send', 'mailbox_request_reply']) {
        assert.match(description(name), fr ? /approval_url.*sans ouvrir ni transférer/ : /approval_url.*Never open or forward/);
        if (name.endsWith('_preview')) assert.match(description(name), fr ? /null.*consultation seule/ : /null.*review only/);
        else assert.match(field(name, 'request_key'), fr ? /même clé/ : /same key/);
    }
    for (const name of ['order_dispatch', 'purchase_order_dispatch', 'purchase_reminder_send']) {
        assert.match(field(name, name === 'order_dispatch' ? 'confirm' : 'confirmed'), fr ? /personnel.*Kash/ : /personal.*Kash/);
        assert.match(description(name), /unknown/);
    }
    assert.match(description('order_dispatch'), /accepted/);
    assert.match(field('purchase_reminder_send', 'confirmations'), fr ? /par groupe/ : /per approved supplier group/);
}

test('Merchant confirmation help preserves shared schemas and never adds new parameters', () => {
    const source = { name: 'order_transition', inputSchema: {
        type: 'object', properties: { confirm: { type: 'boolean', const: true, description: 'Shared' } },
        required: ['confirm'], additionalProperties: false,
    } };
    const original = structuredClone(source);
    const hosted = merchantToolMetadata(source);
    assert.notEqual(hosted.inputSchema.properties.confirm.description, 'Shared');
    assert.deepEqual(source, original);
    assert.deepEqual(merchantToolMetadata(source, true).inputSchema, original.inputSchema);
    hosted.inputSchema.properties.confirm.description = 'Shared';
    assert.deepEqual(hosted.inputSchema, original.inputSchema);
});

// Check the choices visible in tools/list, including the spelling of IDs.
function checkSelectionHelp(tools, lang) {
    const byName = new Map(tools.map(tool => [tool.name, tool]));
    const fr = lang === 'fr';
    const description = name => byName.get(name).description;
    const mentions = (name, ...keys) => {
        for (const key of keys) {
            assert.ok(Object.hasOwn(byName.get(name).inputSchema.properties, key), name + '.' + key);
            assert.match(description(name), new RegExp('\\b' + key + '\\b'), name);
        }
    };

    // Directory, filtered search, contact change and versioned record.
    mentions('customer_list', 'q', 'groupID');
    mentions('customer_get', 'customerID');
    mentions('customer_create', 'external_id');
    mentions('customer_update', 'customer_id', 'expected_version');
    assert.match(description('data_list_clients'), /JSON.*CSV.*HTML.*nextCursor/);
    assert.match(description('client_edit'), fr ? /uniquement.*téléphone/ : /only.*phone/);
    assert.match(description('client_add'), fr ? /bienvenue/ : /welcome/);

    // From invoice number to order, snapshot and documents.
    mentions('order_list', 'invoiceNumber', 'orderID', 'dateBasis');
    mentions('order_detail', 'order_id');
    mentions('order_get', 'orderID', 'include');
    assert.match(description('order_get'), /lines.*snapshot_version/);
    assert.doesNotMatch(description('order_detail'), /snapshot_version/);
    mentions('list_invoice_documents', 'invoice_id');
    mentions('order_document_list', 'orderID');
    mentions('order_document_download', 'orderID', 'documentID');
    for (const name of ['order_document_download', 'purchase_order_pdf', 'mailbox_open_attachment']) {
        assert.match(description(name), fr ? /10 minutes.*(?:sans ouvrir|Ne jamais ouvrir).*transférer/ : /10 minutes.*Never (?:open|fetch).*forward/);
    }

    // Price a cart, save it once, append items or set a line's final quantity.
    assert.match(description('calculate_cart'), fr ? /ne crée.*ne réserve/ : /no order.*no stock/);
    mentions('order_create', 'items', 'idClient');
    mentions('order_create_json', 'external_id', 'expected_total');
    assert.match(description('order_edit'), fr ? /ajoutent sans remplacer/ : /append.*without replacing/i);
    assert.match(description('order_update'), /set_quantity.*snapshot_version/);
    assert.doesNotMatch(description('order_edit'), /set_quantity|snapshot_version/);

    // Sales by business day, rankings, VAT, trends and individual payments.
    assert.match(description('sales_summary'), fr ? /chiffre d’affaires.*remboursements.*caisse/ : /turnover.*refunds.*register/);
    mentions('report_sales_breakdown', 'axis');
    assert.match(description('report_vat'), fr ? /TVA par taux/ : /tax by rate/);
    assert.match(description('timeline_sales'), fr ? /cache.*semaine.*mois/ : /cached.*week.*month/);
    assert.match(description('payment_list'), fr ? /date locale de paiement/ : /local payment date/);
    mentions('payment_get', 'payment_id');

    // Lookup, stock counts and three mutually exclusive ways to post a receipt.
    mentions('plu_get', 'id', 'barcode', 'internalReference');
    mentions('product_list', 'fields');
    mentions('inventory_balances', 'atOrBelowThreshold', 'includeExpected');
    assert.match(description('data_list_products'), /nextCursor/);
    assert.match(description('stock_receive'), /productID/);
    assert.match(description('purchase_direct_receive'), /packSize.*article.*material/);
    assert.match(description('purchase_order_receive'), /orderLineID.*destination=material/);

    // The mailbox, one message, its replies and attachments have different targets.
    assert.match(description('mailbox_get'), fr ? /compteurs globaux/ : /overall message counts/);
    mentions('mailbox_list_messages', 'box');
    mentions('mailbox_get_message', 'id', 'box');
    mentions('mailbox_list_replies', 'message_id');
    mentions('mailbox_open_attachment', 'id', 'box');
    assert.match(description('mailbox_get_message'), fr ? /état de lecture reste inchangé/ : /read flag stays unchanged/);

    // Keep descriptions self-contained in both languages.
    for (const { name, description } of tools) {
        const references = description.split(/[^a-zA-Z0-9_]+/).filter(key => key !== name && byName.has(key));
        assert.deepEqual(references, [], name);
    }
}

test('Merchant selection help does not leak write or cost guidance into Essential', () => {
    for (const name of ['order_get', 'inventory_balances', 'product_list', 'plu_get']) {
        const source = { name, description: 'Read only', inputSchema: { type: 'object', properties: {} } };
        assert.notEqual(merchantToolMetadata(source).description, source.description);
        const essential = merchantToolMetadata(source, true);
        assert.doesNotMatch(essential.description, /snapshot_version|includeExpected|purchase_costs|buying_price/);
        assert.equal(source.description, 'Read only');
    }
});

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
    if (['order_list', 'timeline_sales', 'report_vat', 'report_sales_breakdown'].includes(name)) {
        const legacy = ({order_list:'cashboxID',timeline_sales:'cashbox_id'})[name] ?? 'cashRegisterID';
        const shape = ({description,...other})=>other;
        assert.deepEqual(shape(input.properties.cash_register_id),shape(input.properties[legacy]),name);
        assert.match(input.properties[legacy].description,/cash_register_id/);
    }
    if (['product_list', 'plu_get', 'report_sales_breakdown'].includes(name)) {
        assert.match(JSON.stringify(output), name==='report_sales_breakdown' ? /"product_name"/ : /"stock_state"/, name);
    }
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
        async function catalog(lang, english) {
            try {
                process.env = { ...original, MCP_LANG: lang };
                const { result } = await (await request()).json();
                checkPermissionHelp(result.tools, lang);
                checkDateHelp(result.tools, lang);
                checkConfirmationHelp(result.tools, lang, english);
                checkSelectionHelp(result.tools, lang);
                return result;
            } finally { process.env = original; }
        }
        const result = await catalog('en');
        const english = new Map(result.tools.map(tool => [tool.name, tool]));
        const french = await catalog('fr', english);
        assert.equal(new Set(french.tools.map(t=>t.title)).size,198);
        assert.equal(french.tools.filter(t=>!t.annotations.readOnlyHint).length,77);
        for (const t of french.tools) {
            const original = english.get(t.name);
            assert.notEqual(t.title,original.title,t.name);
            assert.equal(t.title,t.annotations.title,t.name);
            assert.notEqual(t.description,original.description,t.name);
            assert.deepEqual(t.securitySchemes,original.securitySchemes,t.name);
            assert.deepEqual(t._meta?.ui,original._meta?.ui,t.name);
            assert.doesNotMatch(t.description,/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u,t.name);
        }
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
