# Asynchronous Kash operations

The MCP server queues CSV or JSON Lines exports and prepares customer and catalog CSV imports through the Kash partner API. Existing synchronous tools remain available.

| Tool | Kash permission | Effect |
| --- | --- | --- |
| `export_sales_async` | `reports.read` | Queues a CSV of validated sales. Merchant OAuth requires `confirm: true`. |
| `export_data_async` | Depends on the type below | Queues a requested CSV or JSON Lines export with `confirm: true`. |
| `prepare_customer_import` | `customers.read` | Previews customer creation or updates and reports duplicate identifiers. |
| `confirm_customer_import` | `customers.read` and `customers.write` | Applies approved rows as an active manager or administrator. |
| `prepare_catalog_import` | `catalog.read` | Queues a preview of the catalog changes and line errors. |
| `confirm_catalog_import` | `catalog.write`, plus `catalog.read` for v2 | Queues application of a preview explicitly approved by the user. Pass `templateVersion: 2` for the extended template. Its application requires an active manager or administrator. |
| `get_async_operation` | Read permission for the type | Reads status and summary. |
| `get_async_operation_result` | Read permission for the type | Retrieves a file, manifest, file part or import result page. |

HTTP uses the OAuth consent for the selected Kash shop. Keep the same consent grant when following an operation. If you plan to apply an import, grant both `catalog.read` and `catalog.write` before creating its preview. For STDIO, set `SHOPID` and `KASH_PARTNER_API_KEY` to a managed key for the shop with the relevant permissions. The packaged CLI accepts these two variables. Starting `node build/stdio.js` directly also accepts `MCP_SHOPID` in place of `SHOPID`. Keep the existing `APIKEY` configuration if you use legacy STDIO tools. Keep credentials, preview tokens, catalog inputs and sales files private.

## Export sales

Request an export of validated sales starting on `from` up to the day before `to` in the shop's local business dates. The maximum range is 366 days. Specify `cashbox_id` to restrict the report to one cashbox.

On merchant OAuth, confirm the shop, business dates and optional cashbox with the merchant before setting `confirm: true`. The connector removes this field before it queues the export. For this tool over managed-key STDIO, omit `confirm`.

```json
{
  "name": "export_sales_async",
  "arguments": {
    "from": "2026-11-01",
    "to": "2026-11-08",
    "confirm": true,
    "idempotencyKey": "ef15a0ff-b47d-48a0-87d0-90fa288dab2d"
  }
}
```

Read the operation ID from `structuredContent.id`. Poll until the operation reaches `succeeded`, then request the result.

```json
{
  "name": "get_async_operation",
  "arguments": { "operationId": "0123456789abcdef0123456789abcdef", "operationKind": "export" }
}
```

```json
{
  "name": "get_async_operation_result",
  "arguments": { "operationId": "0123456789abcdef0123456789abcdef", "operationKind": "export" }
}
```

Read the CSV from the embedded MCP resource's `blob` field as Base64. The filename, media type and SHA-256 are in `structuredContent`. Use a client that supports embedded file resources if you want to save the file.

## Choose an export and retrieve its parts

With `export_data_async`, set `type`, `format` (`csv` by default or `jsonl`), `parameters`, `idempotencyKey` and `confirm: true`. All periods start on `from` and end just before `to`, up to 366 days or 360 for VAT. For catalog and customers, send `{}` or the listed filter.

| Type | Permissions | Period and optional filter |
| --- | --- | --- |
| `sales` | `reports.read` | Business days and `cashbox_id` |
| `sales_lines` | `sales.read` | Same range. Historical values including markers and credit note lines as stored |
| `payments` | `sales.read`, `payments.read` | Local payment dates and `cashbox_id` |
| `vat` | `reports.read` | Business days and `cashbox_id`. Check `complete` and `unallocated_order_count` |
| `purchase_orders` | `purchase_orders.read` | Order dates and `supplier_id`. Totals are excluded |
| `expenses` | `expenses.read` | Document dates and `status` (`all`, `due`, `late`, `paid`). Attachments are excluded |
| `customers` | `customers.read` | Optional `group_id` when groups are enabled |
| `catalog` | `catalog.read` | Optional `department_id`. Includes stock where enabled and excludes costs |

Purchasing exports also require access to the matching feature in the selected shop. CSV cells that could be interpreted as spreadsheet formulas receive a leading apostrophe. JSON Lines preserves the text.

```json
{
  "name": "export_data_async",
  "arguments": {
    "type": "expenses", "format": "jsonl",
    "parameters": { "from": "2026-11-01", "to": "2026-12-01", "status": "paid" },
    "idempotencyKey": "93770b1f-e7ca-432e-af29-b659fa90b455", "confirm": true
  }
}
```

