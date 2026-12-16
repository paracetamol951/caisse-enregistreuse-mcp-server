[![smithery badge](https://smithery.ai/badge/paracetamol951/kash)](https://smithery.ai/servers/paracetamol951/kash)

# 🧾 Kash MCP Server

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)
[![Live Demo](https://img.shields.io/badge/Demo-online-brightgreen.svg)](https://mcp.kash.click)
[![GitHub Stars](https://img.shields.io/github/stars/paracetamol951/caisse-enregistreuse-mcp-server?style=social)](https://github.com/paracetamol951/caisse-enregistreuse-mcp-server/stargazers)
[![npm](https://img.shields.io/npm/v/caisse-enregistreuse-mcp-server)](https://www.npmjs.com/package/caisse-enregistreuse-mcp-server)

[![Kash MCP](./ChatGPT-MCP.png)](https://www.youtube.com/watch?v=PpkrUfEy4ns)

**Kash MCP Server** is the official [Model Context Protocol (MCP)](https://modelcontextprotocol.io) server for **[Kash](https://kash.click)** — a free, cloud-based POS, invoicing, CRM and webshop platform trusted by thousands of merchants since 2011.

Connect your Kash account to **Claude, ChatGPT, n8n**, or any MCP-compatible AI — and manage your entire business through natural conversation.

> 🟢 Hosted server: [https://mcp.kash.click](https://mcp.kash.click)  
> 📖 Full documentation: [kash.click/cash-register-software](https://kash.click/cash-register-software/)

---

## ✨ What you can do

Just talk. No menus, no clicks.

```
"Record a sale of 2 coffees and 1 croissant at table 84"
"Show me this week's revenue report"
"Add a new item called Summer Tart at €4.50 in the Pastries department"
"Who are my best customers this month?"
"Create a Kash account for my restaurant"
"Record the card payment for order #1042"
"Add a Large size option to the Size variation"
```

---

## 🚀 Features

The tool list below describes the local STDIO server. The hosted HTTP connector uses the Kash website for sign-in and permission consent. The async operations guide below lists the new tools available through both transports.

### 🔐 Account & Authentication — no config required
- **Create** a new Kash account directly from the conversation
- **List** accounts linked to an email to check if one already exists
- **Login via OTP** — a one-time password is sent to your email, no password needed
- **Logout** to clear the session at any time

### 🧾 Sales & Orders
- **Record sales** with catalog items, department lines, or free lines
- **Edit orders** — add items, assign a client, record payments, validate as invoice
- **List orders** by date range, validated or unvalidated, filtered by delivery method
- **Get order details** — full breakdown of items, client, payments and totals

#### Recording sales and payments safely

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
- **Departments**: add, edit, delete — with VAT, price, group, variations...
- **Department groups**: add, edit, delete — to organize your catalog
- **VAT rates**: add, edit, delete
- **Variations**: add, edit, delete (e.g. "Size", "Color")
- **Variation choices**: add, edit, delete (e.g. "S", "M", "L" for "Size") with optional price delta

### 👥 Customer Management (CRM)
- **Add, edit, delete** customers with full contact info, company details, VAT number, barcode, loyalty data, private notes, blacklist status...

### 📋 Data & Lists
Retrieve any reference data from your shop:

| Tool | Data |
|---|---|
| `data_list_products` | Products, stock, barcodes and eligible buying prices |
| `data.list.departments` | Departments / categories |
| `data_list_department_groups` | Department groups |
| `data_list_vats` | VAT rates |
| `data_list_clients` | Customers |
| `data_list_variations` | Variation types |
| `data_list_payments` | Payment methods |
| `data_list_cashboxes` | Cashboxes |
| `data_list_delivery_men` | Delivery methods |
| `data_list_delivery_zones` | Delivery zones |
| `data_list_relay_points` | Relay / pickup points |
| `data_list_discounts` | Discounts & supplements |
| `data.list.users` | Staff / users |
| `data_list_tables` | Tables (restaurant mode) |
| `data.list.orders` | Orders by date range |

---

## 🛠 Available Tools

| Category | Tools |
|---|---|
| **Account** | `account.list`, `account.create` |
| **Auth** | `auth.request.otp`, `auth.login.with_otp`, `auth.logout` |
| **Sales** | `order_create`, `order_edit`, `order_detail`, `data_list_orders`, `data_list_pending_orders`, `order_delete_draft`, `order_remove_draft_line`, `order_cancel_validated` |
| **Reports** | `report.get` |
| **Items** | `plu_add`, `plu_edit`, `plu_delete`, `data_list_products`, `plu_get`, `stock_receive` |
| **Departments** | `dept_add`, `dept_edit`, `dept_delete`, `data.list.departments` |
| **Dept groups** | `dept_group_add`, `dept_group_edit`, `dept_group_delete`, `data_list_department_groups` |
| **VAT** | `vat_add`, `vat_edit`, `vat_delete`, `data_list_vats` |
| **Variations** | `variation_add`, `variation_edit`, `variation_delete`, `data_list_variations` |
| **Variation choices** | `variation_choice_add`, `variation_choice_edit`, `variation_choice_delete` |
| **Customers** | `client_add`, `client_edit`, `client_delete`, `data_list_clients` |
| **Data** | `data_list_payments`, `data_list_cashboxes`, `data_list_delivery_men`, `data_list_delivery_zones`, `data_list_relay_points`, `data_list_discounts`, `data.list.users`, `data_list_tables` |
| **Utility** | `ping` |

---

## ⚙️ Prerequisites

You need a [Kash / free-cash-register.net](https://kash.click) account.

**Don't have one?** You can create it directly from the conversation using `account.create`, or register at [kash.click/free-pos-software](https://kash.click/free-pos-software/).

**Already have one?** Retrieve your `APIKEY` and `SHOPID` in the software under **Setup → Webservices** or connect using oAuth.

---

## 🔌 Option 1 — Hosted server (recommended)

The easiest way: connect directly to the hosted MCP server at `https://mcp.kash.click/mcp`.

The hosted connector uses OAuth authorization code with PKCE. Sign in on Kash, select an eligible shop and review the permissions before approving. Read and write permissions are independent. To add permissions, reconnect and select all the permissions you want to keep.

Mailbox permissions are separate. `mailbox.read` covers messages, folders and links to download attachments in a signed-in Kash session. `mailbox.write` covers folders and message states. `mailbox.send` lets the connector prepare a new email or reply. Review the recipient and text, then approve the send in your browser on Kash. To check the outcome, call the same tool again with the original arguments and request key.

### Claude.ai

Add a custom web connector in **Customize → Connectors**.

| Field | Value |
|---|---|
| Name | `Kash` |
| MCP Server URL | `https://mcp.kash.click/mcp` |
| Authentication | `OAuth` |
| OAuth client | Claude’s published identity (CIMD) |

Kash offers all merchant permissions even if Claude asks for a single tool. Only the requested read permissions are preselected. Write and send permissions require an explicit choice. For example, to read individual orders as well as sales reports, select both `sales.read` and `reports.read`.

### ChatGPT

Kash preselects all merchant permissions for recognized ChatGPT callbacks. Clear any permissions you do not need before approving.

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

```bash
npx caisse-enregistreuse-mcp-server --shopid=YOUR_SHOPID --apikey=YOUR_APIKEY
```

### Claude Desktop configuration

Edit `claude_desktop_config.json`:

- **Windows**: `%APPDATA%\Claude\claude_desktop_config.json`
- **macOS**: `~/Library/Application Support/Claude/claude_desktop_config.json`

```json
{
  "mcpServers": {
    "kash": {
      "command": "npx",
      "args": [
        "caisse-enregistreuse-mcp-server",
        "--shopid=YOUR_SHOPID",
        "--apikey=YOUR_APIKEY"
      ]
    }
  }
}
```

Or using environment variables:

```json
{
  "mcpServers": {
    "kash": {
      "command": "node",
      "args": ["PATH_TO_BUILD/build/stdio.js"],
      "cwd": "PATH_TO_BUILD",
      "env": {
        "SHOPID": "YOUR_SHOPID",
        "APIKEY": "YOUR_APIKEY"
      }
    }
  }
}
```

### Install from source

```bash
# 1) Clone
git clone https://github.com/paracetamol951/caisse-enregistreuse-mcp-server.git
cd caisse-enregistreuse-mcp-server

# 2) Install dependencies
npm install

# 3) Create .env
echo "SHOPID=YOUR_SHOPID" > .env
echo "APIKEY=YOUR_APIKEY" >> .env

# 4) Build
npm run build

# 5) Run
node build/stdio.js
```

### Docker (HTTP mode)

Set `MCP_KASH_OAUTH_ISSUER`, `MCP_KASH_OAUTH_RESOURCE` and `MCP_KASH_OAUTH_SERVICE_TOKEN` in the server environment, then run `npm run start:http` after building. Enable OAuth on the PHP issuer, apply its permissions migration, and pre-register the OAuth client for the integration.

### Separate buyer process (local development)

After building, run `npm run start:buyer` in a separate environment without merchant or partner credentials. The buyer process listens on `127.0.0.1:8788/mcp/buyer` by default. It exposes only `buyer_get_capabilities` and has no access to customer data or checkout. The existing HTTP and STDIO commands are unchanged. See the [buyer setup and isolation tests](doc/buyer-mcp.md).

---

## 🔐 Authentication flow

### Hosted server (OAuth)
Link the registered OAuth client with the exact callback URL and its client credentials. Kash handles sign-in, consent, token renewal and revocation.

The connector exposes tools for products, stock, categories, variants, VAT, customers, sales, orders, reports, and shop settings. OAuth offers separate read and write scopes for the catalog, customers, sales and settings, plus a read scope for reports. Existing catalog connections keep `catalog.read` and can grant additional permissions through a new consent flow. Review or revoke permissions in Kash under **Web Services → Connected apps**.

### Legacy STDIO in-conversation authentication (OTP)
You can also authenticate directly within the conversation — no password required:

```
1. auth_request_otp(email)                       → keep the returned challengeId
2. auth_login_with_otp(email, otp, challengeId)  → initialise the session
3. auth_logout()                               → clear the session when done
```

If you don't have an account yet:

```
1. account.list(email)             → check existing accounts
2. account.create(email, title)    → create + session auto-initialized ✓
```

### STDIO / self-hosted
Pass credentials via CLI args or environment variables — `SHOPID` and `APIKEY`.

Use a managed Kash API key as `APIKEY` for the Partner API v1 reads. The same MCP tools keep working with an existing legacy key. The hosted OAuth connector uses the shop and read permissions granted when connecting.

The MCP server uses `/api/partner/v1` for JSON directory lists, pending orders, shop settings, HTML sales reports, and OAuth catalog and mailbox reads. MCP list tools gather all pages to preserve their `data` response. OAuth mailbox attachments still open through the signed-in Kash browser session.

Explicit CSV and HTML list exports, the detailed local product export, legacy order queries and signed order PDF links, couriers, and mutations without an equivalent keep their existing routes. For self-hosted upgrades, update the Kash API before updating the MCP server.

See [cart quotes](doc/cart-quotes.md) for `calculate_cart` in OAuth and STDIO, including the separate managed key used by STDIO.

See [loyalty and gift cards](doc/loyalty-gift-cards.md) for loyalty rules, balances, cart estimates and recorded gift card movements in OAuth and STDIO.

See [promo codes and personal vouchers](doc/discount-vouchers.md) for checks, cart estimates, issuance permissions and retry rules in OAuth and STDIO.

See [sales summaries and invoice documents](doc/partner-reads.md) for `sales_summary` and `list_invoice_documents`, including the read permissions and STDIO setup.
See [asynchronous sales exports and catalog imports](doc/async-operations.md) for the five operation tools and their permissions in OAuth and STDIO.

### Product lookup and supplier deliveries

On the merchant OAuth connector (`/mcp`), grant `catalog.read` for lookups and both `catalog.read` and `catalog.write` to receive deliveries. In STDIO, `plu_get` and `stock_receive` require `SHOPID` and a managed `KASH_PARTNER_API_KEY` with these permissions.

The OAuth tool `data_list_products` returns the product ID, title and selling price, plus `barcode`, `stock` and `buyingPrice` when available. The detailed STDIO list keeps its original Web Services fields. Use `plu_get` with exactly one of `{"id":1234}` or `{"barcode":"0001234"}` to read a product directly. Preserve leading zeroes. If several products share a barcode, verify the product ID before continuing. Buying prices require the corresponding shop setting and licence.

For a delivery without a Kash purchase order, enable article stock tracking and direct receipts in Purchases. Call `stock_receive` with the product IDs and the quantities delivered in each product’s stock unit.

```json
{
  "supplier": "Example supplier",
  "idempotencyKey": "delivery-20261216-01",
  "items": [
    { "productID": "1234", "quantity": 24 },
    { "productID": "5678", "quantity": "1.25" }
  ]
}
```

Send 1–500 distinct products. Each positive quantity can have up to five decimal places, with a maximum of 999999999. Pieces (`unitID` 53) require whole numbers. A null stock means tracking is disabled for the shop. A stock of -1 indicates an untracked product. The first receipt starts tracking it from zero.

Kash records the delivery in Purchases and returns `data.receiptID` and each product’s `previousStock`, `added` and `newStock`. A direct receipt leaves purchase orders and buying prices unchanged. The `stock` field of `plu_edit` sets an absolute total and can overwrite an intervening sale.

Use a unique `idempotencyKey` per delivery. After a timeout, retry with the **same key and arguments**. A saved result returns `replayed: true`. If Kash reports `idempotency_conflict`, check the original receipt before continuing.

### Activity timeline

The merchant OAuth connector at `/mcp` offers the following tools for the shop selected during sign-in. In STDIO, set `SHOPID` and `KASH_PARTNER_API_KEY` in the server's private environment. Use a managed key for that shop with the permissions required by the tools.

| Permission | Tools |
|---|---|
| `reports.read` | `timeline_sales`, `timeline_get_range`, `timeline_event_growth` |
| `settings.read` | `timeline_list_events`, `timeline_get_event`, `timeline_list_groups`, `timeline_list_cash_registers` |
| `settings.write` | `timeline_create_event`, `timeline_update_event`, `timeline_archive_event`, `timeline_create_group`, `timeline_update_group`, `timeline_archive_group` |

Use the range tool to find the available business dates. Date ranges include `from` and exclude `to`. Sales granularity is automatic. To retry event creation safely, keep the same `integration_id`, `external_id`, and event data. News publishers can also create events directly over HTTP with a legacy shop key. [Activity timeline OpenAPI contract](https://kash.click/openapi-partner-timeline.json)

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

Tool titles and descriptions are available in **English** and **French**, resolved automatically from the `Accept-Language` header or the `MCP_LANG` environment variable.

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

When creating an account with `account.create`, use `configType` to pre-load a dataset tailored to your business:

`Bar` · `Bakery` · `Restaurant` · `Fast-food` · `Cafe` · `Coffee-shop` · `Pizzeria` · `Brewery` · `Food-truck` · `Snack` · `Florist` · `Retail` · `Pharmacy` · `Supermarket` · `Clothing-store` · `Ecommerce` · `Services` · `Beauty-institute` · `Coiffeur` · `Market` · `Library` · `Camping` · and more...

---

## 🔗 Links

- 🌐 **Website**: [kash.click](https://kash.click)
- 📖 **Documentation**: [kash.click/cash-register-software](https://kash.click/cash-register-software/)
- 🔧 **API Reference**: [kash.click/cash-register-software/mcp](https://kash.click/cash-register-software/mcp/)
- 🆓 **Register for free**: [kash.click/free-pos-software](https://kash.click/free-pos-software/)

---

## 📋 License

© 2025 Net-assembly. [GNU General Public License v3.0](LICENSE)
