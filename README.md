# 🧾 Kash MCP Server

[Rebuild and verify all five hosted catalogues](doc/release-catalogues.md) · [Kash Essentiel](doc/kash-essentiel.md)

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)
[![Live Demo](https://img.shields.io/badge/Demo-online-brightgreen.svg)](https://mcp.kash.click)
[![GitHub Stars](https://img.shields.io/github/stars/paracetamol951/caisse-enregistreuse-mcp-server?style=social)](https://github.com/paracetamol951/caisse-enregistreuse-mcp-server/stargazers)
[![npm](https://img.shields.io/npm/v/caisse-enregistreuse-mcp-server)](https://www.npmjs.com/package/caisse-enregistreuse-mcp-server)
[![smithery badge](https://smithery.ai/badge/paracetamol951/kash)](https://smithery.ai/servers/paracetamol951/kash)

Use the official [Kash](https://kash.click) [Model Context Protocol](https://modelcontextprotocol.io) server to **run a shop**, **integrate a partner application** or **shop as a customer**. Start with the role you want your assistant to act in.

## Choose a connection

Copy the **full URL** for your role into your MCP client. [mcp.kash.click](https://mcp.kash.click/) is the connection chooser. Each URL below has its own tools and authorization.

| Role and task | Hosted MCP URL | Access | Tools in this build |
| --- | --- | --- | --- |
| [Merchant · Manage my business](#merchant-connection) | `https://mcp.kash.click/mcp` | Merchant OAuth for one shop | 198, including the hosted mailbox and five read-only analyses |
| [Kash Essentiel](doc/kash-essentiel.md) | `https://mcp-essentiel.kash.click/mcp` | Merchant OAuth, read only | 17 tools, including 9 dashboard views |
| [Kash Nearby](doc/buyer-mcp.md#kash-nearby) | `https://nearby.kash.click/mcp` | Public, selected shops and physical goods by town | 5 public tools |
| [Partner · Connect my application](#partner-application-tools) | `https://mcp.kash.click/mcp/partner` | Registered partner app with merchant consent and token exchange | 10 tools for the application’s shop and environment |
| [Shopper · Find a shop or prepare a cart](#buyer-service) | `https://mcp.kash.click/mcp/buyer` | Public browsing in France, with optional shopper OAuth at participating shops | 5 public tools, 13 in total with the pilot enabled |

### First read-only request

After connecting, try one of these prompts. The JSON is the `params` object for MCP `tools/call`. In a chat client, use the prompt alone.

| Role | Example prompt | `tools/call` parameters |
| --- | --- | --- |
| Merchant | Which shop am I connected to, what currency does it use and what can I do? | `{"name":"shop_get_capabilities","arguments":{}}` |
| Partner developer | Show five products and their IDs in my TEST shop. | `{"name":"partner_list_products","arguments":{"limit":5}}` |
| Shopper | Which shopping features are enabled on this server? | `{"name":"buyer_get_capabilities","arguments":{}}` |

Use `tools/list` to check the connected server’s actual tools and input schemas. A listed tool can still require consent. Keep OAuth tokens, API keys, passwords and browser sign-in codes out of prompts and tool arguments. Confirm the exact change before any write.

[Run the HTTP services](#self-hosted-http) · [OAuth discovery](#-api-endpoints) · [Local checks](#verify-a-checkout) · [Kash setup guides](https://kash.click/cash-register-software/mcp/)

## Merchant connection

Use `/mcp` for staff managing stock, orders, payments, customers and reports. Follow the [merchant guide](https://kash.click/cash-register-software/mcp/#mcp-access) to sign in as a shop administrator, select the shop and approve the permissions you need. Start with `shop_get_capabilities` to check the shop, business day and available actions.

- **Hosted OAuth** provides the tools marked “Both” or “OAuth” in the [merchant tool catalog](#-available-tools), plus the managed tools listed below it. Shop settings, VAT rates and payment methods are read-only on this connection. See [permissions and client setup](#merchant-oauth).
- **Local STDIO** offers 45 base tools, plus 155 additional tools when a managed key is configured in `KASH_PARTNER_API_KEY`. This key belongs to the merchant. In base STDIO, check the shop with `account_show_infos` after signing in. See [merchant STDIO setup](#merchant-stdio).

Try “Which products are running low, and which of them are already on a supplier order?” For more ideas, see [merchant examples](#merchant-examples).

## Partner application tools

Use `/mcp/partner` when you build software that acts with a merchant’s permission. A booking app can submit an open draft and follow its status. The merchant validates the order and takes payment. Each connection belongs to one app, shop and environment.

1. [Register your application](https://kash.click/cash-register-software/partnerAppPublisher/) and start in **TEST**. Follow the [partner OAuth flow](https://kash.click/cash-register-software/api_partner_oauth/) with PKCE S256. Request `catalog.read` for the first example.
2. Check `environment`, `shop_id` and `scope` on the HTTP token response. Choose the [hosted exchange](#partner-token-exchange) or [partner STDIO](#partner-stdio) below. The connection supplies the shop ID. Leave it out of tool arguments.
3. Call `partner_list_products`. To create and track drafts, include both `orders.drafts.create` and `orders.drafts.read` in the grant. Use the [partner guide with ten examples](https://kash.click/cash-register-software/mcp_partner/) to test creation and recovery before moving to production.

### Partner token exchange

Your backend sends a `POST` to `https://kash.click/oauth/partner/token` in TEST or `https://kash.click/oauth/partner/production/token` in production. Authenticate with the registered application's `client_secret_basic` credentials and send these fields as `application/x-www-form-urlencoded`.

| Field | Value |
|---|---|
| `grant_type` | `urn:ietf:params:oauth:grant-type:token-exchange` |
| `subject_token_type` | `urn:ietf:params:oauth:token-type:access_token` |
| `subject_token` | Current access token for the partner HTTP API |
| `resource` | `https://mcp.kash.click/mcp/partner` |
| `scope` | Optional space-separated subset of the source token's permissions |

Present the returned MCP access token as a Bearer token on `https://mcp.kash.click/mcp/partner`. The exchange issues no refresh token. Repeat it after renewing the HTTP token. The hosted token expires no later than its source, and revoking the connection immediately invalidates it. Both transports see the same orders, cursors and webhook subscriptions for that connection. Hosted setup requires the Kash OAuth token exchange migration on the PHP service. For a self-hosted deployment, use the configured MCP resource followed by `/partner`.

### Partner STDIO

Give a dedicated process `KASH_PARTNER_OAUTH_ACCESS_TOKEN` and `KASH_PARTNER_OAUTH_SHOP_ID` from the same **HTTP** token response. Start `node build/cli.js` from a [built checkout](#install-from-source) with a private environment. Setting either variable selects partner mode and requires both. Restart after renewing the HTTP token. For a custom issuer, set `KASH_PARTNER_OAUTH_ISSUER` to its Kash HTTPS origin.

### Partner permissions and recovery

| MCP tool | HTTP operation under `/api/partner/v1` | OAuth permission |
|---|---|---|
| `partner_list_products` | `GET /products` | `catalog.read` |
| `partner_get_sales_summary` | `GET /reports/sales-summary` | `sales.summary.read` |
| `partner_create_draft_order` | `POST /orders/drafts` | `orders.drafts.create` |
| `partner_list_draft_orders` | `GET /orders/drafts` | `orders.drafts.read` |
| `partner_get_draft_order` | `GET /orders/drafts/{id}` | `orders.drafts.read` |
| `partner_find_draft_order` | `GET /orders/drafts/by-external-reference` | `orders.drafts.read` |
| `partner_list_draft_order_changes` | `GET /orders/drafts/changes` | `orders.drafts.read` |
| `partner_list_order_webhook_subscriptions` | `GET /webhook-subscriptions` | `orders.drafts.events.subscribe` |
| `partner_subscribe_order_webhooks` | `POST /webhook-subscriptions` | `orders.drafts.events.subscribe` |
| `partner_unsubscribe_order_webhooks` | `DELETE /webhook-subscriptions/{id}` | `orders.drafts.events.subscribe` |

- **Sales.** The merchant chooses the reporting period at consent. The share expires ten minutes later.
- **Drafts.** If the connection drops, ask “Find RESA-450 by external reference and show its status without creating another draft.” Use `partner_find_draft_order` first. For a retry, keep the same `idempotency_key`, `external_id` and lines. A replay returns `replayed: true`. If the outcome remains uncertain, check with the merchant before trying another reference.
- **Synchronization.** Read the changes journal without a cursor before listing orders. Resume from that checkpoint and save `pagination.next_cursor` after processing each page. On `cursor_expired`, take a new checkpoint and reread the list. Tool errors can carry a code under `_meta["kash.click/error"].code`.
- **Webhooks.** Request the subscription permission separately. Set `confirm: true` only after approval of the destination or subscription to disable. Retrieve the signing secret from the HTTP API by posting the same URL from your backend. TEST deliveries appear in **Test mode → Simulated messages**.

## Buyer service

Use `/mcp/buyer` to shop with a participating merchant in France. Anyone can browse the public directory and catalogs without an account. The optional [ChatGPT shopper pilot](https://kash.click/cash-register-software/mcp_buyer/) adds access to personal online orders and takeaway carts.

| Access | MCP tools | What to check |
| --- | --- | --- |
| Public | `buyer_get_capabilities` | Read `structuredContent.features` to see which tools this deployment enables. |
| Public | `search_shops`, `get_shop` | Find a shop and follow its public `shop_id` to its profile, online ordering hours and storefront link. |
| Public | `get_shop_catalog`, `get_shop_product` | Compare products, prices and options. A hidden price is unknown. |
| Shopper OAuth | `buyer_get_connection` | Verify the authorized shop, granted permissions, expiry and link to manage access. |
| `buyer.orders.read` | `list_my_orders`, `get_my_order` | Read this shopper’s online orders at that shop. Use the returned `order_ref` for details. |
| `buyer.cart.prepare` | `prepare_cart`, `get_cart`, `update_cart`, `get_checkout_link` | Prepare and review a private takeaway cart, then continue on the shop website. |
| Both shopper permissions | `reorder_to_cart` | Rebuild a cart from a past order. Review unavailable items, changed prices and options. |

### Try the shopper journey

1. **Browse anonymously.** Ask “Find three shops in Lyon taking takeaway orders now and show their online stores.” For a direct call, use `{"name":"search_shops","arguments":{"city":"Lyon","service":"emporter","open_now":true,"limit":3}}`. Hours refer to online ordering in local time. A distance can be based on the town center.
2. **Connect one shop.** For personal actions, sign in through the Kash window with Google when offered or an email code. Link the customer account if prompted, then approve the selected actions. The pilot accepts ChatGPT’s registered client identity. Shops stay separate even when they share the same customer email. Reconnect to change shops. An optional `shop_id` on a private tool only checks the expected shop.
3. **Review the cart.** Ask “Rebuild my last order as a takeaway cart and show me what changed.” Reuse the same `request_id` if creation was interrupted. Read the latest cart before an update, which replaces all lines. A cart expires within 24 hours of its last change.
4. **Continue on the storefront.** On request, use the reviewed `cart_ref` and `version` to obtain a single-use link valid for up to 15 minutes. Give the shopper the complete `checkout_url`, including its fragment, and the expiry time. Keep the link private and let the shopper open it, sign in and confirm the import. The shopper places the order and pays on the storefront. No buyer tool submits orders, reserves stock or processes payments.

See [buyer service configuration, cache and isolation tests](doc/buyer-mcp.md) for running the separate HTTP process. The buyer service has no STDIO entry point.

## Find the right tool

All three connections publish a **built-in task guide**. Use `resources/list` to discover the pages or call `resources/read` with `{"uri":"kash://guide/start"}`. Open only the topic you need. The same start URI returns a different index on each connection. Keep any local copies separate by connection and refresh them when reconnecting.

The guides contain static instructions and example requests. Reading them without credentials requires no shop data. A guide describes registered tools, while the connected user’s permissions determine which calls can succeed. Check the live schema before acting. Clients without resource support can use the [agent guide](SKILL.md) and the [merchant](#-available-tools), [partner](#partner-permissions-and-recovery) or [shopper](#buyer-service) tables.

| I need to… | Read on an eligible connection | Decision |
| --- | --- | --- |
| Receive a delivery | `kash://guide/receiving` | [Use the supplier order when one exists](doc/purchases.md). For a direct receipt, choose one posting route. |
| Plan restocking | `kash://guide/inventory` | [Compare stock and thresholds](doc/inventory.md) and review expected deliveries before ordering. |
| Save or validate a sale | `kash://guide/sales` | [Save the quote or open order](doc/merchant-writes.md), then [validate](doc/sales-lifecycle.md) only if requested. |
| Explain a balance | `kash://guide/payments` | [Reconcile invoices, payments and credits](doc/merchant-reads.md#explain-a-balance) before recording a payment. |
| Plan an event or book a customer | `kash://guide/timeline` or `kash://guide/agenda` | [Activity events](doc/timeline.md) annotate the timeline. [Appointments](doc/agenda.md) book a slot and create a linked order. |
| Integrate as a publisher | `kash://guide/application`, `kash://guide/drafts` or `kash://guide/webhooks` | [Check consent and the shop](#partner-application-tools) before submitting or reconciling a draft. |
| Find shops or products | `kash://guide/shops` or `kash://guide/catalog` | Start with `buyer_get_capabilities`. Public browsing requires no sign-in. |
| Review my orders or prepare a cart | `kash://guide/connection`, `kash://guide/orders`, `kash://guide/cart` or `kash://guide/checkout` | These topics appear only with the [shopper pilot](#buyer-service). Verify consent with `buyer_get_connection` before using personal tools. |

For the HTTP API, browse the [operation index](https://kash.click/api-index.json). The [API catalog](https://kash.click/api-catalog.json) contains discovery links. An HTTP operation may have a different name or availability in MCP.

The packaged `manifest.template.json` is a historical template for legacy integrations. Refer to [OAuth discovery](#-api-endpoints) and the connected server’s `tools/list` for current integrations.

## Merchant examples

[![Kash MCP](./ChatGPT-MCP.png)](https://www.youtube.com/watch?v=PpkrUfEy4ns)

Try these requests with a connected merchant account.

```
"Record a sale of 2 coffees and 1 croissant at table 84"
"Show me this week's revenue report"
"Add a new item called Summer Tart at €4.50 in the Pastries department"
"Who are my best customers this month?"
"Check the connected shop and show which invoices are overdue"
"Explain this customer’s March balance using invoices, payments and credit notes"
"Break down March sales by channel and check VAT by rate"
"Show the available documents for order 100 and download the quote"
"Show the remaining quantities on supplier order 18 before I receive it"
"Preview the material requirements for this production batch"
"Find December market events on the activity timeline"
"Show open slots for a haircut next Thursday without booking one"
"Record the card payment for order #1042"
"Add a Large size option to the Size variation"
```

### 🧾 Sales & Orders
- **Record sales** with catalog items, department lines, or free lines
- **Edit orders** — add items, assign a client, record payments, validate as invoice
- **List orders** by date range, validated or unvalidated, filtered by delivery method
- **Get order details** — full breakdown of items, client, payments and totals
- **Find an invoice** with `order_list` and request its lines, taxes, discounts, customer, balance and documents together with `order_get`.
- **Check VAT and sales groups** with `report_vat` and `report_sales_breakdown`. Both dates are inclusive.
- **Get an order PDF** with `order_document_list` and `order_document_download`. The hosted merchant connection returns a private link to open in Kash for up to 10 minutes. The local managed-key connection can return the PDF. See [permissions, supported documents and download limits](doc/detailed-reads.md).
- **Review collection status** with `payment_list`, `receivable_list` and `customer_statement`. See [how to explain a balance](doc/merchant-reads.md#explain-a-balance).

#### Versioned orders and payments

Use `calculate_cart` and `order_create_json` to prepare and save a catalog quote or open order. Edit selected lines with `order_update`. For payments already received, inspect `order_payment_preview` and confirm the exact amounts and remaining balance before `order_payment_record`. These tools never contact a bank or terminal. See [JSON writes](doc/merchant-writes.md) for permissions, examples and retry rules.

Use `order_transition` to validate an eligible quote or manage preparation. To keep a quote open, record an advance already received with `order_advance_record`. For a return, check `order_return_list` and `order_return_preview` before issuing a credit note with `order_return_create`. See [order actions, advances and returns](doc/sales-lifecycle.md) for all eight tools, including draft removal and payment details.

#### Preparation and delivery

Use `preparation_station_list` and `preparation_order_list` to identify a pending line. Confirm its stock effects before calling `order_line_preparation_update`. Review the handoff with `order_fulfillment_get` and obtain approval for the new fee and total before changing the schedule. Use `courier_list`, `delivery_list` and `delivery_transition` to manage physical delivery. Completing delivery leaves payments unchanged. See [Preparation and delivery](doc/operations.md).

Check online ordering with `webshop_status_get` and `webshop_opening_hours_get`. Compare available handoff slots and delivery fees, then review the [cart quote](doc/cart-quotes.md). For shipping orders, inspect remaining quantities and confirm all parcel contents before replacing them. See [Webshop and shipping](doc/webshop.md).

#### Hosted merchant write retries

Save a UUID before the first call. For `client_delete` and the five `mailbox.write` tools, send it as `idempotencyKey`. For group changes and editing, archiving or restoring timeline events, use `idempotency_key` (16–128 ASCII letters, digits, dot, underscore, hyphen or tilde). Keep the original arguments and version after a timeout. Check the current state separately. The [recovery guide](doc/mcp-recovery.md) covers other tools, including review requests.

Roll out the PHP bridge with the existing `partner_merchant_writes` table and the hosted merchant process together. Refresh tool discovery. An unfinished worker reservation blocks a retry pending verification. STDIO and regular API clients retain their original contracts.

#### Preparing quotes, issuing invoices and recording payments

`order_create` and `order_edit` require a client-generated `idempotencyKey` in both STDIO and OAuth. This is a change to the STDIO contract. Use a UUID or a 16–128 character key made of letters, digits, `.`, `_`, `~` or `-`. Save the key and arguments before calling the tool. After a timeout, retry with the same key and arguments in the same shop and transport. For OAuth, use the same OAuth client and Kash profile. Use a distinct key for each operation, including each separate payment on an existing order.

**Hosted merchant OAuth.** `order_create` and `order_edit` handle unpaid drafts only. Omit `payment` on creation or use `0` or `-2`. Editing requires `0` or `-2`. Invoice requests, payment methods and `paymentAmount` are rejected before writing. If a financial request timed out before this change, check the order and payments in Kash before taking any other action.

Use only `idClient` to attach an existing customer. Inline `client` details can create a customer or update a match by phone or email. They require `customers.write` and [separate confirmation](doc/merchant-writes.md#customers-on-hosted-quotes). With an email address, confirm the possible welcome message as well.

For eligible catalog orders use `order_create_json` and `order_update`. Review the current lines and total before confirming `order_transition` to validate an invoice. For money already received, run `order_payment_preview` then confirm the same register, amounts and methods with `order_payment_record`. If Kash requires a dedicated workflow, finish the existing order at the register. Never recreate the sale as a workaround.

**Local STDIO with an API key.** `order_create` saves an unpaid quote when `payment` is omitted or `0`. For `order_edit`, use `-2` for a pending quote, `-1` to validate an unpaid invoice, or `0` to edit without collecting. A positive ID from `data_list_payments_modes` records a payment. Set `paymentAmount` to the amount actually collected for a partial payment, such as `"12.50"`. Omission with a positive mode uses the worker's default amount. An explicit zero with a positive mode is rejected by both tools.

**Hosted merchant OAuth.** For an eligible unpaid draft, read `order_get` with `include: ["lines"]` and review the lines, total and stock effects with the merchant. Use `order_line_remove` with the remaining total. To discard the entire draft, obtain separate approval and use `order_draft_discard` with the current total. Both operations require `expected_version`, `expected_total`, `confirm`, `confirm_stock` and a stable `idempotency_key`. A removal within `order_update` rejects the whole request. Read the updated draft before making further changes.

Handle unsupported drafts and full cancellation of a validated sale in the Kash register. A return with a credit note is a different operation. Never use a return to retry a cancellation.

**Local STDIO with an API key.** Use `order_cancel_validated` after the user confirms cancellation of the exact sale shown by `order_detail`. Send its `orderID`, `confirm: true`, a stable `idempotencyKey` and an open `idcaisse` if Kash requires one. The result gives the original and linked credit note IDs, the credit note number, the signed invoice total and the payments reversed in Kash. Terminal and provider refunds use the cash-register workflow.

The tools return `orderID` when Kash provides it and `replayed: true` when the PHP journal returns a saved result. Failures set `isError` and provide a structured `code` for the recovery cases below.

| Code | Recovery |
| --- | --- |
| `idempotency_conflict` | The key is tied to different parameters. Check the original operation before proceeding. |
| `idempotency_unresolved` | The original operation may still be running or need review. Check the order and its payments. Any retry must use the same key and arguments. |
| `idempotency_unavailable` | Kash reports that this attempt never started. Retry with the same key and arguments. |
| `validation_failed` | Check the sale arguments and selected resources. If an earlier attempt timed out, review its status before changing the submission. |
| `network_outcome_unknown` or `unexpected_response` | The sale outcome is uncertain. Retry only with the same key and arguments, and verify the order and its payments before a new operation. |

### 📊 Reports
- **Sales report** — HTML summary for any period: a specific day, month, or full year (defaults to yesterday)

### 📦 Catalog Management
- **Products** can be created, updated and archived after confirmation. Use `product_dependencies` to check blockers and get the current version for an edit or archive.
- **Find products and check stock levels** with [`product_list`, `plu_get` and `inventory_balances`](doc/inventory.md).
- **Departments and department groups** are read-only on merchant OAuth. Manage them in Kash.click.
- **VAT rates** can be listed in both modes. Adding, editing and deleting rates requires STDIO or the Kash.click interface.
- **Variations** and their choices are read-only on merchant OAuth. Use Kash.click to change them or their price differences.

### 👥 Customer Management (CRM)
- Hosted `client_delete` requires `confirm: true` after the merchant confirms irreversible anonymization of the exact customer. The internal ID and accounting records remain.
- Check potential matches with `customer_list` by name, email, phone, SIRET, barcode or customer group. Confirm the customer and addresses with `customer_get`.
- Use [`customer_create` and `customer_update`](doc/merchant-writes.md#customers) to save a contact or change specific fields with version checks.
- On merchant OAuth, [`client_add` and `client_edit`](doc/merchant-writes.md#basic-contacts-on-merchant-oauth) accept only a family or business name, given name, email and phone. Creating a contact with an email requires confirmation of a possible welcome email. Edits require `confirm: true` after approval of the exact customer and changes. The broader contact form remains available over API-key STDIO.
- On merchant OAuth, [`export_sales_async`](doc/async-operations.md#export-sales) requires `confirm: true` after the merchant approves the shop, dates and optional cashbox. The managed-key STDIO call keeps its existing arguments.

## 🛠 Available tools

### Merchant tools by connection

Merchant OAuth can read shop settings, VAT rates and payment methods. Make changes to these definitions in Kash.click. Existing rates and methods remain available for products and sales.

“Both” means merchant OAuth and base STDIO. In STDIO, authenticated calls in this table generally use the `APIKEY` session. The courier alias `data_list_delivery_men` requires a managed key in STDIO and prefers `KASH_PARTNER_API_KEY` over `APIKEY`. It returns JSON with string fields. OAuth also supports its CSV and HTML exports. Use `courier_list` for numeric courier IDs and `data_list_delivery_methods` for handoff methods in OAuth.

| Category | Tools | Connection |
| --- | --- | --- |
| Account settings | `account_show_infos` | Both |
| Edit account settings | `account_edit` | STDIO |
| Sales | `order_create`, `order_edit`, `order_detail`, `data_list_orders`, `data_list_pending_orders` | Both |
| Legacy draft deletion and sale cancellation | `order_delete_draft`, `order_remove_draft_line`, `order_cancel_validated` | STDIO |
| Reports | `report_get` | Both |
| Products | `data_list_products` | Both |
| Legacy product writes | `plu_add`, `plu_edit`, `plu_delete` | STDIO |
| Departments | `data_list_departments`, `data_list_department_groups` | Both |
| Legacy department writes | `dept_add`, `dept_edit`, `dept_delete` | STDIO |
| VAT | `data_list_vats` | Both |
| Manage VAT rates | `vat_add`, `vat_edit`, `vat_delete` | STDIO |
| Variations and discounts | `data_list_variations`, `data_list_discounts` | Both |
| Customers | `data_list_clients`, `client_add`, `client_edit`, `client_delete` | Both |
| Payment methods | `data_list_payments_modes` | Both |
| Manage payment methods | `payment_mode_add`, `payment_mode_delete` | STDIO |
| Registers, staff and tables | `data_list_cashboxes`, `data_list_users`, `data_list_tables` | Both |
| Couriers and delivery | `data_list_delivery_men`, `data_list_delivery_zones`, `data_list_relay_points` | Both |
| Delivery methods | `data_list_delivery_methods` | OAuth |
| Shop analytics | `business_overview`, `sales_compare`, `product_performance`, `sales_patterns`, `stock_recommendations` | OAuth |
| Mailbox reads | `mailbox_get`, `mailbox_list_messages`, `mailbox_get_message`, `mailbox_list_replies`, `mailbox_open_attachment`, `mailbox_list_folders` | OAuth |
| Mailbox changes | `mailbox_update_message`, `mailbox_move_message`, `mailbox_create_folder`, `mailbox_rename_folder`, `mailbox_delete_folder` | OAuth |
| Mailbox approval requests | `mailbox_request_send`, `mailbox_request_reply` | OAuth |
| Account discovery and creation | `account_list`, `account_create` | STDIO |
| Local session and diagnostics | `auth_request_otp`, `auth_login_with_otp`, `auth_logout`, `ping` | STDIO |

### Interactive merchant reports

The hosted merchant endpoint has 121 reads and 77 actions. Nine read tools can display self-contained MCP Apps views. They cover sales over time, comparison, product rankings, stock alerts, daily summaries, product changes, weekdays and hours, VAT, and sales versus payments. Each result also includes text and structured data. The dashboard cannot call tools or access the network. The six-tool pilot keeps its six reads.

For report, order and timeline filters, cash_register_id is the common register identifier. The original filter names are still valid. Two different register IDs in one call are rejected. The end date is inclusive for sales and VAT reports and exclusive for order searches and timelines.

### Additional merchant tools

These tools are registered on `/mcp` and in STDIO with `KASH_PARTNER_API_KEY`. The guides include their names, permissions and examples.

| Task | Tools | Guide |
| --- | ---: | --- |
| Check shop permissions, search customers and sales, review payments and balances | 8 | [Customer and sales reads](doc/merchant-reads.md) |
| Create and update customers and orders, preview and record payments | 6 | [JSON writes](doc/merchant-writes.md) |
| Validate quotes, manage preparation and drafts, inspect payments, record advances and issue credit notes | 8 | [Order actions, advances and returns](doc/sales-lifecycle.md) |
| Check preparation stations, mark one line ready, schedule handoff and coordinate deliveries | 8 | [Preparation and delivery](doc/operations.md) |
| Check the webshop, estimate delivery, find handoff slots and manage parcels | 7 | [Webshop and shipping](doc/webshop.md) |
| Review VAT and sales by group, list and download order PDFs | 4 | [Detailed reports and order documents](doc/detailed-reads.md) |
| Find products, check stock levels, alerts and expected deliveries | 3 | [Catalog and inventory](doc/inventory.md) |
| List units, read options and dependencies, create, update and archive products | 6 | [Product management](doc/product-writes.md) |
| Preview, submit and track a sales document email | 3 | [Emailing sales documents](doc/document-dispatches.md) |
| Add stock without a purchase order | 1 | [`stock_receive`](#product-lookup-and-supplier-deliveries) |
| Manage suppliers, orders, receipts, materials, expenses, production and reminders | 57 | [Purchases](doc/purchases.md) |
| Record events, manage groups and review sales trends | 14 | [Activity timeline](doc/timeline.md) |
| Find services and staff, check available slots, book and manage appointments | 8 | [Agenda](doc/agenda.md) |
| Estimate a cart | 1 | [`calculate_cart`](doc/cart-quotes.md) |
| Check or issue promo codes and personal vouchers | 5 | [Discount vouchers](doc/discount-vouchers.md) |
| Check loyalty accounts, points and gift cards | 6 | [Loyalty and gift cards](doc/loyalty-gift-cards.md) |
| Read sales totals and invoice documents | 2 | [Partner reads](doc/partner-reads.md) |
| Export eight datasets, preview and confirm customer or catalog imports, retrieve results by part | 8 | [Asynchronous operations](doc/async-operations.md) |

For app integrations see [partner tools](#partner-application-tools). For personal orders and carts see [buyer tools](#buyer-service).

## Merchant OAuth

Use a [Kash merchant account](https://kash.click/free-pos-software/) and a client that supports HTTP and OAuth. Add `https://mcp.kash.click/mcp` as the connector URL.

The hosted connector uses the OAuth authorization code flow with PKCE. If you register a client, use its exact callback URL. Sign in on Kash, select an eligible shop and review the permissions before approving. Read and write permissions are independent. To add permissions, reconnect and select all the permissions you want to keep.

Select `sales.read` and `payments.read` for payment history and outstanding invoices. Include `customers.read` for customer statements. A payment read permission does not allow recording a payment.

Hosted mailbox permissions are separate. `mailbox.read` returns the shop mailbox address, counts, IDs, dates and states. Subjects, correspondents, message bodies, folder names, filenames and file bytes stay in Kash. Use `mailbox_get_message` or `mailbox_open_attachment` for a private link valid for at most ten minutes in the merchant's signed-in Kash session. Never fetch, log or forward it. Search terms travel in a request header. `mailbox.write` covers folders and states. Confirm IDs in Kash first. `mailbox.send` prepares a draft from the user's instructions. Check the recipient and text in Kash, then approve or decline there. Check the outcome with the same arguments and request key.

For hosted sales documents, supplier orders and reminders, give the merchant each private `approval_url` from the preview. Recipients, subjects and messages stay in Kash. Only the connected merchant can authorize the exact dispatch there, including any postal charge. The browser decision authorizes one submission by the assistant. It expires within ten minutes. A null link means the action cannot be approved with the current permissions. Never forward a link, approve for the merchant or resend an uncertain delivery.

Each tool’s OAuth metadata lists its base scopes. Additional scopes may apply to particular arguments, such as a raw material line in a delivery. Review or revoke permissions in Kash under **Web Services → Connected apps**.

### Claude.ai

Add a custom web connector in **Customize → Connectors**.

| Field | Value |
|---|---|
| Name | `Kash` |
| MCP Server URL | `https://mcp.kash.click/mcp` |
| Authentication | `OAuth` |
| OAuth client | Claude’s published identity (CIMD) |

Kash offers all merchant permissions. Requested read permissions may be preselected, except for appointments, purchases and the timeline. Select those permissions explicitly, along with any write and send permissions required. To read individual orders and sales reports, select both `sales.read` and `reports.read`.

### ChatGPT

Review the permissions selected for the shop. **Agenda, purchase and timeline permissions start unchecked**, including reads. Select the ones needed for your workflow. Existing settings permissions also grant corresponding timeline access. Reconnect to change a grant.

Create a connector in **Settings → Connectors** with the following options.

| Field | Value |
|---|---|
| Name | `Kash POS` |
| MCP Server URL | `https://mcp.kash.click/mcp` |
| Authentication | `OAuth` |

### Smithery

Available on [smithery.ai](https://smithery.ai/servers/paracetamol951/kash) — search for **Kash**.

## Merchant STDIO

Run the server locally for Claude Desktop or another STDIO client with Node.js 24 or later. Find your managed key and shop ID in **Setup → Web Services**. Keep the two partner OAuth variables unset for merchant tools.

### Quick start via npx

Use your MCP host’s private environment settings. Supply `SHOPID` and either `APIKEY` or `KASH_PARTNER_API_KEY`, or both for the same shop. A managed key provided only as `APIKEY` does not register the additional tools. A key provided only as `KASH_PARTNER_API_KEY` does not authenticate the base tools. Keep keys out of tool arguments, chat and shell history.

```bash
npx caisse-enregistreuse-mcp-server
```

### Claude Desktop configuration

In `claude_desktop_config.json`, use the following configuration if the host passes the private environment variables to its child process. The file is in `%APPDATA%\Claude\` on Windows or `~/Library/Application Support/Claude/` on macOS.

```json
{
  "mcpServers": {
    "kash": {
      "command": "npx",
      "args": ["-y", "caisse-enregistreuse-mcp-server"]
    }
  }
}
```

Another option is to append `--env=/absolute/path/to/private.env` to `args`. Use an access-restricted file outside the repository with one unquoted `NAME=value` per line. Restart the process after changing credentials. If either `KASH_PARTNER_OAUTH_ACCESS_TOKEN` or `KASH_PARTNER_OAUTH_SHOP_ID` is set, the process selects publisher mode and requires both. Leave both unset for merchant tools.

### Install from source

Build once with Node.js 24 or later. The same build supports all three connections.

```bash
git clone https://github.com/paracetamol951/caisse-enregistreuse-mcp-server.git
cd caisse-enregistreuse-mcp-server
npm ci
npm run build
```

For HTTP, follow [the two service start commands](#self-hosted-http). For merchant or partner STDIO, give the CLI the private configuration for that single role.

```bash
node build/cli.js --env=/absolute/path/to/private.env
```

### Local STDIO sessions

For an interactive session without a preconfigured credential, start `node build/stdio.js` directly from a built checkout. The packaged CLI checks its startup credentials first.

1. Call `account_list` with `email` and optionally `accountTitle` to identify the account.
2. Call `auth_request_otp` with `email` and the selected `accountID` if needed. Keep the returned `challengeId`.
3. Supply the same `email`, `challengeId`, one-time `otp` and selected `accountID` to `auth_login_with_otp`.
4. Call `auth_logout` to clear the session. Credentials configured in the environment remain available.

For a new account, `account_create` requires `email` and `accountTitle`. Successful creation initializes the session. This session does not enable tools that require a separate managed key.

### How merchant requests reach Kash

When `APIKEY` contains a managed key, supported JSON directory lists, pending orders, shop settings and HTML reports use `/api/partner/v1`. The corresponding base tools still support historical keys, except for the courier directory. Courier JSON reads use `/api/partner/v1/couriers` with OAuth or a managed key. Explicit CSV and HTML list exports, detailed local product exports, legacy order queries and signed order PDF links use their existing routes.

Several directory tools collect pages for the caller. For `data_list_products` over OAuth, use `limit` from 1 to 50 and copy `nextCursor` into `cursor`. The filtered `product_list` and `inventory_balances` tools, customer and sales reads, preparation and delivery queues, purchases, agenda lists and timeline event searches use `pagination.next_cursor`. For self-hosted upgrades, update the Kash API before updating the MCP server.

### Product lookup and supplier deliveries

On the merchant OAuth connector (`/mcp`), grant `catalog.read` for lookups and both `catalog.read` and `catalog.write` for `stock_receive`. In STDIO, `plu_get` and `stock_receive` require `SHOPID` and a managed `KASH_PARTNER_API_KEY` with these permissions.

For an existing supplier order, use `purchase_order_get`, `purchase_order_receipt_preview` and `purchase_order_receive` to update both stock and the remaining quantities. After the merchant confirms the preview, include `confirmed: true` on hosted posting. Never also call `stock_receive` for that delivery. See [Purchases](doc/purchases.md) for the 57 purchasing tools, permissions and examples. Review stock before recording a batch. Sending an order or reminder requires a preview, explicit approval and `purchase_orders.send`.

The OAuth tool `data_list_products` returns the product ID, title and selling price, plus `barcode`, `stock` and `buyingPrice` when available. Both OAuth and STDIO JSON lists include the department (`deptID`, `deptName`) and stock settings when supported. Use `stockThreshold` for the effective threshold and `stockThresholdSource` to distinguish `product`, `default` or null for untracked stock. The list’s `stockAlert` contains only the product override. STDIO retains the original export columns.

To find tracked products at or below their threshold in one department, call `inventory_balances` with `{"departmentID":7,"atOrBelowThreshold":true}`. This includes equality and out-of-stock products. For a filtered catalog with barcodes and the same threshold rules, see the [product_list example](doc/inventory.md#find-products-at-or-below-their-threshold).

Use `plu_get` with one identifier, for example `{"id":1234}`, `{"barcode":"0001234"}` or `{"internalReference":"A-0007"}`. Preserve leading zeroes. If several products share a code, verify the product ID before continuing.

Use [`product_list`](doc/inventory.md) for a filtered search and select `buying_price` only with `purchase_costs.read` and an eligible shop. Use `inventory_balances` for current stock. With `includeExpected: true`, keep the quantities still on order separate from the stock on hand.

For a delivery without a Kash purchase order, use [`purchase_direct_receive`](doc/purchases.md#raw-materials-and-mixed-orders) for materials or non-stock lines. For a simple delivery of articles, enable article stock tracking and direct receipts in Purchases. Call `stock_receive` with the product IDs and the quantities delivered in each product’s stock unit.

On hosted merchant OAuth, review the exact products, units, quantities and costs with the merchant before setting `confirmed` to true. For managed STDIO, omit this field on `stock_receive` and `purchase_order_receive`.

```json
{
  "confirmed": true,
  "supplier": "Example supplier",
  "idempotencyKey": "delivery-20261216-01",
  "items": [
    { "productID": "1234", "quantity": 24, "unitBuyingPriceHT": "1.25" },
    { "productID": "5678", "quantity": "1.25" }
  ]
}
```

Send 1–500 distinct products and keep the HTTP request body within 64 KiB. Each positive quantity can have up to five decimal places, with a maximum of 999999999. Pieces (`unitID` 53) require whole numbers. A null stock means tracking is disabled for the shop. A stock of -1 indicates an untracked product. The first receipt starts tracking it from zero.

The first line records a pre-tax cost of 1.25 per stock unit, or 30.00 for 24 units. The second line adds stock only. A price requires `purchase_costs.write`, an eligible shop with purchase prices enabled and a known currency. Hosted receipts leave the product buying price unchanged. To change it, review the current product version and confirm a separate `product_update`. See [priced receipts](doc/purchases.md#record-a-product-price-on-a-direct-delivery) for pack quantities and detailed permissions.

Kash records the delivery in Purchases and returns `data.receiptID` and each product’s `previousStock`, `added` and `newStock`. Read the receipt with `stock_receipt_get` if authorized to check cost details. For a physical inventory count, use Kash.click. In local STDIO the `stock` field of `plu_edit` sets an absolute total and can overwrite an intervening sale.

Use a unique `idempotencyKey` per delivery. After a timeout, retry with the **same key and arguments**. A saved result returns `replayed: true`. If Kash reports `idempotency_conflict`, check the original receipt before continuing.

## Self-hosted HTTP

This project runs **two independent HTTP processes**. From the [source checkout](#install-from-source), run `npm ci` and `npm run build` with Node.js 24 or later. Start each service in its own environment. The hosted MCP URLs above are for clients. The ports below are for local services behind your HTTPS proxy.

| Service | Start command | Default port | MCP routes |
| --- | --- | --- | --- |
| Merchant and partner | `npm run start:http` | `PORT=8787` | `/mcp`, `/mcp/partner` |
| Shopper | `npm run start:buyer` | `MCP_BUYER_PORT=8788` | `/mcp/buyer` |

### Merchant and partner process

Enable OAuth on the Kash PHP issuer, register the client and apply the relevant migrations, including the partner token exchange for hosted applications. Keep service credentials on the server.

When upgrading the hosted merchant connection, restart the updated Node service before applying the PHP receipt checks. Preserve `X-Kash-Mcp-Confirmed` between the authenticated connector and the Kash API. The connector sets it to the validated receipt action name. Never set it at the proxy or copy it from a public client. Refresh the MCP tool list after the upgrade. A client confirmation flag is not an independent approval in Kash.

Deploy both parts of the dispatch checks together. Mixed versions reject hosted sends until both are updated. The existing `mcp_mailbox_approvals` table, OAuth encryption key and `/oauth/mailbox/approve` route are reused. Start a fresh preview after the upgrade. Managed-key STDIO and ordinary API clients keep their existing approval flows.

| Variable | Purpose |
| --- | --- |
| `MCP_KASH_OAUTH_ISSUER` | HTTPS origin of the Kash issuer, without a path. Defaults to `https://kash.click`. |
| `MCP_KASH_MERCHANT_CATALOG` | Default `full`. Use `claude` only on a separate English merchant instance (`MCP_LANG=en`) without an import trial. The [compact catalogue](doc/release-catalogues.md#catalogue-claude) preserves all 198 tools and their access checks. |
| `MCP_KASH_OAUTH_RESOURCE` | Public HTTPS URL with the exact path `/mcp`, by default `https://mcp.kash.click/mcp`. The publisher URL is derived by appending `/partner`. |
| `MCP_KASH_OAUTH_SERVICE_TOKEN` | Private service credential shared with the issuer. Without it MCP calls return HTTP 503. Keep it on the server. |
| `MCP_KASH_OAUTH_ALLOWED_ORIGINS` | Optional comma-separated list of additional trusted browser origins. The resource origin is already allowed. |

The merchant and partner endpoints accept JSON requests of up to 1,536 KiB including the JSON-RPC envelope. Individual Kash API methods can impose smaller limits. Use `tools/list` after connecting to verify the server build. A call to an authorized read tool checks the connection to the issuer.

#### Merchant and partner tool discovery

This process builds the static public tool list on first use for each profile, supported protocol revision and server language. Concurrent requests share that build. Restart the process after a catalogue change. Discovery with a cursor and mixed legacy batches bypass this cache. OAuth grants, shop data and JSON-RPC request IDs stay local to each request. The server still checks every supplied bearer token.

Clients can send `Accept-Encoding: gzip` to compress successful standalone JSON tool lists. Keep `Vary: Accept-Encoding` and `Cache-Control: no-store` at the reverse proxy. Forward the encoding once and skip any further compression of responses carrying `Content-Encoding`. This optimisation does not compress tool results or event streams.

### Buyer process

The default public listener is `http://127.0.0.1:8788/mcp/buyer`. It accepts anonymous requests up to 32 KiB. It ignores the merchant’s `.env` and refuses to start with inherited merchant or partner credentials. Keep this process in a separate environment.

| Setting | Purpose |
| --- | --- |
| `MCP_BUYER_HOST`, `MCP_BUYER_PORT` | Default to `127.0.0.1` and `8788`. Use `0.0.0.0` only within an isolated container network. |
| `MCP_BUYER_DIRECTORY_ORIGIN` | Defaults to `https://caisse.enregistreuse.fr`. Public tools read the cached French directory and catalogs. |
| `MCP_BUYER_NEARBY` | Default `0`. Set `1` only on a dedicated Kash Nearby instance for the [reviewed selection](doc/buyer-mcp.md#kash-nearby). It exposes only `/mcp/nearby` and local health. Keep the [public proxy](ops/openai/README.md) separate from the general buyer and OAuth routes. |
| `MCP_BUYER_OAUTH_ENABLED` | Defaults to `0` for public access. Set to `1` for the private pilot and buyer OAuth discovery. |
| `MCP_BUYER_OAUTH_SERVICE_TOKEN` | Dedicated service credential for the pilot. Configure only its SHA-256 hash in `KASH_CONSUMER_MCP_SERVICE_HASH` on PHP. |

The pilot also needs the PHP buyer identity, OAuth, cart and checkout handoff migrations. Follow the [buyer setup instructions](doc/buyer-mcp.md) before enabling it. Public browsing stays available without a token. The public-only mode rejects the `Authorization` header.

## 📡 API endpoints

Send JSON-RPC requests with `POST` to the [MCP URL for your role](#choose-a-connection). Fetch its protected resource metadata with `GET`.

| MCP route | Protected resource metadata | Authorization server |
| --- | --- | --- |
| `/mcp` | `https://mcp.kash.click/.well-known/oauth-protected-resource/mcp` | [Kash OAuth](https://kash.click/.well-known/oauth-authorization-server) |
| `/mcp/partner` | `https://mcp.kash.click/.well-known/oauth-protected-resource/mcp/partner` | [Kash OAuth](https://kash.click/.well-known/oauth-authorization-server) with [partner token exchange](#partner-token-exchange) |
| `/mcp/buyer` | `https://mcp.kash.click/.well-known/oauth-protected-resource/mcp/buyer` | [Buyer OAuth](https://kash.click/.well-known/oauth-authorization-server/oauth/buyer) with issuer `https://kash.click/oauth/buyer`, only when enabled |

Route the exact paths `/mcp/buyer`, `/mcp/buyer/server-card` and `/.well-known/oauth-protected-resource/mcp/buyer` to the buyer process on port 8788 by default, preserving the paths. Keep the other two routes and their metadata on the merchant process. If the buyer service is unavailable, never fall back to the merchant process.

### Automatic discovery

The [AI catalog](https://mcp.kash.click/.well-known/ai-catalog.json) embeds one [experimental MCP server card](https://github.com/modelcontextprotocol/ext-server-card/blob/main/docs/discovery.md) per audience. The main sites serve the same catalog on [kash.click](https://kash.click/.well-known/ai-catalog.json) and [caisse.enregistreuse.fr](https://caisse.enregistreuse.fr/.well-known/ai-catalog.json). A client can also read a single card by appending `/server-card` to a connection URL.

| Audience | Public GET path | Registry file |
| --- | --- | --- |
| Merchant | `/mcp/server-card` | `server.json` |
| Partner application | `/mcp/partner/server-card` | `server.partner.json` |
| Shopper | `/mcp/buyer/server-card` | `server.buyer.json` |

On the MCP host, forward `/`, `/.well-known/ai-catalog.json`, `/llms.txt`, `/robots.txt` and `/sitemap.xml` to the merchant and partner process (port 8787 by default). These public responses use local metadata. Only the landing page is in that sitemap. Check the selected connection’s `tools/list` for current permissions and pilot availability.

The public addresses in `src/support/mcpDiscovery.ts` describe the hosted Kash.click service. After changing a card or package version, rebuild and check the registry files and the PHP checkout together.

```sh
npm run build
node scripts/sync-mcp-discovery.mjs --site-dir /path/to/Kash.click
```

Append `--write` to refresh those files. In the PHP checkout, regenerate the API index with `node scripts/sync-api-catalog.mjs --write --mcp-dir /path/to/caisse-enregistreuse-mcp-server` and run `php tests/llms_full_test.php` with PHP 8.5. These commands do not publish registry entries. Discovery depends on client support.

### Verify a checkout

The [documentation check](doc/release-catalogues.md#vérification-documentaire) runs with `npm test`, before `npm run release:build` and on pull requests and pushes. Run `npm run docs:check` to check only discovery and documentation. Use `npm run docs:check -- --site-dir /path/to/Kash.click` to also check both languages of the PHP help site and the French exports.

| Command | What it checks |
| --- | --- |
| `npm run build` then `node scripts/tool-inventory.mjs` | Lists merchant OAuth, base and managed merchant STDIO, partner OAuth and partner STDIO using synthetic credentials. Use the buyer tests below for shopper tools. |
| `npm run test:partner` | Exercises the ten partner operations over STDIO with a test API. |
| `npm run test:buyer` | Checks isolation, the public directory and catalogs, buyer OAuth, orders and carts with local fixtures. |
| `npm test` | Builds the project and runs the Node.js test suite, including guide consistency. |

Check `GET /healthz` on each process separately. The merchant process returns 503 when its service credential is missing. A healthy listener alone does not verify shop access. Use the [first read-only request](#first-read-only-request) for the connected role.

To compare compiled versions locally, run `node --expose-gc scripts/benchmark-discovery.mjs build` once per version in separate processes. An alternate build directory must sit next to `build` so it uses the same `locales` directory. The script starts a loopback server and makes no shop requests. Compare `sha256` for the same profile and protocol before interpreting timings. It reports the first request, nine warm reads after two initial requests, three groups of four concurrent reads and five reads offering Gzip. CPU and peak RSS include the local HTTP client. The RSS peak is cumulative over the process lifetime.

## 🌍 Internationalization

Localized tools use `MCP_LANG` or the server locale. The CLI accepts `--lang=fr` or `--lang=en`. Some descriptions, including purchase, agenda and timeline tools, are in English. Tool and argument names stay the same. Language files are in `locales/en/common.json` and `locales/fr/common.json`.

## Demo credentials

Use this demo account for the merchant walkthrough. For app development use a TEST application. Public shopper searches require no credentials.

Login: Demo15
Password : demodemo

## 💻 Compatible clients

Choose a client that supports the transport and authorization flow for the selected role. The following examples concern merchant connections.

| Client | Mode |
|---|---|
| Claude.ai | HTTP / OAuth |
| Claude Desktop | STDIO |
| ChatGPT | HTTP / OAuth |
| n8n | HTTP |
| Flowise / LangChain | HTTP |
| Smithery | HTTP / OAuth |

For the hosted partner connection, the application backend handles token exchange. Private shopper access is limited to the ChatGPT pilot. Other MCP clients can use the public buyer tools over HTTP without a token.

## 🏪 Supported business types

When creating an account in STDIO with `account_create`, use the optional `configType` to pre-load a dataset. The tool schema gives the complete list.

`Bar` · `Bakery` · `Restaurant` · `Fast-food` · `Cafe` · `Coffee-shop` · `Pizzeria` · `Brewery` · `Food-truck` · `Grocery-store` · `Florist` · `Shops` · `Pharmacy` · `Supermarket` · `Clothing-store` · `Ecommerce` · `Services` · `Beauty-institute` · `Coiffeur` · `Market` · `Library` · `Camping` · and more...

## 🔗 Links

- [Kash](https://kash.click) · [Register a merchant account](https://kash.click/free-pos-software/) · [Documentation](https://kash.click/cash-register-software/)
- [Choose an MCP connection](https://kash.click/cash-register-software/mcp/) · [Merchant guide](https://kash.click/cash-register-software/mcp/#mcp-access) · [Partner guide](https://kash.click/cash-register-software/mcp_partner/) · [Shopper guide](https://kash.click/cash-register-software/mcp_buyer/)
- [Purchases and stock](https://kash.click/cash-register-software/api_purchases/) · [Activity timeline](https://kash.click/cash-register-software/api_timeline/)
- [Web services](https://kash.click/cash-register-software/api/) · [Merchant API OpenAPI](https://kash.click/openapi-partner-v1.json) · [Partner OAuth OpenAPI](https://kash.click/openapi-partner-oauth.json)

## 📋 License

© 2025 Net-assembly. [GNU General Public License v3.0](LICENSE)
