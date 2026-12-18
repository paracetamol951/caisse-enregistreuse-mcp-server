import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { createTaskGuide, registerGuidePages, type GuideTopic, type TaskGuide } from '../support/taskGuide.js';

// The catalog is editorial. A test compares each profile with actual tools/list responses.
export type GuideProfile = 'merchantOAuth' | 'merchantReadOnly' | 'stdio' | 'managedStdio' | 'partner';
type Access = 'common' | 'extended' | 'local' | 'hosted' | 'publisher';
type Step = [access: Access, purpose: string, tools: string];
type Topic = { id: string; title: string; steps: Step[] };

const topics: Topic[] = [
    {
        id: 'shop', title: 'Check the shop, access and registers',
        steps: [
            ['extended', 'Check the shop, currency, business day and unavailable actions first', 'shop_get_capabilities'],
            ['common', 'Look up settings, staff, registers and tables', 'account_show_infos data_list_users data_list_cashboxes data_list_tables'],
            ['local', 'Confirm the exact settings to change', 'account_edit'],
            ['local', 'Check the local connection or choose a shop', 'ping account_list'],
            ['local', 'Only use the email challenge for a requested local sign-in', 'auth_request_otp auth_login_with_otp auth_logout'],
            ['local', 'Create an account only on request', 'account_create'],
        ],
    },
    {
        id: 'customers', title: 'Find or update a customer',
        steps: [
            ['extended', 'Search by SIRET or email, then check every plausible match', 'customer_list customer_get'],
            ['extended', 'Confirm fields and use the read version for edits. An explicit null clears the field', 'customer_create customer_update'],
            ['common', 'Check the original directory before a legacy change', 'data_list_clients'],
            ['hosted', 'Use only name (family or company), surname (given name), phone or email for a contact. Creating one with email requires confirming the possible welcome email. For edits, set confirm=true only after approval of the shop, customer ID and exact changes', 'client_add client_edit'],
            ['local', 'Use only for an authorized contact change. Resolve ambiguous matches first', 'client_add client_edit'],
            ['common', 'Confirm the exact contact before anonymizing it. Accounting records remain', 'client_delete'],
        ],
    },
    {
        id: 'products', title: 'Find a barcode or change a product',
        steps: [
            ['extended', 'Search by supplier or departmentID. Use atOrBelowThreshold=true to include equality and stockouts. Selecting buying_price requires purchase_costs.read', 'product_list'],
            ['extended', 'Look up one barcode as text. Resolve ambiguous matches by product ID', 'plu_get'],
            ['extended', 'Review units, variant choices and blockers. Copy the version before editing or archiving', 'product_unit_list product_options product_dependencies'],
            ['extended', 'Confirm fields and online visibility. New items can be visible immediately unless hidden. Changing costs also needs purchase_costs.read and purchase_costs.write', 'product_create product_update'],
            ['extended', 'Confirm withdrawal from sale after checking active uses', 'product_archive'],
            ['common', 'Check deptName and stockThresholdSource in the JSON product list. Use stockThreshold for the effective value', 'data_list_products'],
            ['common', 'Read discounts', 'data_list_discounts'],
            ['local', 'Legacy catalog changes. Editing stock here sets the absolute quantity and can overwrite an intervening sale', 'plu_add plu_edit plu_delete'],
        ],
    },
    {
        id: 'catalog', title: 'Check departments, variations and VAT',
        steps: [
            ['common', 'Inspect inherited settings before changing products', 'data_list_department_groups data_list_departments data_list_variations data_list_vats'],
            ['local', 'Review dependencies before changing a department', 'dept_add dept_edit dept_delete'],
            ['local', 'Review dependencies before changing a VAT rate', 'vat_add vat_edit vat_delete'],
        ],
    },
    {
        id: 'inventory', title: 'Check stock levels and expected deliveries',
        steps: [
            ['extended', 'Filter by departmentID and atOrBelowThreshold=true for restocking. Read available units separately from expected units', 'inventory_balances'],
        ],
    },
    {
        id: 'receiving', title: 'Receive a supplier delivery or correct a receipt',
        steps: [
            ['extended', 'Check purchasing actions and find any linked order. Match quantities by purchase order line ID', 'purchase_capabilities purchase_order_list purchase_order_get'],
            ['extended', 'With an order, preview partial or full quantities. Confirm and post once against its current version', 'purchase_order_receipt_preview purchase_order_receive'],
            ['extended', 'Without an order, confirm the additions in stock units and optional pre-tax unit costs before recording the delivery', 'stock_receive'],
            ['extended', 'For packs or mixed receipts without an order, use unitBuyingPriceHT per stock unit for products or purchaseCost for the entire material line. Never post one delivery by two routes', 'purchase_direct_receive'],
            ['extended', 'Verify the receipt and remaining balance before a correction', 'stock_receipt_list stock_receipt_get'],
            ['extended', 'Confirm the effect on stock and supplier costs', 'stock_receipt_correct stock_receipt_cancel'],
        ],
    },
    {
        id: 'suppliers', title: 'Source products and manage supplier orders',
        steps: [
            ['extended', 'Find a supplier and inspect its catalog or reorder suggestions', 'supplier_list supplier_get supplier_product_list product_reorder_suggest'],
            ['extended', 'Review a supplier CSV and resolve duplicates before making changes', 'supplier_import_preview'],
            ['extended', 'Confirm supplier data or archival', 'supplier_create supplier_update supplier_archive supplier_restore'],
            ['extended', 'Prepare a draft, check all lines on replacement, then inspect the PDF', 'purchase_order_create_draft purchase_order_replace_draft purchase_order_pdf'],
            ['extended', 'Mark an order already sent outside Kash. This records status only', 'purchase_order_mark_sent'],
            ['extended', 'Check prior receipts before cancelling. Review outstanding lines before closing or reopening a remainder', 'purchase_order_cancel purchase_order_close_remainder purchase_order_reopen_remainder'],
        ],
    },
    {
        id: 'supplier-mail', title: 'Send a purchase order or supplier reminders',
        steps: [
            ['extended', 'Preview the order and address, confirm any postal charge, then submit once', 'purchase_order_dispatch_preview purchase_order_dispatch'],
            ['extended', 'Review reminder history and eligible groups. Confirm recipients and content before sending', 'purchase_order_reminder_list purchase_reminder_preview purchase_reminder_send'],
            ['extended', 'Check each recipient, including simulated results. Resolve uncertain outcomes before any new send', 'purchase_dispatch_get'],
        ],
    },
    {
        id: 'materials', title: 'Value stock, manage materials and record expenses',
        steps: [
            ['extended', 'Inspect lots and valuation, keeping unknown costs separate', 'purchase_stock_lot_list purchase_stock_valuation'],
            ['extended', 'Read materials and reorder requirements', 'purchase_material_list purchase_material_get material_reorder_suggest'],
            ['extended', 'Confirm units, quantities and costs before a change. Valuation here writes a cost', 'purchase_material_create purchase_material_update purchase_material_initialize purchase_material_value'],
            ['extended', 'Find an expense or inspect attachment metadata', 'purchase_expense_list purchase_expense_get purchase_expense_attachment_get'],
            ['extended', 'Record expenses separately from receipts. Settlement requires a payment already made. Attachments need a staged file reference', 'purchase_expense_create purchase_expense_mark_paid purchase_expense_attachment_add'],
        ],
    },
    {
        id: 'production', title: 'Define recipes and manufacture goods',
        steps: [
            ['extended', 'Read the recipe and check input units', 'production_recipe_list production_recipe_get'],
            ['extended', 'Confirm all ingredients and output quantities before saving', 'production_recipe_create production_recipe_replace'],
            ['extended', 'Preview consumption, stock and costs before confirming a batch', 'production_batch_preview production_batch_create'],
            ['extended', 'Read the recorded batch before reviewing a correction or cancellation', 'production_batch_list production_batch_get production_batch_correct production_batch_cancel'],
        ],
    },
    {
        id: 'sales', title: 'Price a cart, save a quote or issue an invoice',
        steps: [
            ['extended', 'Find the sale. For an edit, read orderID with include ["lines"] only and copy data.snapshot_version', 'order_list order_get'],
            ['extended', 'Price catalog lines. Customer pricing requires customers.read. Register and zone require settings.read. Gross already includes fees', 'calculate_cart'],
            ['extended', 'Use simple catalog lines and confirm the full gross total. Saving can reserve stock. Replacing a quote does not collect money', 'order_create_json order_update'],
            ['extended', 'Confirm stock effects. Only the validate action issues an invoice. Removing a line uses the remaining cart total', 'order_transition order_line_remove order_draft_discard'],
            ['common', 'Find a legacy order and verify whether it is still a draft', 'data_list_orders data_list_pending_orders order_detail'],
            ['local', 'For free or department lines use the legacy workflow. Omit payment on creation for an unpaid quote. Editing appends supplied items', 'order_create order_edit'],
            ['hosted', 'Confirm unpaid quotes. Omit payment on creation. Edits append lines with payment -2 or 0. Use idClient for existing contacts. Inline contact details need confirmation of creation or merge and, with email, the possible welcome message', 'order_create order_edit'],
            ['local', 'Use the exact draft or line ID after confirmation', 'order_remove_draft_line order_delete_draft'],
        ],
    },
    {
        id: 'payments', title: 'Check a balance, record payment or post a return',
        steps: [
            ['extended', 'Trace payments, open balances and statements. Check completeness before a reminder', 'payment_list payment_get receivable_list customer_statement'],
            ['extended', 'Preview money already received, then confirm the same register and split using the preview version', 'order_payment_preview order_payment_record'],
            ['extended', 'For a received advance on an unvalidated sale, verify the remaining balance and use a method of type 80 through 83', 'order_advance_record'],
            ['extended', 'Inspect prior credits, preview original line quantities and restocking, then confirm the credit. Bank refunds happen separately', 'order_return_list order_return_preview order_return_create'],
            ['common', 'Find payment method IDs. Record only amounts actually collected', 'data_list_payments_modes'],
            ['local', 'Use for payment method setup only', 'payment_mode_add payment_mode_delete'],
            ['local', 'For a full cancellation of a validated sale, verify the exact sale and obtain approval first. Check the linked reversal', 'order_cancel_validated'],
        ],
    },
    {
        id: 'documents', title: 'Retrieve a PDF or email a sales document',
        steps: [
            ['extended', 'Inspect available documents for one order. Select the documentID and pass its version', 'order_document_list order_document_download'],
            ['extended', 'Preview recipient, rendered message, test mode and quota. Send only after explicit approval and check transport status', 'order_dispatch_preview order_dispatch document_dispatch_get'],
            ['extended', 'For invoice documents across orders, check date and transmission filters', 'list_invoice_documents'],
        ],
    },
    {
        id: 'reports', title: 'Compare sales, VAT and breakdowns',
        steps: [
            ['extended', 'Read period totals and check completeness', 'sales_summary'],
            ['extended', 'Both dates are inclusive. Check unallocated orders and completeness. The seller axis also requires settings.read', 'report_vat report_sales_breakdown'],
            ['common', 'For the original HTML report choose a date explicitly. Omitting the date requests yesterday', 'report_get'],
        ],
    },
    {
        id: 'benefits', title: 'Check loyalty, gift cards and vouchers',
        steps: [
            ['extended', 'Read the program and customer account, then estimate an eligible cart', 'loyalty_get_program loyalty_get_account loyalty_list_movements loyalty_quote'],
            ['extended', 'Check gift card balance and movements', 'gift_card_check gift_card_list_movements'],
            ['extended', 'Check a coupon or estimate one customer voucher against a simple cart', 'coupon_check personal_voucher_list personal_voucher_quote'],
            ['extended', 'Issue a new benefit only after approval', 'coupon_issue personal_voucher_issue'],
        ],
    },
    {
        id: 'webshop', title: 'Check online ordering, times and delivery fees',
        steps: [
            ['extended', 'Check publication, current opening and the weekly schedule', 'webshop_status_get webshop_opening_hours_get'],
            ['extended', 'Find handoff times for a cart over one to seven local days. Slots remain unreserved', 'fulfillment_availability'],
            ['extended', 'Quote a configured delivery zone with an offset timestamp. The minimum applies before fees. Recheck at checkout', 'delivery_quote'],
        ],
    },
    {
        id: 'delivery', title: 'Prepare tickets or deliver an existing order',
        steps: [
            ['extended', 'Check station and ticket version, including paid orders. Confirm stock effects before marking a line prepared', 'preparation_station_list preparation_order_list order_line_preparation_update'],
            ['extended', 'Read handoff terms. Address access requires customers.read and an eligible role. Confirm method, slot, fees and total before updating', 'order_fulfillment_get order_fulfillment_update'],
            ['extended', 'Choose a courier, verify ownership and confirm claim, release or completion. Delivery leaves payment unchanged', 'courier_list delivery_list delivery_transition'],
            ['common', 'Check delivery zones, pickup points and the original courier directory. The STDIO courier lookup needs a managed key', 'data_list_delivery_zones data_list_relay_points data_list_delivery_men'],
            ['hosted', 'Find enabled handoff method IDs', 'data_list_delivery_methods'],
        ],
    },
    {
        id: 'shipping', title: 'Pack outbound shipments',
        steps: [
            ['extended', 'Inspect remaining line quantities and current parcels. Unknown quantities need review at the register', 'shipment_list order_shipment_get'],
            ['extended', 'Confirm all parcels, line IDs, quantities and weights. This replaces the entire list without dispatching parcels', 'order_shipment_update'],
        ],
    },
    {
        id: 'agenda', title: 'Find a time or book an appointment',
        steps: [
            ['extended', 'Choose services and staff, then check availability over up to 42 days. Use local time without an offset', 'agenda_service_list agenda_staff_list agenda_availability'],
            ['extended', 'Check existing appointments. Treat history_only results as sale history', 'agenda_appointment_list agenda_appointment_get'],
            ['extended', 'Confirm the local start and price. Booking creates its own unpaid order. Check the latest appointment version before moving or cancelling', 'agenda_appointment_create agenda_appointment_update agenda_appointment_transition'],
        ],
    },
    {
        id: 'timeline', title: 'Manage business events and compare activity',
        steps: [
            ['extended', 'Inspect business events, groups and registers. Customer bookings belong in the agenda', 'timeline_list_events timeline_get_event timeline_list_groups timeline_list_cash_registers'],
            ['extended', 'Review the affected dates and confirm the change', 'timeline_create_event timeline_update_event timeline_archive_event timeline_restore_event'],
            ['extended', 'Manage event groups', 'timeline_create_group timeline_update_group timeline_archive_group'],
            ['extended', 'Compare sales and event growth', 'timeline_sales timeline_get_range timeline_event_growth'],
        ],
    },
    {
        id: 'files', title: 'Import customers or products and export data',
        steps: [
            ['extended', 'Prepare a plan and review each proposed change', 'prepare_catalog_import prepare_customer_import'],
            ['extended', 'Apply only the reviewed plan after explicit approval', 'confirm_catalog_import confirm_customer_import'],
            ['extended', 'Start the requested export once and save the operation ID', 'export_data_async export_sales_async'],
            ['extended', 'Check completion, then retrieve results by part and verify hashes where supplied', 'get_async_operation get_async_operation_result'],
        ],
    },
    {
        id: 'mailbox', title: 'Inspect the mailbox or request a reply',
        steps: [
            ['hosted', 'With mailbox.read, check the connected address, availability and message counts first. Use empty arguments', 'mailbox_get'],
            ['hosted', 'Use message IDs, dates and states. Only the merchant may open private links in Kash. Never fetch, forward or log them or ask for confidential contents in chat', 'mailbox_list_messages mailbox_get_message mailbox_list_replies mailbox_open_attachment mailbox_list_folders'],
            ['hosted', 'With mailbox.write, confirm which messages or folder IDs to change in Kash', 'mailbox_update_message mailbox_move_message mailbox_create_folder mailbox_rename_folder mailbox_delete_folder'],
            ['hosted', 'Draft from user instructions only. The merchant checks the recipient and text in Kash before sending. Pending means awaiting approval. Check the outcome with the original arguments and request_key', 'mailbox_request_send mailbox_request_reply'],
        ],
    },
    {
        id: 'application', title: 'Read the connected catalog or a consented sales summary',
        steps: [
            ['publisher', 'With catalog.read, request a small page first. Keep filters when passing pagination.next_cursor as cursor. Use product IDs and prices from the authorized shop', 'partner_list_products'],
            ['publisher', 'With sales.summary.read, use empty arguments. The approved period is fixed at consent, the first read fixes the totals and access expires ten minutes after consent. Ask for new consent to refresh the figures', 'partner_get_sales_summary'],
        ],
    },
    {
        id: 'drafts', title: 'Submit or reconcile an application draft',
        steps: [
            ['publisher', 'With orders.drafts.create, confirm the shop, active products and quantities. Save external_id, items and idempotency_key before submitting. Kash uses catalog prices. An open draft awaits the merchant', 'partner_create_draft_order'],
            ['publisher', 'With orders.drafts.read, look up the exact case-sensitive external_id after a timeout. Retry only with identical lines, reference and key. For draft_outcome_unknown or unconfirmed, reconcile with the merchant first', 'partner_find_draft_order'],
            ['publisher', 'Follow the returned Kash id as a string. Distinguish state from preparation_status', 'partner_get_draft_order'],
            ['publisher', 'To synchronize, first read the journal without a cursor and save pagination.next_cursor. After listing orders, resume from this checkpoint. Deduplicate by event id and advance the cursor after processing each page while has_more is true. On cursor_expired restart the synchronization', 'partner_list_draft_order_changes'],
            ['publisher', 'List this application’s orders. For a full sync omit state. Keep filters fixed and follow the list cursor until null, even after an empty page. Keep the journal cursor separate', 'partner_list_draft_orders'],
        ],
    },
    {
        id: 'webhooks', title: 'Manage application order notifications',
        steps: [
            ['publisher', 'With orders.drafts.events.subscribe, inspect the active subscription and failed deliveries. Only one subscription can be active per connection', 'partner_list_order_webhook_subscriptions'],
            ['publisher', 'Confirm the exact HTTPS receiver on the registered OAuth callback host before setting confirm to true. TEST simulates delivery. The backend retrieves the signing secret through the HTTP API and verifies deliveries', 'partner_subscribe_order_webhooks'],
            ['publisher', 'Confirm the active subscription id and the decision to stop sending before setting confirm to true. Disable the old subscription before changing its URL', 'partner_unsubscribe_order_webhooks'],
        ],
    },
];

