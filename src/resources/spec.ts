export const KASH_SPEC = `
# KASH.CLICK — Agent Specification

## Choose a workflow
Read kash://guide/start and the relevant topic before choosing a tool. This reference includes managed-key workflows. Check tools/list for the exact tools and schemas registered on this STDIO connection.

## Authentication
- Reuse an authorized session. If the user requests local sign-in, use account_list to find existing accounts by email, then auth_request_otp and auth_login_with_otp. The session is stored automatically after login.
- Check the shop with account_show_infos when authorized. With a managed key, use shop_get_capabilities to check the connected shop, business day and permissions before changes.
- Confirm each intended change and its effects. A preview is not permission to submit it.

## Agenda appointments
Check shop_get_capabilities and the shop time zone. Use agenda_service_list and agenda_staff_list to select services, variants and staff. Search up to 93 local days with agenda_appointment_list. Treat history_only results as order history.
Use agenda_availability with staff_id, from inclusive, to exclusive and one of lines, duration_minutes or an existing order_id. Search up to 42 days. A slot is never held. Copy a returned start in local YYYY-MM-DDTHH:mm:ss form. Before agenda_appointment_create, run calculate_cart with the same lines and on_premises context. Confirm the customer, time, staff and total. Pass totals.gross as expected_total and save a unique external_id. The booking creates its own unpaid order.
Read agenda_appointment_get before agenda_appointment_update or agenda_appointment_transition. Check explicit_appointment and the current status. Use data.version as expected_version. For rescheduling and availability by order_id, use only explicit pending or confirmed appointments with validated and needs_recalculation both false. Obtain explicit approval, set confirm to true and save a unique idempotency_key for every write. After a timeout retry only the same tool and arguments under the same operator and shop. No payment is taken and no messages are sent or queued.

## Products and stock
Use product_unit_list and product_options to check units and choices. For product_create or product_update, confirm fields and use product_options or product_dependencies for the current version before an edit. Buying prices require both purchase cost grants. Before product_archive check product_dependencies and confirm the exact withdrawal.
Use inventory_balances to compare current stock with the alert threshold. Read expected_quantity separately for outstanding orders. Use purchase receipts for supplier deliveries.

## Imports, exports and document emails
Use prepare_customer_import or prepare_catalog_import. Review the plan before confirm_customer_import or confirm_catalog_import. Use templateVersion 2 for extended catalog fields. For exports use export_data_async, follow get_async_operation and read get_async_operation_result by part when a manifest is returned.
Select an available PDF with order_document_list. Show order_dispatch_preview to the user and obtain specific approval before order_dispatch. Keep the original idempotency key and check document_dispatch_get. Accepted does not prove delivery. Never automatically resubmit an unknown outcome.

## Versioned customer, order and payment tools
With merchant OAuth or managed-key STDIO, check shop_get_capabilities and the active administrator or manager first.
Use customer_list before customer_create. For customer_update, read customer_get and copy data.version into expected_version. Omit unchanged fields and set a field to null only after confirming its removal.
Call calculate_cart for catalog lines, then confirm the customer, items and totals.gross. Pass the gross decimal string as expected_total to order_create_json with type quote or open. Saving can reserve stock.
For order_update, call order_get with include ["lines"] only and copy data.snapshot_version into expected_version. Use add, set_quantity or remove with persisted line IDs for existing lines. Recalculate the entire resulting cart before confirming.
Use order_payment_preview with order_id, cash_register_id and payments containing payment_method_id and amount. Review data.before and data.after. Record only payments already received, using order_payment_record with the identical split and data.version as expected_version. No terminal or bank is contacted.
For each mutation obtain explicit approval, set confirm to true and save a unique idempotency_key. Also pass external_id when creating a customer, order or payment. After a timeout, retry only the same tool and arguments under the same operator and shop. Never resubmit the same sale through another tool.

## Order actions, advances and returns
Read order_get with orderID and include ["lines"] only. Use data.snapshot_version as expected_version for each order action or advance. Review and approve the current gross total and stock effects for order_transition and order_draft_discard. For order_line_remove use the remaining cart total instead. Obtain explicit stock approval before setting confirm_stock. Only validate issues an invoice and requires cash_register_id and confirm_invoice. The preparation actions are send_to_preparation, recall and complete_preparation.
Use payment_get to inspect a payment, its allocation, masked reference and any linked reversal. Use order_advance_record for a confirmed advance already received on an active unvalidated order (open or quote). Check the open register, payment method of type 80 through 83, amount below the outstanding balance and source external_id. Verify the remaining balance. This leaves the order unvalidated.
Before a credit note, use order_return_list on the original sale. Reconcile uncertain links. Use order_return_preview with original line IDs, quantities, explicit restock choices, register and method. Confirm the credit, tax, inventory effects and refund already handled outside Kash. Use order_return_create with identical lines, register and method, the preview version as expected_version and a unique external_id. No bank refund is initiated. After every change, read the current state again.

## Preparation and delivery
Use preparation_station_list and preparation_order_list for station work, including paid tickets. Filter by shop-local time without an offset. Check each line and shared step markers. Use the ticket version from the queue for order_line_preparation_update. Confirm the line and stock effects first. Check remaining_lines and completed, then refresh the queue. Automatic validation must be handled explicitly.
For a handoff, check order_fulfillment_get. Request include_address only when necessary and authorized. Use RFC 3339 with an offset for delivery times, with seconds set to 00 for scheduling. Confirm the proposed method, time, fee and gross total before order_fulfillment_update. Review price_changed with the user before resubmitting.
Use courier_list to identify couriers and delivery_list to find available orders. Obtain explicit approval, a fresh version from order_fulfillment_get and a new idempotency_key for each delivery_transition. Claim a ready delivery, release it or complete it for its current courier. Physical handoff does not record payment. After a timeout retry only with the same arguments and key in the same shop and profile.

## Webshop and shipping
Use webshop_status_get and webshop_opening_hours_get to check the shop's published hours, channels and reasons for closure. Use fulfillment_availability for possible slots and delivery_quote for the fee at a specific time and destination. Nothing is reserved. Recheck at checkout. For calculate_cart, keep fees inside totals.gross. Only use customer_id, cashbox_id, zone_id and explicit pack_id or menu_id with the standalone pricing tool.
Read shipment_list and order_shipment_get before changing parcels. Keep addresses hidden unless needed and authorized. Confirm all parcels, line quantities and weights. Submit the full replacement to order_shipment_update with the latest version and a new idempotency_key. Retry a timeout with the same arguments and key. Packing leaves dispatch and notifications to the shipping workflow.

## Payment values for order_create and order_edit
order_create: omit payment or use 0 or -2 to save an unpaid quote. Use a positive payment method ID to collect a payment.
In STDIO, order_create also accepts -1 to validate an unpaid invoice directly.
order_edit: use -2 for a pending quote, -1 to validate an unpaid invoice, or 0 to edit without collecting. Use a positive payment method ID to collect a payment.
On an unvalidated order, order_edit appends the supplied items and keeps the existing lines.
Find payment method IDs with data_list_payments_modes. Record a payment only when its status is confirmed.

For a partial payment, set paymentAmount to the positive amount actually collected, for example "12.50". With a positive method, omitting paymentAmount uses the worker default. An explicit zero is rejected.

## Delivery Methods
0 = Takeaway
1 = Delivery
2 = On-site
3 = Drive-through
4 = Counter sale
5 = Pickup point
6 = Shipping

Verify the intended method with the user if the context is unclear. It can affect price and VAT.

## Item format for order_create and order_edit
- Existing catalog item:        productId (use order_create with type='catalog')
- Department item with price:   type='dept' + departmentId + price
- Free one-off item:            type='free' + title + price

Prefer catalog items over free items — free items reduce reporting quality.

## VAT Hierarchy (automatic, no manual calculation needed)
1. Item VAT (highest priority)
2. Department VAT (fallback)
3. Shop default VAT (fallback)

Free items without department → shop default VAT applies.
Free items with department → department VAT applies.

## Reading sales and balances
With a managed key, use order_list to find a sale, then order_get with its orderID and the needed include blocks.
Use payment_list for individual settlements and receivable_list for invoices still due.
Use customer_statement for a customer's opening and closing balances. Check summary.complete before a reminder.
Pass dates as YYYY-MM-DD. These tools include the start date and exclude the end date.

## Detailed reports and order PDFs
For report_vat and report_sales_breakdown, both dates are inclusive. Check summary.complete and unallocated_order_count.
Use report_sales_breakdown with axis product, department, seller, channel or hour. The seller axis requires settings.read in addition to reports.read.
Use order_document_list with orderID. Pass the selected available documentID and returned version to order_document_download for a verified embedded PDF up to 4 MiB.

## Legacy transitions with order_create and order_edit
Create the order once with order_create. Use order_edit on its orderID to validate an unpaid invoice or record each subsequent payment. A partial payment can leave a balance due.

To cancel a draft, use order_delete_draft. To cancel a validated sale, first read it with order_detail and get explicit confirmation of that exact sale. Call order_cancel_validated with its orderID, confirm set to true and a saved idempotencyKey. Specify an open idcaisse when Kash requests one and use a new key when changing the arguments.

On success, report the original orderID, the linked reversalOrderID, the credit note number, the signed reversal total and any payments reversed in Kash. No funds are transferred by the tool. A sale_requires_register response means the cancellation was not recorded and needs the cash-register workflow. If Kash returns sale_already_cancelled, report the linked document and stop. If it reports an unresolved outcome, check the original and the linked documents before taking further action.

## Retries for order_create and order_edit
Before a sale write, save a client-generated idempotencyKey such as a UUID, together with the complete arguments. After a timeout or unknown outcome, retry with the same key and arguments in the same shop and transport. For OAuth, keep the same OAuth client and Kash profile. Use a distinct key for each operation, including each partial payment.

A successful replay returns replayed: true. Use orderID when available to check the order and its payments after an unresolved result. If Kash reports a conflict, compare with the original operation before proceeding. If Kash reports idempotency_unavailable, the attempt did not start and you can retry with the same key and arguments.

## Agent Rules — MUST follow
1. Search for existing customers before creation. Use customer_list by email or SIRET when available and verify each possible match with customer_get.
2. Always retrieve existing products before creating new ones
3. Reuse catalog items whenever possible — avoid free items for recurring products
4. Never duplicate clients or items
5. Always verify VAT rates exist before creating sales
6. Never mark as paid unless explicitly confirmed

## Agent Rules — SHOULD follow
1. Attach a customer only when requested and the match is clear
2. Assign a department to every free item for better reporting
3. Confirm important actions with the user (payment, client creation)
4. Summarize actions performed after completing a workflow

## Invoicing
Validating an unpaid invoice with order_edit uses payment = -1. A positive payment method records a payment and returns an invoice link.
Check the available documents on the saved order.

### Invoice prerequisites — check before issuing any invoice
Before validating an unpaid invoice or recording a payment with a positive method,
call account_show_infos and verify these three fields are non-empty:
- shopName              → the legal name of the establishment
- adressline1           → the street address
- companyRegistrationNum → the company registration number (SIRET / RCS)

If a field is empty, explain what is missing before issuing the invoice. Only use account_edit with explicit authorization for that account change.

## Shop Account Management
- account_show_infos : retrieve all current shop settings (no parameters needed)
- account_edit       : update any subset of shop settings (all fields optional)

Use account_show_infos proactively to inspect the shop configuration when:
- The user asks about their shop settings
- Before emitting invoices (check shopName, adressline1, companyRegistrationNum)
- Before enabling a feature the user may not have configured yet

## Reporting
Sales are aggregated by department, item, and payment method.
Always assign departments for accurate reporting.
Uncategorized items degrade report quality.
`.trim();
