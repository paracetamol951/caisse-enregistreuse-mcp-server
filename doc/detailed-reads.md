# Detailed reports and order documents

Use the merchant connection at `/mcp`, or configure `SHOPID` and a managed `KASH_PARTNER_API_KEY` for STDIO. Check `shop_get_capabilities` first. The connection supplies the shop and credentials. Publisher applications use a separate set of tools.

| MCP tool | GET path under `/api/partner/v1` | Required permissions |
| --- | --- | --- |
| `report_vat` | `/reports/vat` | `reports.read` |
| `report_sales_breakdown` | `/reports/sales-breakdown` | `reports.read`, plus `settings.read` when `axis` is `seller` |
| `order_document_list` | `/orders/{order_id}/documents` | `sales.read` and `invoices.read` |
| `order_document_download` | `/orders/{order_id}/documents/{document_id}` | `sales.read` and `invoices.read` |

## Read a report

Pass `from` and `to` as **inclusive** business dates in YYYY-MM-DD format, covering 1 to 360 days. To check a single day, use the same date twice. The optional signed integer `cashRegisterID` maps to the HTTP filter `cash_register_id`. Omit it for all registers.

```json
{"name":"report_vat","arguments":{"from":"2026-03-01","to":"2026-03-31","cashRegisterID":2}}
```

The `data` rows contain a VAT `rate`, a `taxable_amount` and signed `net_amount`, `vat_amount`, `gross_amount` and `order_count`. Read `kind` before using the base. Standard and margin tax use different bases. A historical amount that cannot be assigned to a rate can appear under `unallocated` with a null rate and base. Keep that amount separate. Check `summary.totals`, `summary.rounding_adjustment`, `summary.unallocated_order_count` and `summary.complete` before using the result.

```json
{"name":"report_sales_breakdown","arguments":{"from":"2026-03-01","to":"2026-03-31","axis":"product","top":20,"limit":10}}
```

Group by `product`, `department`, `seller`, `channel` or `hour`. Each row includes a `key`, order count, gross sales, signed refunds and net sales. Product and department rows can include signed quantities. Treat a null key as an unallocated amount. A channel can be `register`, `webshop`, `webservice` or `other`. An hour is a two-digit local hour.

Results are ranked by net sales. The optional `top` limits the ranked selection to 1–1,000 groups. The optional `limit` controls page size from 1 to 200, default 50. Pass the previous `pagination.next_cursor` in `cursor` with the same filters and stop at null. Read `summary.group_count` before the top cut and `summary.totals` for the whole report. Never add those totals again for each page. One order can contribute to multiple product groups.

Both reports return decimal strings. Preserve their precision. Use `summary.currency`, `summary.business_day`, `summary.timezone` and `summary.period` to compare against [sales_summary](partner-reads.md#sales-summary). For [individual sales](merchant-reads.md), the end date is exclusive.

## Retrieve a PDF

Look up the sale with [order_list](merchant-reads.md) and pass its order ID. The invoice number is a separate field. The connector accepts a positive integer or a decimal string within JavaScript’s safe integer range.

```json
{"name":"order_document_list","arguments":{"orderID":100}}
```

Inspect `data.documents` and choose a row with `availability` equal to `available`. Depending on the order, document IDs can be `quote`, `order_form`, `delivery_note`, `priceless_receipt`, `expense_note` or `pdf`. The ID `pdf` selects an invoice or credit note, including Factur-X where available. To review a linked credit note, use its own order ID from [list_invoice_documents](partner-reads.md#invoice-documents).

```json
{"name":"order_document_download","arguments":{"orderID":100,"documentID":"quote","version":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}}
```

Replace the example `version` with `data.version` from the list. This optional value lets the connector discard a document if the order has changed. In that case list the documents again. The connector constructs the authenticated request from the two IDs and accepts no download URL.

### Hosted merchant connection

The result contains `order_id`, `document_id`, `version`, `open_url` and `expires_at` under `structuredContent.data`. Show the link only to the connected merchant. Keep the PDF in Kash. Never fetch the URL, forward it to a customer or use `download_path` to bypass the browser step.

The user opens the link in a browser signed into the same personal Kash account. It expires within 10 minutes, at access token expiry or on revocation, whichever comes first. Kash rechecks the account, shop, permissions and document version before download. If the order has changed, list its documents again and confirm the new version.

With `invoices.read`, legacy order details and successful sale operations may also include a private `document_url` for the current sale document. These links follow the same session and time restrictions. They open the current version of the sale. Use the list and download tools above to select a specific version.

### Local connection with a managed API key

The tool returns file metadata under `structuredContent.data` and the PDF as an embedded MCP resource. Decode `resource.blob` from Base64. The metadata includes the file name, byte size, content type, order and document IDs, order version and SHA-256 digest. The version describes order state. The digest covers the exact downloaded bytes.

The local MCP limits PDFs to **4 MiB** and verifies their type, size and digest before returning any bytes. Larger documents up to 50 MiB require a direct authenticated API request to the listed `download_path`. Keep the credentials in the authorization header. A missing file, unavailable source or failed check returns an MCP error without attaching any document. Requesting the file does not send it to the customer.
