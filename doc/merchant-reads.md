# Customer and sales reads

Use these eight read-only tools to verify a shop, identify a customer, find an invoice and explain its balance. They are available with merchant OAuth at `/mcp` and with `SHOPID` plus a managed `KASH_PARTNER_API_KEY` in STDIO. The publisher endpoint `/mcp/partner` has its own catalog. See [Choose a connection](../README.md#choose-a-connection).

| MCP tool | GET path under `/api/partner/v1` | Required permissions |
| --- | --- | --- |
| `shop_get_capabilities` | `/capabilities` | Authenticated shop |
| `customer_list` | `/customers` | `customers.read` |
| `customer_get` | `/customers/{id}` | `customers.read` |
| `order_list` | `/orders` | `sales.read`. Add `customers.read` for `customerID` and `payments.read` for `paymentMethodID` |
| `order_get` | `/orders/{order_id}` | `sales.read`. Add `customers.read` for `customer` and `invoices.read` for `documents` |
| `payment_list` | `/payments` | `sales.read`, `payments.read` |
| `receivable_list` | `/receivables` | `sales.read`, `payments.read` |
| `customer_statement` | `/customers/{id}/statement` | `sales.read`, `payments.read`, `customers.read` |

The server takes the shop from the connection. Reconnect in Kash to grant additional permissions. All examples below use fictitious data.

See [JSON writes](merchant-writes.md) to use `customer_get` versions and `order_get` line snapshots when editing records, or to preview and record a payment.

## Verify the shop and find a customer

```json
{"name":"shop_get_capabilities","arguments":{}}
```

Check `data.shop_id`, `name`, `siret` when available, `currency`, `timezone`, `opening_time` and `business_day` before making changes. Review `profile`, `scopes`, `options` and `limits`. The `actions` list and `unavailable` reasons reflect the current profile for the covered operations. The tool also returns [purchasing capabilities](purchases.md) when available. Check `tools/list` for the installed tools. Kash checks authorization again on each call.

```json
{"name":"customer_list","arguments":{"email":"sam+store@example.test","limit":10}}
```

Search by `email`, `phone`, `siret`, `barcode`, `groupID` or part of a first or last name with `q`. All supplied filters must match. Email matching ignores case. Formatted phone numbers keep their country prefix. Send SIRET and barcode as strings to keep leading zeros. SIRET accepts 14 digits separated by spaces, dots or hyphens. Phone and group searches respect the shop’s options.

The list retains Kash directory column names such as `nom`, `prenom`, `telephone`, `rcs` and `codeBarre`. The MCP projection omits the identity document number `pieceID`. Check all candidates before creating a customer. If several records match, confirm the intended customer.

```json
{"name":"customer_get","arguments":{"customerID":8}}
```

Read `fields`, `billing_address`, `delivery_address`, `delivery_same_as_billing` and `version`. A visible field with no recorded value is null. A name in `masked_fields` indicates a field the connection cannot read. Leave those fields unchanged when preparing edits. The existing `data_list_clients` tool still returns its directory format.

## Find a sale and inspect its contents

```json
{"name":"order_list","arguments":{"customerID":8,"invoiceNumber":87,"dateBasis":"business","from":"2026-03-01","to":"2026-04-01"}}
```

`order_list` searches current and archived sales. Additional filters include `orderID`, `sellerID`, `productID`, `deliveryMethodID`, `paymentMethodID` and `cashboxID`. Set `status` to `open` or `validated`. Filter `settlement` by `unpaid`, `partial`, `paid`, `credit`, `refund` or `zero`. For a collection list, use `receivable_list` below.

The shop opening time is the date boundary. The default `dateBasis` is `business`, using the value date for validated sales and creation date otherwise. Choose `created`, `planned` (value date) or `validated` to apply the period to that specific timestamp.

```json
{"name":"order_get","arguments":{"orderID":12,"include":["lines","taxes","discounts","customer","balance","documents"]}}
```

Pass the order’s `id` as `orderID`. The invoice number is a separate value. Without `include`, the result covers the lifecycle, history, state and `version`. Request a nonempty array of unique blocks to receive them together with the order header and a `snapshot_version`. Compare this version across reads of the same selection to detect a changed line even when prices match. The lifecycle `version` stays separate.

The customer block reflects the current visible record. The balance shows the order’s stored total less its recorded paid amount. The documents block links to [invoice metadata](partner-reads.md#invoice-documents). For the established sales workflow and signed PDF links, `order_detail` and `data_list_orders` keep their existing contracts.

Use [order documents](detailed-reads.md#retrieve-a-pdf) to list and download PDFs for an order. For aggregated VAT and sales, use the [detailed reports](detailed-reads.md#read-a-report) and include the final business date in `to`.

## Explain a balance

For live station and delivery queues, use [Preparation and delivery](operations.md). Paid tickets can still have pending lines. Only request the delivery address for a specific order when needed.

Use [`payment_get`](sales-lifecycle.md#inspect-a-payment-or-record-an-advance) with an individual payment ID for its allocation, source and any linked reversal. For a sale with credit notes, use [`order_return_list`](sales-lifecycle.md#return-all-or-part-of-a-sale) to check linked returns and remaining quantities.

```json
{"name":"payment_list","arguments":{"orderID":12,"from":"2026-03-01","to":"2026-04-01"}}
```

The payment ledger uses local payment dates. Optional filters include `orderID`, `customerID`, `paymentMethodID` and `cashboxID`. Each split payment has a separate row. Review `kind`, signed `amount`, `tendered_amount`, `change_amount` and `tip_amount`. References are masked. Reversal IDs are present only when a reliable link exists.

```json
{"name":"receivable_list","arguments":{"customerID":8,"dueFrom":"2026-03-01","dueTo":"2026-04-01","overdue":true}}
```

The list covers positive outstanding invoices. Quotes and cash drawer movements are excluded. All filters are optional. The invoice’s `remaining_due` already accounts for recorded payments. Applied store credit is a component of allocations. Subtracting it again would understate the debt. `due_basis` indicates whether the due date was calculated from the shop’s **current** terms or is unavailable. An unknown due date has no overdue status. Check the original terms before a reminder.

```json
{"name":"customer_statement","arguments":{"customerID":8,"from":"2026-03-01","to":"2026-04-01","limit":50}}
```

The statement requires both dates. Use `summary.opening_balance` and add the signed `balance_effect` from all pages to explain `summary.closing_balance`. For example, an opening balance of €0, an invoice of €12 and a €5 payment leave €7 due. The summary covers the whole period and repeats on each page. Keep `store_credit_now` separate from the historical balance. When `summary.complete` is false, investigate `undated_count` and `unreconciled_order_count` before using the result for collection.

## Dates, cursors and privacy

- Use local dates in `YYYY-MM-DD` format. Each range **includes** its start and **excludes** its end. Payments and statements use calendar dates. The separate [sales summary](partner-reads.md#sales-summary) includes its end date.
- For lists and statements, `limit` defaults to 50 and accepts 1–200. Copy `pagination.next_cursor` into `cursor` with the same shop and filters until it is null. Start over if the cursor is invalid.
- Amounts are decimal strings in the returned `currency`. Preserve the sign and precision.
- Use only the necessary customer filters. Upstream GET URLs can contain personal details. Exclude query strings from web server, proxy and diagnostic logs. The MCP tools discard raw upstream error messages.

Run the transport tests locally with `npm run build` followed by `node --import tsx --test tests/merchant-reads.test.mjs tests/oauth-mcp.test.mjs`.
