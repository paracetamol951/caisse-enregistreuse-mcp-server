# Kash MCP write recovery

For hosted merchants and partner applications. A timeout, an invalid success response or a lost connection can leave the outcome unknown. Check the original resource, payment, stock movement, operation or delivery before acting. A new key can create a second operation. Never retry a conflict blindly.

* If the key belongs to a different request, reconcile the original operation.
* If the resource changed, read its latest version, repeat the preview where applicable and ask for confirmation again.
* If work is in progress, wait for its status. Preserve all original arguments and preconditions for a retry of the same request.
* For external deliveries, reconcile with the recipient or delivery log when the outcome is uncertain. Do not retry merely because a key is available.
* A version is a precondition. It cannot replace a retry key. For orders, prefer the JSON workflow when replacing all lines.

| Tool | Effect | Recovery |
| --- | --- | --- |
| account_edit | Update | Read current state first. No automatic replay. |
| agenda_appointment_create | Creation or posting | Check outcome. Only retry identical arguments with the same idempotency_key. |
| agenda_appointment_transition | Update | Check outcome. Only retry identical arguments with the same idempotency_key. |
| agenda_appointment_update | Update | Check outcome. Only retry identical arguments with the same idempotency_key. |
| client_add | Creation or posting | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| client_delete | Removal or reversal | Read current state first. No automatic replay. |
| client_edit | Update | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| confirm_catalog_import | Background job | Read the operation status and check the preview token before confirming. |
| confirm_customer_import | Background job | Read the operation status and check the preview token before confirming. |
| coupon_issue | Creation or posting | Check outcome. Only retry identical arguments with the same idempotency_key. |
| customer_create | Creation or posting | Check outcome. Only retry identical arguments with the same idempotency_key. |
| customer_update | Update | Check outcome. Only retry identical arguments with the same idempotency_key. |
| delivery_transition | Update | Check outcome. Only retry identical arguments with the same idempotency_key. |
| dept_add | Creation or posting | Read current state first. No automatic replay. |
| dept_delete | Removal or reversal | Read current state first. No automatic replay. |
| dept_edit | Update | Read current state first. No automatic replay. |
| dept_group_add | Creation or posting | Read current state first. No automatic replay. |
| dept_group_delete | Removal or reversal | Read current state first. No automatic replay. |
| dept_group_edit | Update | Read current state first. No automatic replay. |
| export_data_async | Background job | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| export_sales_async | Background job | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| mailbox_create_folder | Creation or posting | Read current state first. No automatic replay. |
| mailbox_delete_folder | Removal or reversal | Read current state first. No automatic replay. |
| mailbox_move_message | Update | Read current state first. No automatic replay. |
| mailbox_rename_folder | Update | Read current state first. No automatic replay. |
| mailbox_request_reply | External action | Check the same request_key and arguments for approval status. Never create a second send. |
| mailbox_request_send | External action | Check the same request_key and arguments for approval status. Never create a second send. |
| mailbox_update_message | Update | Read current state first. No automatic replay. |
| order_advance_record | Creation or posting | Check outcome. Only retry identical arguments with the same idempotency_key. |
| order_cancel_validated | Removal or reversal | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| order_create | Creation or posting | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| order_create_json | Creation or posting | Check outcome. Only retry identical arguments with the same idempotency_key. |
| order_delete_draft | Removal or reversal | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| order_dispatch | External action | Check delivery status first. Never resend an uncertain handoff. |
| order_draft_discard | Removal or reversal | Check outcome. Only retry identical arguments with the same idempotency_key. |
| order_edit | Update | Read the order before retrying with unchanged idempotencyKey. Edits append lines. |
| order_fulfillment_update | Update | Check outcome. Only retry identical arguments with the same idempotency_key. |
| order_line_preparation_update | Update | Check outcome. Only retry identical arguments with the same idempotency_key. |
| order_line_remove | Removal or reversal | Check outcome. Only retry identical arguments with the same idempotency_key. |
| order_payment_record | Creation or posting | Check outcome. Only retry identical arguments with the same idempotency_key. |
| order_remove_draft_line | Removal or reversal | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| order_return_create | Creation or posting | Check outcome. Only retry identical arguments with the same idempotency_key. |
| order_shipment_update | Update | Check outcome. Only retry identical arguments with the same idempotency_key. |
| order_transition | Update | Check outcome. Only retry identical arguments with the same idempotency_key. |
| order_update | Replacement | Check outcome. Only retry identical arguments with the same idempotency_key. |
| payment_mode_add | Creation or posting | Read current state first. No automatic replay. |
| payment_mode_delete | Removal or reversal | Read current state first. No automatic replay. |
| personal_voucher_issue | Creation or posting | Check outcome. Only retry identical arguments with the same idempotency_key. |
| plu_add | Creation or posting | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| plu_delete | Removal or reversal | Read current state first. No automatic replay. |
| plu_edit | Update | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| prepare_catalog_import | Background job | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| prepare_customer_import | Background job | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| product_archive | Removal or reversal | Check outcome. Only retry identical arguments with the same idempotency_key. |
| product_create | Creation or posting | Check outcome. Only retry identical arguments with the same idempotency_key. |
| product_update | Update | Check outcome. Only retry identical arguments with the same idempotency_key. |
| production_batch_cancel | Removal or reversal | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| production_batch_correct | Creation or posting | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| production_batch_create | Creation or posting | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| production_recipe_create | Creation or posting | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| production_recipe_replace | Replacement | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| purchase_direct_receive | Creation or posting | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| purchase_expense_attachment_add | Creation or posting | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| purchase_expense_create | Creation or posting | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| purchase_expense_mark_paid | Update | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| purchase_material_create | Creation or posting | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| purchase_material_initialize | Creation or posting | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| purchase_material_update | Update | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| purchase_material_value | Update | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| purchase_order_cancel | Removal or reversal | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| purchase_order_close_remainder | Update | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| purchase_order_create_draft | Creation or posting | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| purchase_order_dispatch | External action | Check delivery status first. Never resend an uncertain handoff. |
| purchase_order_mark_sent | Update | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| purchase_order_receive | Creation or posting | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| purchase_order_reopen_remainder | Update | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| purchase_order_replace_draft | Replacement | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| purchase_reminder_send | External action | Check delivery status first. Never resend an uncertain handoff. |
| stock_receipt_cancel | Removal or reversal | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| stock_receipt_correct | Creation or posting | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| stock_receive | Creation or posting | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| supplier_archive | Removal or reversal | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| supplier_create | Creation or posting | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| supplier_restore | Update | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| supplier_update | Update | Check outcome. Only retry identical arguments with the same idempotencyKey. |
| timeline_archive_event | Removal or reversal | Read event and expected_version. Review again if changed. |
| timeline_archive_group | Removal or reversal | Read current state first. No automatic replay. |
| timeline_create_event | Creation or posting | Reconcile by idempotency_key or the integration_id and external_id pair. |
| timeline_create_group | Creation or posting | Read current state first. No automatic replay. |
| timeline_restore_event | Update | Read event and expected_version. Review again if changed. |
| timeline_update_event | Update | Read event and expected_version. Review again if changed. |
| timeline_update_group | Update | Read current state first. No automatic replay. |
| variation_add | Creation or posting | Read current state first. No automatic replay. |
| variation_choice_add | Creation or posting | Read current state first. No automatic replay. |
| variation_choice_delete | Removal or reversal | Read current state first. No automatic replay. |
| variation_choice_edit | Update | Read current state first. No automatic replay. |
| variation_delete | Removal or reversal | Read current state first. No automatic replay. |
| variation_edit | Update | Read current state first. No automatic replay. |
| vat_add | Creation or posting | Read current state first. No automatic replay. |
| vat_delete | Removal or reversal | Read current state first. No automatic replay. |
| vat_edit | Update | Read current state first. No automatic replay. |
| partner_create_draft_order | Creation or posting | Check outcome. Only retry identical arguments with the same idempotency_key. |
| partner_subscribe_order_webhooks | External action | Read current state first. No automatic replay. |
| partner_unsubscribe_order_webhooks | External action | Read current state first. No automatic replay. |

