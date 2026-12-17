[![smithery badge](https://smithery.ai/badge/paracetamol951/kash)](https://smithery.ai/servers/paracetamol951/kash)

# 🧾 Kash MCP Server

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)
[![Live Demo](https://img.shields.io/badge/Demo-online-brightgreen.svg)](https://mcp.kash.click)
[![GitHub Stars](https://img.shields.io/github/stars/paracetamol951/caisse-enregistreuse-mcp-server?style=social)](https://github.com/paracetamol951/caisse-enregistreuse-mcp-server/stargazers)
[![npm](https://img.shields.io/npm/v/caisse-enregistreuse-mcp-server)](https://www.npmjs.com/package/caisse-enregistreuse-mcp-server)

[![Kash MCP](./ChatGPT-MCP.png)](https://www.youtube.com/watch?v=PpkrUfEy4ns)

**Kash MCP Server** is the official [Model Context Protocol (MCP)](https://modelcontextprotocol.io) server for **[Kash](https://kash.click)** — a free, cloud-based POS, invoicing, CRM and webshop platform trusted by thousands of merchants since 2011.

Connect your Kash account to **Claude, ChatGPT, n8n** or another MCP client. Ask it to review sales, receive supplier deliveries or add events to your activity timeline.

> 🟢 Hosted server: [https://mcp.kash.click](https://mcp.kash.click)  
> 📖 Full documentation: [kash.click/cash-register-software](https://kash.click/cash-register-software/)

---

## ✨ What you can do

Example requests for a connected account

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

---

## Choose a connection

| Connection | Setup | Registered tools in this build |
| --- | --- | --- |
| Merchant OAuth | Connect to [`/mcp`](https://mcp.kash.click/mcp) and choose a shop and permissions in Kash. | 217, including the managed tools and hosted mailbox |
| Merchant STDIO | Set `SHOPID` and `APIKEY` for the base tools. Set `KASH_PARTNER_API_KEY` to a managed key for the additional tools. | 45 base tools, plus 155 with the managed key variable |
| Publisher application | Use [`/mcp/partner`](https://mcp.kash.click/mcp/partner) or a dedicated [partner STDIO process](#partner-application-tools). | 10 tools for the application’s own integration |

Use MCP `tools/list` to check the exact names and input schemas on the server you connected to. Registration does not guarantee authorization. Permissions, shop settings and the operator’s role determine what each call can do. An older deployment can expose a different catalog.

### Buyer service

Run `npm run start:buyer` in a separate environment without merchant or partner credentials. The process listens on `127.0.0.1:8788/mcp/buyer` by default. Use `search_shops` and `get_shop` to browse the public French directory, then `get_shop_catalog` and `get_shop_product` to find items, display prices and options. Confirm current prices and availability on the shop website. `buyer_get_capabilities` lists the enabled features. See [buyer setup, cache and isolation tests](doc/buyer-mcp.md).

The optional buyer OAuth pilot adds `buyer_get_connection` to inspect the authorized shop, permissions and expiry. With `buyer.orders.read`, buyers can use `list_my_orders` and `get_my_order` to consult their own online orders at that shop. With `buyer.cart.prepare`, buyers can prepare, review and edit private takeaway carts and request a single-use `get_checkout_link`. The shopper signs in to the matching storefront account and confirms before importing the cart. Rebuilding a cart from an order requires both permissions. The pilot requires a dedicated resource-server credential and the PHP cart and handoff migrations. The five public tools remain available anonymously. No tool submits orders, reserves stock or processes payments.

## Find the right tool

1. Read the server instructions and open `kash://guide/start` with MCP `resources/read`. The index lists only topics for the active connection. Open just one topic at a time. Clients without resources can use the [agent guide](SKILL.md) and [tool tables](#-available-tools).
2. On merchant OAuth or managed STDIO, check `shop_get_capabilities` for the selected shop, currency and available actions. In base STDIO use `account_show_infos` when authorized. A publisher application has its own shop and environment.
3. Check the live input schema and requested fields. A customer address, buying price or file may need extra access. Confirm the exact change before writing. If a call times out, reconcile it before taking further action.

| I need to… | Read on an eligible connection | Decision |
| --- | --- | --- |
| Receive a delivery | `kash://guide/receiving` | [Use the supplier order when one exists](doc/purchases.md). For a direct receipt, choose one posting route. |
| Plan restocking | `kash://guide/inventory` | [Compare stock and thresholds](doc/inventory.md) and review expected deliveries before ordering. |
| Save or validate a sale | `kash://guide/sales` | [Save the quote or open order](doc/merchant-writes.md), then [validate](doc/sales-lifecycle.md) only if requested. |
| Explain a balance | `kash://guide/payments` | [Reconcile invoices, payments and credits](doc/merchant-reads.md#explain-a-balance) before recording a payment. |
| Plan an event or book a customer | `kash://guide/timeline` or `kash://guide/agenda` | [Activity events](doc/timeline.md) annotate the timeline. [Appointments](doc/agenda.md) book a slot and create a linked order. |
| Integrate as a publisher | `kash://guide/drafts` | [Use the application workflow](#partner-application-tools) to submit and reconcile a draft. |

For the HTTP API, browse the [operation index](https://kash.click/api-index.json). The [API catalog](https://kash.click/api-catalog.json) contains discovery links. An HTTP operation may have a different name or availability in MCP.

To check a source checkout, run `npm run build` then `node scripts/tool-inventory.mjs`. The script discovers all five local connections using synthetic credentials. It prints JSON with tool names and the declared OAuth scope alternatives. Run `npm test` to check the guides against these registrations.

The packaged `manifest.template.json` is a historical template for legacy integrations. Its API key fields and partial list of examples do not describe the hosted OAuth service. Use [OAuth discovery](#-api-endpoints) and the connected server's `tools/list` for current integrations.

## 🚀 Features

### 🔐 Account and authentication

- The hosted merchant connector uses Kash sign-in and OAuth consent.
- Local STDIO supports account lookup, account creation and a one-time email code for the base tools.

### 🧾 Sales & Orders
- **Record sales** with catalog items, department lines, or free lines
- **Edit orders** — add items, assign a client, record payments, validate as invoice
- **List orders** by date range, validated or unvalidated, filtered by delivery method
- **Get order details** — full breakdown of items, client, payments and totals
- **Find an invoice** with `order_list` and request its lines, taxes, discounts, customer, balance and documents together with `order_get`.
- **Check VAT and sales groups** with `report_vat` and `report_sales_breakdown`. Both dates are inclusive.
- **Get an order PDF** with `order_document_list` and `order_document_download`. See [permissions, supported documents and download limits](doc/detailed-reads.md).
- **Review collection status** with `payment_list`, `receivable_list` and `customer_statement`. See [how to explain a balance](doc/merchant-reads.md#explain-a-balance).

#### Versioned orders and payments

Use `calculate_cart` and `order_create_json` to prepare and save a catalog quote or open order. Edit selected lines with `order_update`. For payments already received, inspect `order_payment_preview` and confirm the exact amounts and remaining balance before `order_payment_record`. These tools never contact a bank or terminal. See [JSON writes](doc/merchant-writes.md) for permissions, examples and retry rules.

Use `order_transition` to validate an eligible quote or manage preparation. To keep a quote open, record an advance already received with `order_advance_record`. For a return, check `order_return_list` and `order_return_preview` before issuing a credit note with `order_return_create`. See [order actions, advances and returns](doc/sales-lifecycle.md) for all eight tools, including draft removal and payment details.

#### Preparation and delivery

Use `preparation_station_list` and `preparation_order_list` to identify a pending line. Confirm its stock effects before calling `order_line_preparation_update`. Review the handoff with `order_fulfillment_get` and obtain approval for the new fee and total before changing the schedule. Use `courier_list`, `delivery_list` and `delivery_transition` to manage physical delivery. Completing delivery leaves payments unchanged. See [Preparation and delivery](doc/operations.md).

Check online ordering with `webshop_status_get` and `webshop_opening_hours_get`. Compare available handoff slots and delivery fees, then review the [cart quote](doc/cart-quotes.md). For shipping orders, inspect remaining quantities and confirm all parcel contents before replacing them. See [Webshop and shipping](doc/webshop.md).

#### Recording sales and payments with `order_create` and `order_edit`

`order_create` and `order_edit` require a client-generated `idempotencyKey` in both STDIO and OAuth. This is a change to the STDIO contract. Use a UUID or a 16–128 character key made of letters, digits, `.`, `_`, `~` or `-`. Save the key and arguments before calling the tool. After a timeout, retry with the same key and arguments in the same shop and transport. For OAuth, use the same OAuth client and Kash profile. Use a distinct key for each operation, including each separate payment on an existing order.

`order_create` saves an unpaid quote when `payment` is omitted or `0`. For `order_edit`, use `-2` for a pending quote, `-1` to validate an unpaid invoice, or `0` to edit without collecting. A positive ID from `data_list_payments_modes` records a payment. Set `paymentAmount` to the amount actually collected for a partial payment, such as `"12.50"`. Omission with a positive mode uses the worker's default amount. An explicit zero with a positive mode is rejected by both tools.

Use `order_cancel_validated` after the user confirms cancellation of the exact sale shown by `order_detail`. Send its `orderID`, `confirm: true`, a stable `idempotencyKey` and an open `idcaisse` if Kash requires one. The result gives the original and linked credit note IDs, the credit note number, the signed invoice total and the payments reversed in Kash. Terminal and provider refunds use the cash-register workflow.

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
- **Items (PLU)**: add, edit, delete — with price, department, VAT, barcode, stock, variations...
- **Find products and check stock levels** with [`product_list`, `plu_get` and `inventory_balances`](doc/inventory.md).
- **Departments**: add, edit, delete — with VAT, price, group, variations...
- **Department groups** can be listed in both modes and changed over merchant OAuth.
- **VAT rates**: add, edit, delete
- **Variations** such as Size and Color can be listed in both modes and changed over merchant OAuth.
- **Variation choices** can be added, edited or deleted over merchant OAuth, with an optional price difference.

### 👥 Customer Management (CRM)
- Check potential matches with `customer_list` by name, email, phone, SIRET, barcode or customer group. Confirm the customer and addresses with `customer_get`.
- Use [`customer_create` and `customer_update`](doc/merchant-writes.md#customers) to save a contact or change specific fields with version checks.
- **Add, edit, delete** customers with full contact info, company details, VAT number, barcode, loyalty data, private notes, blacklist status...

## 🛠 Available tools

### Merchant tools by connection

“Both” means merchant OAuth and base STDIO. In STDIO, authenticated calls in this table generally use the `APIKEY` session. The courier alias `data_list_delivery_men` requires a managed key in STDIO and prefers `KASH_PARTNER_API_KEY` over `APIKEY`. It returns JSON with string fields. OAuth also supports its CSV and HTML exports. Use `courier_list` for numeric courier IDs and `data_list_delivery_methods` for handoff methods in OAuth.

| Category | Tools | Connection |
| --- | --- | --- |
| Account settings | `account_show_infos`, `account_edit` | Both |
| Sales | `order_create`, `order_edit`, `order_detail`, `data_list_orders`, `data_list_pending_orders`, `order_delete_draft`, `order_remove_draft_line`, `order_cancel_validated` | Both |
| Reports | `report_get` | Both |
| Products | `data_list_products`, `plu_add`, `plu_edit`, `plu_delete` | Both |
| Departments | `data_list_departments`, `dept_add`, `dept_edit`, `dept_delete`, `data_list_department_groups` | Both |
| VAT | `data_list_vats`, `vat_add`, `vat_edit`, `vat_delete` | Both |
| Variations and discounts | `data_list_variations`, `data_list_discounts` | Both |
| Customers | `data_list_clients`, `client_add`, `client_edit`, `client_delete` | Both |
| Payment methods | `data_list_payments_modes`, `payment_mode_add`, `payment_mode_delete` | Both |
| Registers, staff and tables | `data_list_cashboxes`, `data_list_users`, `data_list_tables` | Both |
| Couriers and delivery | `data_list_delivery_men`, `data_list_delivery_zones`, `data_list_relay_points` | Both |
| Department groups | `dept_group_add`, `dept_group_edit`, `dept_group_delete` | OAuth |
| Variations | `variation_add`, `variation_edit`, `variation_delete`, `variation_choice_add`, `variation_choice_edit`, `variation_choice_delete` | OAuth |
| Delivery methods | `data_list_delivery_methods` | OAuth |
| Mailbox reads | `mailbox_get`, `mailbox_list_messages`, `mailbox_get_message`, `mailbox_list_replies`, `mailbox_open_attachment`, `mailbox_list_folders` | OAuth |
| Mailbox changes | `mailbox_update_message`, `mailbox_move_message`, `mailbox_create_folder`, `mailbox_rename_folder`, `mailbox_delete_folder` | OAuth |
| Mailbox approval requests | `mailbox_request_send`, `mailbox_request_reply` | OAuth |
| Account discovery and creation | `account_list`, `account_create` | STDIO |
| Local session and diagnostics | `auth_request_otp`, `auth_login_with_otp`, `auth_logout`, `ping` | STDIO |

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

The [publisher application tools](#partner-application-tools) have their own connection and permissions.

---

## ⚙️ Prerequisites

You need a [Kash / free-cash-register.net](https://kash.click) account.

Register at [Kash](https://kash.click/free-pos-software/) or use `account_create` in local STDIO. For a managed key and shop ID, open **Setup → Web Services**. The hosted merchant connector uses OAuth.

---

## 🔌 Option 1 — Hosted server (recommended)

The easiest way: connect directly to the hosted MCP server at `https://mcp.kash.click/mcp`.

The hosted connector uses OAuth authorization code with PKCE. Sign in on Kash, select an eligible shop and review the permissions before approving. Read and write permissions are independent. To add permissions, reconnect and select all the permissions you want to keep.

Select `sales.read` and `payments.read` for payment history and outstanding invoices. Include `customers.read` for customer statements. A payment read permission does not allow recording a payment.

Mailbox permissions are separate. `mailbox.read` covers messages, folders and links to download attachments in a signed-in Kash session. `mailbox.write` covers folders and message states. `mailbox.send` lets the connector prepare a new email or reply. Review the recipient and text, then approve the send in your browser on Kash. To check the outcome, call the same tool again with the original arguments and request key.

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

In **Settings → Connectors → Create Connector**:

| Field | Value |
|---|---|
| Name | `Kash POS` |
| MCP Server URL | `https://mcp.kash.click/mcp` |
| Authentication | `OAuth` |

### Smithery

Available on [smithery.ai](https://smithery.ai/servers/paracetamol951/kash) — search for **Kash**.

---

## 💻 Option 2 — Self-hosted (STDIO)

Run the server locally for Claude Desktop or any STDIO-based MCP client.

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

Use Node.js 24 or later. Run the CLI from the checkout so it loads the local build and the selected private configuration.

```bash
git clone https://github.com/paracetamol951/caisse-enregistreuse-mcp-server.git
cd caisse-enregistreuse-mcp-server
npm ci
npm run build
node build/cli.js --env=/absolute/path/to/private.env
```

### Self-hosted HTTP

Enable OAuth on the Kash PHP issuer, apply the migrations for the features you use and register your OAuth client. After building, run `npm run start:http` with the following server environment. The process listens on `PORT` (default 8787).

| Variable | Purpose |
| --- | --- |
| `MCP_KASH_OAUTH_ISSUER` | HTTPS origin of the Kash issuer, without a path. Defaults to `https://kash.click`. |
| `MCP_KASH_OAUTH_RESOURCE` | Public HTTPS URL ending in `/mcp`, by default `https://mcp.kash.click/mcp`. The publisher URL is derived by appending `/partner`. |
| `MCP_KASH_OAUTH_SERVICE_TOKEN` | Private service credential shared with the issuer. Without it MCP calls return HTTP 503. Keep it on the server. |
| `MCP_KASH_OAUTH_ALLOWED_ORIGINS` | Optional comma-separated list of additional trusted browser origins. The resource origin is already allowed. |

The HTTP MCP endpoint accepts JSON requests of up to 1,536 KiB including the JSON-RPC envelope. Individual Kash API methods can impose smaller limits. Use `tools/list` after connecting to verify the server build. A call to an authorized read tool checks the connection to the issuer.

#### HTTP tool discovery

Each running server builds the static public tool list on first use for each profile, supported protocol revision and server language. Concurrent requests share that build. Restart the process after a catalogue change. Discovery with a cursor and mixed legacy batches bypass this cache. OAuth grants, shop data and JSON-RPC request IDs stay local to each request. The server still checks every supplied bearer token.

Clients can send `Accept-Encoding: gzip` to compress successful standalone JSON tool lists. Keep `Vary: Accept-Encoding` and `Cache-Control: no-store` at the reverse proxy. Forward the encoding once and skip any further compression of responses carrying `Content-Encoding`. This optimisation does not compress tool results or event streams.

To compare compiled versions locally, run `node --expose-gc scripts/benchmark-discovery.mjs build` once per version in separate processes. An alternate build directory must sit next to `build` so it uses the same `locales` directory. The script starts a loopback server and makes no shop requests. Compare `sha256` for the same profile and protocol before interpreting timings. It reports the first request, nine warm reads after two initial requests, three groups of four concurrent reads and five reads offering Gzip. CPU and peak RSS include the local HTTP client. The RSS peak is cumulative over the process lifetime.

---

## 🔐 Authentication flow

### Hosted server (OAuth)
Link the registered OAuth client with the exact callback URL and its client credentials. Kash handles sign-in, consent, token renewal and revocation.

The merchant connector offers separate permissions for reading and writing. Each tool’s OAuth metadata lists its base scopes. Additional scopes may apply to particular arguments, such as a raw material line in a delivery. Review or revoke permissions in Kash under **Web Services → Connected apps**.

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

For an existing supplier order, use `purchase_order_get`, `purchase_order_receipt_preview` and `purchase_order_receive` to update both stock and the remaining quantities. Never also call `stock_receive` for that delivery. See [Purchases](doc/purchases.md) for the 57 purchasing tools, permissions and examples. Review stock before recording a batch. Sending an order or reminder requires a preview, explicit approval and `purchase_orders.send`.

The OAuth tool `data_list_products` returns the product ID, title and selling price, plus `barcode`, `stock` and `buyingPrice` when available. Both OAuth and STDIO JSON lists include the department (`deptID`, `deptName`) and stock settings when supported. Use `stockThreshold` for the effective threshold and `stockThresholdSource` to distinguish `product`, `default` or null for untracked stock. The list’s `stockAlert` contains only the product override. STDIO retains the original export columns.

To find tracked products at or below their threshold in one department, call `inventory_balances` with `{"departmentID":7,"atOrBelowThreshold":true}`. This includes equality and out-of-stock products. For a filtered catalog with barcodes and the same threshold rules, see the [product_list example](doc/inventory.md#find-products-at-or-below-their-threshold).

Use `plu_get` with one identifier, for example `{"id":1234}`, `{"barcode":"0001234"}` or `{"internalReference":"A-0007"}`. Preserve leading zeroes. If several products share a code, verify the product ID before continuing.

Use [`product_list`](doc/inventory.md) for a filtered search and select `buying_price` only with `purchase_costs.read` and an eligible shop. Use `inventory_balances` for current stock. With `includeExpected: true`, keep the quantities still on order separate from the stock on hand.

For a delivery without a Kash purchase order, use [`purchase_direct_receive`](doc/purchases.md#raw-materials-and-mixed-orders) for materials or non-stock lines. For a simple delivery of articles, enable article stock tracking and direct receipts in Purchases. Call `stock_receive` with the product IDs and the quantities delivered in each product’s stock unit.

```json
{
  "supplier": "Example supplier",
  "idempotencyKey": "delivery-20261216-01",
  "items": [
    { "productID": "1234", "quantity": 24, "unitBuyingPriceHT": "1.25" },
    { "productID": "5678", "quantity": "1.25" }
  ]
}
```

Send 1–500 distinct products and keep the HTTP request body within 64 KiB. Each positive quantity can have up to five decimal places, with a maximum of 999999999. Pieces (`unitID` 53) require whole numbers. A null stock means tracking is disabled for the shop. A stock of -1 indicates an untracked product. The first receipt starts tracking it from zero.

The first line records a pre-tax cost of 1.25 per stock unit, or 30.00 for 24 units. The second line adds stock only. A price requires `purchase_costs.write`, an eligible shop with purchase prices enabled and a known currency. The product’s default buying price stays unchanged unless you explicitly add `"updateProductBuyingPrice": true` to that priced line with the user's approval and `purchase_costs.read`. See [priced receipts](doc/purchases.md#record-a-product-price-on-a-direct-delivery) for pack quantities and detailed permissions.

Kash records the delivery in Purchases and returns `data.receiptID` and each product’s `previousStock`, `added` and `newStock`. Read the receipt with `stock_receipt_get` if authorized to check cost details. The `stock` field of `plu_edit` sets an absolute total and can overwrite an intervening sale.

Use a unique `idempotencyKey` per delivery. After a timeout, retry with the **same key and arguments**. A saved result returns `replayed: true`. If Kash reports `idempotency_conflict`, check the original receipt before continuing.

---

### Partner application tools

An application registered in the Kash publisher portal can use the following tools with its own OAuth connection, in TEST or production. The same merchant consent and establishment apply over HTTP and MCP.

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

**Hosted MCP.** The application backend exchanges its HTTP access token at `https://kash.click/oauth/partner/token` in TEST or `https://kash.click/oauth/partner/production/token` in production. Authenticate with the registered application's `client_secret_basic` credentials and send a form with the following fields.

| Field | Value |
|---|---|
| `grant_type` | `urn:ietf:params:oauth:grant-type:token-exchange` |
| `subject_token_type` | `urn:ietf:params:oauth:token-type:access_token` |
| `subject_token` | Current access token for the partner HTTP API |
| `resource` | `https://mcp.kash.click/mcp/partner` |
| `scope` | Optional space-separated subset of the source token's permissions |

Use the returned access token as a Bearer token on `https://mcp.kash.click/mcp/partner`. Exchange again after renewing the source token. The hosted token expires no later than its source, and revoking the connection immediately invalidates it. Both transports see the same orders, cursors and webhook subscriptions for that connection. Hosted setup requires the Kash OAuth token exchange migration on the PHP service. For a self-hosted deployment, use the configured MCP resource followed by `/partner`.

**Local STDIO.** Give the STDIO process `KASH_PARTNER_OAUTH_ACCESS_TOKEN` and `KASH_PARTNER_OAUTH_SHOP_ID` from the same HTTP token response through its private environment. Launch the usual CLI and restart the STDIO process when the token is renewed. For a custom issuer, set `KASH_PARTNER_OAUTH_ISSUER` to its Kash HTTPS origin.

The sales summary covers the period selected during consent. The merchant grants the webhook permission separately from reading or creating orders.

Read the order changes journal without a cursor before the initial order listing. Then read changes from that checkpoint, process each page, and save `pagination.next_cursor`. A `cursor_expired` response requires a new checkpoint and a fresh list. Errors include the code under `_meta["kash.click/error"].code`. Draft creation returns `replayed: true` when the HTTP response marks a replay. Keep the original `idempotency_key`, `external_id` and order lines when retrying.

Creating or disabling a webhook takes `confirm: true` after authorization of the exact destination or subscription. Retrieve the signing secret in the application backend by posting the same URL to the HTTP endpoint. TEST deliveries appear under **Test mode — Simulated messages** in Kash.

## 📡 API endpoints

| Endpoint | Description |
|---|---|
| `POST https://mcp.kash.click/mcp` | MCP JSON-RPC endpoint |
| `POST https://mcp.kash.click/mcp/partner` | MCP JSON-RPC endpoint for registered partner applications |
| `GET https://mcp.kash.click/.well-known/oauth-protected-resource/mcp` | MCP protected resource metadata |
| `GET https://mcp.kash.click/.well-known/oauth-protected-resource/mcp/partner` | Partner MCP protected resource metadata |
| `GET https://kash.click/.well-known/oauth-authorization-server` | Kash OAuth discovery |

---

## 🌍 Internationalization

Localized tools use `MCP_LANG` or the server locale. The CLI accepts `--lang=fr` or `--lang=en`. Some tool descriptions, including the purchase, agenda and timeline tools, are currently in English. Tool names and argument names stay the same.

Locale files: `locales/en/common.json`, `locales/fr/common.json`

---

## Demo credentials

If you want to try the tool without creating an account, you can use the following credentials

Login: Demo15
Password : demodemo

---

## 💻 Compatible clients

| Client | Mode |
|---|---|
| Claude.ai | HTTP / OAuth |
| Claude Desktop | STDIO |
| ChatGPT | HTTP / OAuth |
| n8n | HTTP |
| Flowise / LangChain | HTTP |
| Smithery | HTTP / OAuth |
| Any MCP client | STDIO or HTTP |

---

## 🏪 Supported business types

When creating an account in STDIO with `account_create`, use the optional `configType` to pre-load a dataset. The tool schema gives the complete list.

`Bar` · `Bakery` · `Restaurant` · `Fast-food` · `Cafe` · `Coffee-shop` · `Pizzeria` · `Brewery` · `Food-truck` · `Grocery-store` · `Florist` · `Shops` · `Pharmacy` · `Supermarket` · `Clothing-store` · `Ecommerce` · `Services` · `Beauty-institute` · `Coiffeur` · `Market` · `Library` · `Camping` · and more...

---

## 🔗 Links

- 🌐 **Website**: [kash.click](https://kash.click)
- 📖 **Documentation**: [kash.click/cash-register-software](https://kash.click/cash-register-software/)
- [MCP setup guide](https://kash.click/cash-register-software/mcp/) · [Purchases and stock](https://kash.click/cash-register-software/api_purchases/) · [Activity timeline](https://kash.click/cash-register-software/api_timeline/)
- [Web services guide](https://kash.click/cash-register-software/api/) · [Partner API v1 OpenAPI reference](https://kash.click/openapi-partner-v1.json)
- 🆓 **Register for free**: [kash.click/free-pos-software](https://kash.click/free-pos-software/)

---

## 📋 License

© 2025 Net-assembly. [GNU General Public License v3.0](LICENSE)