In both tracking tools, pass `operationType` equal to the submitted type. Omitting it selects `sales` for exports and `catalog` for imports. For customer exports on the hosted merchant connection, the result contains a private `open_url` and `expires_at`. Only the merchant who authorized the connection can download the file in their signed-in Kash browser. Show the link only to that merchant. Never fetch or forward it. The link lasts up to ten minutes. For larger exports, read the part numbers, row counts and sizes from `parts`, then repeat the call with `part` for each file. Request a fresh link for the same operation if needed. Kash checks the file integrity before download.

Other exports and the local managed-key connection return an embedded file up to 4 MiB. For larger files it returns a manifest with `rows`, `size` in bytes, `sha256`, `expiresAt` and `parts`. Repeat the call for each numbered part. Each resource has a distinct URI. Resume at the first missing part, concatenate decoded bytes in order, and check the whole file's SHA-256. Only the first CSV part has a header. A maximum of 32 parts of 4 MiB each applies.

```json
{
  "name": "get_async_operation_result",
  "arguments": {
    "operationId": "0123456789abcdef0123456789abcdef",
    "operationKind": "export", "operationType": "expenses", "part": 1
  }
}
```

## Preview and apply customer or catalog imports

Both tools accept up to 1,000 data records. Optionally supply `columns` in CSV header order. Customer imports use `templateVersion: 1`. Omit `id` or leave it blank to create a record, and specify a shop customer ID to update it. A matching phone, email, barcode or company registration number can reject a creation. Empty cells leave existing fields unchanged. No marketing consent is granted. The accepted customer columns are `id,nom,prenom,email,telephone,telephone2,rcs,numtva,codeBarre,adresseligne1,adresseligne2,commentaireadresse,codepostal,ville,pays`. Shop requirements and the second phone setting apply.

```json
{
  "name": "prepare_customer_import",
  "arguments": {
    "templateVersion": 1, "columns": ["nom", "email"],
    "contentBase64": "bm9tLGVtYWlsCkRlbW8sZGVtb0BleGFtcGxlLm9yZwo=",
    "idempotencyKey": "730e6674-879c-4220-8d90-f679496babbb"
  }
}
```

Use the same review flow shown below with `operationType: "customers"` and `operationKind: "import"`. After explicit approval use `confirm_customer_import` with `operationId`, `previewToken` and `apply: true`. Grant both customer scopes before starting. The worker checks for concurrent edits and reports any version conflicts by row.

For `prepare_catalog_import`, `templateVersion: 2` accepts three additional optional columns. `barcode` preserves leading zeros, with a blank value clearing the code. `unit_id` sets the unit on creation or repeats the current unit. `shop_hidden` accepts 0 or 1. Omit a column to keep its existing value. The original template remains the default.

Encode the original CSV bytes as Base64. Kash accepts up to 1 MiB decoded, UTF-8 with an optional BOM, and comma, semicolon or tab delimiters. The required headers are `reference`, `name`, `price`, `vat_id`, and `department_id`. The `id` header is optional. Use VAT and department IDs from the selected shop. The example encodes one sample article.

```json
{
  "name": "prepare_catalog_import",
  "arguments": {
    "contentBase64": "cmVmZXJlbmNlO25hbWU7cHJpY2U7dmF0X2lkO2RlcGFydG1lbnRfaWQKREVNTy0wMTtDb2ZmZWU7My41MDsxOzQK",
    "idempotencyKey": "80335a18-fd9e-4f0b-849a-7548b4929d65"
  }
}
```

Poll `get_async_operation` with the returned ID and `operationKind: "import"`. At `awaiting_confirmation`, read the summary and preview token. Fetch the preview rows and review planned changes and errors with the user.

```json
{
  "name": "get_async_operation_result",
  "arguments": {
    "operationId": "fedcba9876543210fedcba9876543210",
    "operationKind": "import",
    "limit": 100
  }
}
```

For every additional page, send its preceding `nextAfter` value as `after`. A null value marks the last page. If the user approves applying the valid rows from this preview, use the confirmation tool for the matching type.

```json
{
  "name": "confirm_catalog_import",
  "arguments": {
    "operationId": "fedcba9876543210fedcba9876543210",
    "previewToken": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    "apply": true
  }
}
```

Poll the same operation again and retrieve its result pages. They show what happened on each line, including errors. The preview alone leaves the catalog untouched.

## Status and retries

`queued` and `running` indicate work in progress. `awaiting_confirmation` means the import preview is ready for review. `succeeded`, `partial`, `failed` and `expired` are terminal. For `partial`, some import rows succeeded or were skipped and others failed. If every catalog row was rejected in the preview, the operation is `failed` and its result lists the errors. Read the status for the reason an operation failed.

A preview can be confirmed for 24 hours. Terminal results are available for 24 hours, then the expired record remains visible for seven more days. See `expiresAt` on the operation.

If the network drops after a submission, retry with the original idempotency key and the same arguments to recover the same operation. Use a fresh key for a new export or preview. If confirmation times out, check status first. A repeat confirmation using the same operation ID and preview token does not reapply rows.