## Operating limits

The hosted merchant and partner endpoints share a per-process budget. Eight requests are available for discovery, eight for product, order, account and operation lookups named in requestBudget.ts, and 24 for all other requests including batches. An exhausted pool returns HTTP 429 and Retry-After in seconds. Use the same arguments on a subsequent request and follow the table for writes. This is separate from any reverse proxy limits.

Subscribe to the Node diagnostics channel `kash.mcp.http` for the opaque X-Request-Id, profile, lane, active count, HTTP status, elapsedMs and introspectionMs when available. Timings cover handling after body parsing. HTTP 200 can still carry an MCP tool failure. The channel excludes request bodies, tokens, arguments, shop identifiers and business results.

JSON and text reads allow up to 8 MiB after decompression, 64 KiB for introspection and 2 MiB per paged reference response. Use smaller filters or an asynchronous export when a response exceeds its budget. For a partial list, pass nextCursor as cursor with identical filters. A legacy snapshot is fetched again and checked for changes on each page. It returns up to 1,000 records. Order lists follow the Kash cursor. Partner reference lists combine up to five pages, stopping earlier when the byte threshold is reached. The text preview may be shorter than structuredContent.

The HTTP image runs as node. GET /healthz checks local configuration, without calling the issuer. Provide the service token at runtime. Allow more than 20 seconds to drain HTTP connections during shutdown. Use node --test tests/docker-smoke.mjs on a Docker host to verify both images.