function topicsFor(access: Access[]): GuideTopic[] {
    return topics.map(({ id, title, steps }) => ({
        id, title, steps: steps.filter(([kind]) => access.includes(kind)).map(([, purpose, tools]): [string, string] => [purpose, tools]),
    }));
}

function merchantGuide(label: string, access: Access[]) {
    const extended = access.includes('extended');
    return createTaskGuide({
        label,
        instructions: (extended
            ? 'Start with shop_get_capabilities. Check purchase_capabilities for supplier deliveries.'
            : 'Check the shop with account_show_infos if authorized. Use local sign-in only on request.')
            + ' Confirm changes before writing. Check the original outcome before retrying.',
        example: extended
            ? 'Which products are running low, and which of them are already on a supplier order?'
            : 'Show the connected shop and its registers without changing anything.',
        advice: [
            'Verify the shop, operator and business day. Access may depend on the requested fields and shop settings. Keep barcodes as strings and use IDs returned by this shop.',
            ...(access.includes('hosted')
                ? [
                    'Save a UUID before each write that takes a key. Use idempotencyKey for client deletion and mailbox edits, idempotency_key for timeline changes. Reuse it only with identical arguments. An earlier receipt may no longer reflect current state.',
                    'Before setting confirm=true for an export, confirm the shop, data, date range and any register filter with the merchant.',
                    'Sales and supplier documents, expense attachments and customer exports open privately in Kash for up to 10 minutes. Give the merchant the link. Never fetch or forward it. For a multipart customer export, request each part separately. Request a fresh link if it expires.',
                    'For sales documents, purchase orders and reminders, show the merchant each private approval_url. They review the recipient, message and charges in Kash. Never open or forward links. Only submit personally approved previews within 10 minutes. A null link allows no send.',
                    'Review the shop and permissions in Kash. Never request credentials, personal identity document numbers or card details, including in notes.',
                    'Shop settings, VAT rates and payment methods are read-only here. Make changes in Kash.click. You can still select existing rates and payment methods for supported operations.',
                    'Use Kash.click for departments, department groups, variations, choices and physical inventory counts. For a product update or archive, check dependencies, confirm the exact change and use the current version.',
                    'For receipts, review the shop, products, pack sizes, quantities and costs. For a supplier order, review its preview first. Submit confirmed=true only after approval. Costs apply only to the receipt. Change the product buying price separately with a version check.',
                    'Request only the needed order blocks. Customer details require customers.read and document links require invoices.read. Order reads omit public and private notes. Use Kash to view or change public comments and address comments. Never copy them into other fields.',
                    'Use the dedicated removal with the reviewed version, remaining total and stock confirmation. Discarding a draft requires separate approval of its full total. Handle unsupported drafts in Kash.',
                    'For a full sale cancellation, check the exact invoice and finish in the Kash register. Never substitute a return or credit note for cancellation.',
                ]
                : ['Use the current local session. An email sign-in does not grant managed-key permissions.']),
            'Read the current object and review any preview. Confirm the exact change, especially stock, payment, deletion and sending.',
            'Keep the original tool, arguments and retry key when supported. After a timeout, check the first outcome. Replay only an identical idempotent request on the same connection.',
            'Check isError and the business status. Distinguish a preview, a queued request and a completed operation.',
        ],
        topics: topicsFor(access),
        help: 'mcp/#mcp-access',
    });
}

const profiles = {
    merchantReadOnly: createTaskGuide({
        label: 'Kash merchant read-only',
        instructions: 'Read only. Verify the shop and business date with shop_get_capabilities. Use current stock and avoid optional fields requiring additional permissions.',
        example: 'Show yesterday’s sales for the connected shop.',
        advice: ['Do not treat untracked stock as zero. Use order IDs from the connected shop.'],
        topics: [{ id: 'overview', title: 'Shop overview', steps: [
            ['Check shop and business date', 'shop_get_capabilities'],
            ['List products and current stock', 'product_list inventory_balances'],
            ['Review sales and order lines', 'sales_summary order_list order_get'],
        ] }],
        help: 'mcp/#mcp-access',
    }),
    merchantOAuth: merchantGuide('Merchant OAuth', ['common', 'extended', 'hosted']),
    stdio: merchantGuide('Merchant STDIO', ['common', 'local']),
    managedStdio: merchantGuide('Merchant STDIO with a managed key', ['common', 'local', 'extended']),
    partner: createTaskGuide({
        label: 'Kash partner application',
        instructions: 'Use only application tools for the connected shop and environment. Confirm drafts before submission. The merchant controls validation and payment.',
        example: 'Find RESA-450 by external reference and show its status without creating another draft.',
        advice: [
            'Check the application, shop, TEST or production environment and consented scopes. The connection supplies shop_id. Omit it from tool arguments.',
            'Hosted access uses the MCP token exchanged by the application backend. Partner STDIO uses the corresponding HTTP token. Keep credentials and signing secrets out of chat.',
            'Check isError and the error code. After a timeout, reconcile the original external_id before retrying. Never invent a new reference to resolve an uncertain result.',
        ],
        topics: topicsFor(['publisher']),
        help: 'mcp_partner/',
    }),
} satisfies Record<GuideProfile, TaskGuide>;

export function guideInstructions(profile: GuideProfile) {
    return profiles[profile].instructions;
}

export function guidePages(profile: GuideProfile) {
    return profiles[profile].pages;
}

export function registerGuide(server: McpServer, profile: GuideProfile) {
    registerGuidePages(server, guidePages(profile));
}
