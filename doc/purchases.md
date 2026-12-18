# Purchases on the merchant connector

Use [merchant OAuth at `/mcp`](../README.md#choose-a-connection), or STDIO with `SHOPID` and a managed `KASH_PARTNER_API_KEY`. The publisher application endpoint `/mcp/partner` has a separate contract. The legacy shop key does not enable these tools.

Start with `purchase_capabilities` and an empty arguments object. Check `data.shop_id`, `actions`, `unavailable`, `destinations` and `limits` in the returned data. Also check `article_stock`, `material_tracking`, `direct_receipts`, `expense_entry`, `costs` and `cost_write` where present. Access depends on the shop, plan, user role, granted scopes and document state. Only use prices and totals that Kash returns.

## Receive a delivery

Choose one method for the shipment. Recording it twice would credit stock twice.

| Situation | Tool | Permissions |
|---|---|---|
| A Kash purchase order exists, even for a partial delivery | `purchase_order_receipt_preview` then `purchase_order_receive` | `purchase_orders.read`, `receipts.read` for preview and `receipts.write` to post. Material lines also require `materials.read` for preview and `materials.write` to post. |
| No order, only products in stock units | [`stock_receive`](../README.md#product-lookup-and-supplier-deliveries) | `catalog.read` and `catalog.write`, plus [price permissions](#record-a-product-price-on-a-direct-delivery) when needed |
| No order, detailed packs, materials or non-stock lines | [`purchase_direct_receive`](#raw-materials-and-mixed-orders) | `receipts.write` plus permissions for each line as described below |

### Receive against an order

1. Call `purchase_order_list` to find the order. The status filter accepts the API values `Precommande`, `Commande`, `PartiellementRecue`, `Recu`, `ReliquatClos`, `SansLivraison`, `Canceled` and `Epuise`. If multiple orders match the shipment, ask the user to select one.
2. Call `purchase_order_get` with `{"orderID":"18"}`. Read `data.actions`, `data.version` and `data.lines`. Match each delivered item by the order line's `id`. A [barcode or internal reference lookup](inventory.md) with `plu_get` identifies a product which may appear on several orders.
3. Preview the actual delivery. This MCP request previews two packs of three articles on line 51 and one pack of material on line 52 using its ordered pack size. Replace all IDs and the example version with the values from the read.

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "purchase_order_receipt_preview",
    "arguments": {
      "orderID": "18",
      "expectedVersion": "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
      "lines": [
        {"orderLineID": "51", "packs": "2", "packSize": "3"},
        {"orderLineID": "52", "destination": "material", "packs": "1"}
      ]
    }
  }
}
```

4. Check `result.isError` first. On success, inspect `result.structuredContent.data`. Show the user the `added`, `new_stock` and `remaining` quantities and the `remainder`. Preview makes no reservation. If `can_receive` is true and the user approves, pass the same arguments to `purchase_order_receive` with a fresh `idempotencyKey`. Include `confirmed: true` when posting through hosted merchant OAuth. Omit it on managed STDIO and on the preview.
5. Check the returned `data.id` with `stock_receipt_get` as `receiptID`. You can also search `stock_receipt_list` by order, supplier, product, material, origin, status or date. Each subsequent delivery needs a new key and the latest version.

Send 1–500 unique order lines. Use decimal strings with a dot for `packs` and `packSize` (up to six decimal places each). For articles the stock quantity must fit five decimal places, or be a whole number for pieces.

### Record a product price on a direct delivery

Use the following fields on `stock_receive.items[]` or on `purchase_direct_receive.lines[]` with `destination: "article"`. Leave them out for a delivery against a purchase order, a material or a non-stock line.

On hosted merchant OAuth, confirm the exact products, quantities and costs with the merchant before sending `confirmed: true`. A receipt records the cost of this delivery only. For a separate change to the product buying price, review its current version and confirm `product_update` with `catalog.read`, `catalog.write`, `purchase_costs.read` and `purchase_costs.write`.

| Intent | Fields | Additional permissions |
| --- | --- | --- |
| Add stock only | Omit both fields | None |
| Record a cost on this receipt | `"unitBuyingPriceHT": "1.2500"` | `purchase_costs.write` |
| Managed STDIO only — also replace the product’s default buying price | Specify the unit price and `"updateProductBuyingPrice": true` after explicit user approval | `purchase_costs.write`, `purchase_costs.read` and `catalog.read` |

Use a decimal **string** in shop currency before tax, per stock unit, with up to nine integer digits and four fractional digits. An explicit `"0"` sets a zero price. Omitting the price leaves it unspecified. Verify that purchase price management is enabled, the shop is eligible and the currency is known. The update flag defaults to false. It applies only to its own line.

This example records two boxes of six units at 1.25 each. It credits 12 units, records a total cost of 15.00 and leaves the product’s default buying price unchanged.

```json
{
  "name": "purchase_direct_receive",
  "arguments": {
    "supplier": "Example Mill",
    "lines": [
      {"destination":"article","productID":"8","packs":2,"packSize":6,
       "unitBuyingPriceHT":"1.25"}
    ],
    "confirmed": true,
    "idempotencyKey": "delivery-example-02"
  }
}
```

The MCP arguments use the same casing in both tools. In direct HTTP calls, `items` uses camelCase and `lines` uses `unit_buying_price_ht` and `update_product_buying_price`. Each direct delivery accepts 1–500 distinct lines within 65,536 bytes of UTF-8 JSON. Some deliveries reach the byte limit before 500 lines. Retry with exactly the original arguments, including prices, flags and key.

The write response describes the receipt without exposing prices. With `receipts.read` and `purchase_costs.read`, call `stock_receipt_get` using the returned receipt ID. On a priced article line with a positive quantity, look for `unit_buying_price_ht`, total `purchase_cost` and `cost_currency`. Check the same fields under `revisions[].changes[].before` and `after` for past corrections. Keep missing costs distinct from zero.

### Correct or cancel a receipt

Correcting quantities on a priced article line recalculates its total cost at the recorded unit price. Neither a correction nor cancellation restores an older buying price on the product card. Check the current product separately before changing that price.

Read `stock_receipt_get` again. Use the receipt's `version` (initially `"0"`) as `expectedVersion` and the receipt line IDs as `lineID`. These IDs are distinct from `orderLineID`. For `stock_receipt_correct`, include every active line with its corrected total `packs` and optional `packSize`. Zero removes a line. To reverse the whole receipt, call `stock_receipt_cancel`. For both actions, confirm the change with the user, send `confirmed: true` and a new `idempotencyKey`. Kash checks availability before adjusting stock and the linked order. Re-read both records to verify the result.

## Purchase orders and suppliers

The order list and details show the number of outstanding lines in `remaining_lines`. Barcodes require `catalog.read`. After replacing a draft, check `removed_line_ids`. Before archiving a supplier, review the product, department and order counts in `supplier_get` under `dependencies`, when permitted.

- Use `supplier_list` before creating a supplier. The `archived` filter accepts `"0"`, `"1"` or `"all"`. For a known homonym, use `allowDuplicate: true` only after user confirmation. A supplier update changes the fields supplied and leaves others untouched.
- Check `supplier_product_list` and `product_reorder_suggest` for the chosen supplier. Review expected arrivals and existing drafts before deciding how much to order.
- Use `purchase_order_create_draft` with `supplierID`, `leadDays`, `lines` and `idempotencyKey`. Each sale product line contains `productID`, `quantity` and the purchase price before tax in `unitPrice`. Replacing a draft requires **all** desired lines. A new draft neither transmits the order nor changes stock or product prices.
- On the hosted merchant connection, `purchase_order_pdf` returns a private link to the current supplier order or receipt. The merchant opens it in their own Kash session within ten minutes. Never fetch or forward it. Request a new link if the document changes. The local managed-key connection returns the filename, media type and private Base64 PDF. `purchase_order_mark_sent` records a dispatch already made by the user outside Kash. Neither tool sends a message or charges postage.
- To abandon undelivered quantities after a partial delivery, use `purchase_order_close_remainder`. Use `purchase_order_reopen_remainder` if they become expected again. An order can only be cancelled before receipt.
- Inspect unallocated stock and supplier lots with `purchase_stock_lot_list`. In `purchase_stock_valuation`, a missing cost is unknown. The totals cover all selected pages.

## Raw materials and mixed orders

Use `purchase_material_list` to look up a material, then `purchase_material_get` for current stock, unit, packaging, version and opening history. Check `material_tracking` in the shop capabilities. New materials start at zero. Use `purchase_material_update` with the current version to change a name, supplier or packaging. Supply `reorderThreshold` and `reorderTarget` together, or clear both with nulls.

- Confirm a one-time opening with the user before the first movement. `purchase_material_initialize` takes the opening quantity, exact unit, current version and optional total value before tax in `stockValue`. Use the shop currency. To value existing stock, `purchase_material_value` takes the observed quantity, unit, currency and **cost per stock unit** in `unitPurchaseCost`. Both calls require `confirmed: true`. Setting a value requires `purchase_costs.write`.
- Check pending and overdue deliveries and existing drafts with `material_reorder_suggest`. Review the proposed pack count and the supplier before placing an order. Read a current offer when a suggestion is stale.
- A draft may mix articles and materials from the same supplier. For materials pass `materialID`, the number of packs in `quantity`, the price per pack before tax in `unitPrice` and either `offerVersion` from the material or `suggestionVersion` from the reorder proposal. The proposal requires order read access. Material orders require `materials.read`. On receipt set `destination: "material"` on the correct order line. The pack size defaults to the order's pack size. Require `materials.write` for actual stock changes.

For a delivery without an order, choose **one** of `stock_receive` for simple product quantities or `purchase_direct_receive` for detailed lines. Confirm the quantities before posting. The detailed tool requires `confirmed: true` on both connections. Example arguments for two bags of flour and a non-stock delivery charge follow.

```json
{
  "supplier": "Example Mill",
  "lines": [
    {"destination":"material","materialID":"12","stockUnit":"kg","packs":2,"packSize":5,"purchaseCost":"24.50"},
    {"destination":"none","label":"Delivery","packs":1}
  ],
  "confirmed": true,
  "idempotencyKey": "delivery-example-01"
}
```

`purchase_direct_receive` requires `receipts.write`, plus `catalog.write` for an article line with `destination: "article"` and `productID` or `materials.write` for a material. Use one line per product or material. For articles, see [unit pricing](#record-a-product-price-on-a-direct-delivery). For materials, `purchaseCost` requires `purchase_costs.write` and represents the total for the whole line before tax. Omitting it makes the material valuation unknown. A non-stock line does not create an expense.

## Expenses and documents

Use `purchase_expense_list` to check the supplier name and reference before saving an expense outside stock. Totals cover all filtered results by currency. The due filter includes overdue bills. Use late to find only overdue bills. Enter the total including tax in the shop currency, for example `{"supplierName":"Workshop","label":"Service","category":"maintenance","documentDate":"2026-12-10","amount":"75.50","idempotencyKey":"service-01"}`. Review possible duplicates with the user before setting both `allowDuplicate` and `confirmed`.

Read the latest expense before recording a settlement. `purchase_expense_mark_paid` records a full payment already made, without transferring money. Confirm the date and optional method first. A paid expense created in one call also requires `expenses.settle`, `paidOn` and confirmation.

An authorized HTTP client can upload one private PDF, JPEG or PNG of at most 5 MiB as multipart field `file` to `POST /api/partner/v1/purchase-expense-files` for the same shop and operator. Use the resulting single-use reference as `fileRef` with `purchase_expense_attachment_add`, the latest version and explicit confirmation. Existing documents cannot be overwritten.

On the hosted merchant connection, `purchase_expense_attachment_get` returns a private Kash browser link valid for up to ten minutes. It follows the same sign-in rules as a supplier order PDF. The original attachment name stays in Kash.

On the local managed-key connection, `purchase_expense_attachment_get` returns metadata and a private reference for an authenticated download using the `X-Kash-File-Ref` header on the same expense attachment route. References expire after 15 minutes. Keep them out of URLs and logs. File bytes do not travel through MCP.

## Recipes and production

Use `production_recipe_list` and `production_recipe_get` to check the planned product, units and material references. Saving or replacing a recipe leaves stock unchanged. Replacement requires its latest version, a complete recipe and confirmation.

Preview actual quantities with `production_batch_preview`. A recipe needs `recipeID` and `recipeVersion`. You may provide the two complete lists instead or override the quantities in a recipe. A batch accepts up to 500 combined lines. This example uses 1.25 kg of material to produce two finished units.

```json
{
  "materials": [{"materialID":"12","stockUnit":"kg","quantity":"1.25"}],
  "products": [{"productID":"51","unitID":53,"quantity":"2"}]
}
```

Show shortages, projected stock and any available costs. Preview does not reserve anything. After approval, submit the same quantities with `confirmed: true` and `idempotencyKey` to `production_batch_create`. Kash checks availability and units, then updates input and output quantities together. The first credit enables tracking for an untracked product.

Read the last version with `production_batch_get` or pass `revisionID: 0` for the initial batch. Costs require purchase cost access and can be unknown. Correct with the complete final quantities. Cancellation returns materials and requires sufficient finished stock. Both require the current version and confirmation.

## Dispatch and reminder automation

Grant `purchase_orders.send` separately. For a complete order workflow also grant order read and write, supplier read and purchase cost read permissions.

For hosted merchant OAuth, the merchant reviews the recipient and exact text in Kash using each private `approval_url`. Show the link only to that merchant. A null link permits no send. Approval lasts at most ten minutes on the same connection. It authorizes one submission by the assistant. Stop on refusal or expiry. Managed-key STDIO keeps the full preview and a 15-minute window.

1. Call `purchase_order_dispatch_preview` with `{"orderID":"18","channel":"email"}` or select `postal`. Review the document, recipient, message, channel and charges. Postal delivery costs five credits. Email uses the shop's quota.
2. After explicit approval, call `purchase_order_dispatch` with the same order and channel, the returned `data.version` as `expectedVersion`, the single-use `data.confirmation` as `confirmation`, `confirmed: true` and a unique key. A draft becomes an order after acceptance.
3. For reminders, periodically query `purchase_order_list` with `late: true` and `remindable: true`. Inspect `purchase_order_reminder_list` for prior sends and the next eligible date. Pass up to 100 distinct IDs in `orderIDs` to `purchase_reminder_preview`. Show exclusions and outstanding quantities. Review each address and message separately. A batch with any missing approval is refused before dispatch. From `data.groups`, copy each approved group’s `confirmation` into `confirmations` for `purchase_reminder_send` with `confirmed: true` and a unique key. Kash sends one email per approved group. No recurring messages are scheduled.
4. Check every entry in `data.recipients` even on HTTP 200. Pass `data.id` as `dispatchID` to `purchase_dispatch_get`. A confirmed result means transport acceptance or a TEST simulation, as indicated by `simulated`. Only rejected groups are candidates for a fresh preview and approval. For pending or unknown outcomes, stop and reconcile the recipient reference with the mailbox or provider. Never automatically retry with a new key. Replaying the same key returns current status without contacting the provider.

## Supplier CSV review

An administrator can pass UTF-8 semicolon-separated text to `supplier_import_preview` using `csv` (up to 1 MiB and 500 rows). Keep the export column order. Leave the ID blank to create a record. Inspect additions, edits and omitted suppliers. Omitted entries are always retained. The API reserves `GET /suppliers/export` and `POST /suppliers/import` for managed keys. To apply an approved preview outside MCP, use the same operator and shop, identical CSV, the preview version as `expected_version`, `confirmed: true` and the HTTP idempotency header.

## Writes and retries

Give each purchase write a unique `idempotencyKey` of 1–128 ASCII letters, digits, `.`, `_`, `~` or `-`. The connector sends it in the HTTP `Idempotency-Key` header. Keep the arguments and key before sending. A timeout on the 15-second upstream call can leave the outcome unknown. Previews never transmit a document or modify stock. Dispatch and reminder previews store temporary approval tokens as hashes. Retrying after a timeout requires the same credential, key and arguments. `replayed: true` returns the original result or the latest dispatch status. On a version conflict, reread the resource, review the new state and use a new key for the revised operation.

Versioned changes require `expectedVersion` copied from the latest read. Inspect the tool input schema for `confirmed` and only set it to `true` after the user approves the precise operation. The connector checks this flag before submitting a request. The API independently enforces permissions, document versions and idempotency.

## Merchant API mapping

The PHP API applies a size limit in addition to the line count. Keep the serialized HTTP request body within 64 KiB for orders and receipts and 128 KiB for production. A request can reach the byte limit before 500 lines.

The table covers the 57 purchase tools. It gives base permissions. The extra permissions for materials, valuation, direct receipts and paid expenses depend on the input. All paths below are relative to `/api/partner/v1`. The connector derives `shop_id` from the connection. For date filters, `from` is inclusive and `to` exclusive. For paginated lists, pass `limit` from 1 to 200 and copy `pagination.next_cursor` to `cursor` while keeping the same filters. Input names use camel case, including `orderID`, `supplierID` and `receiptID`. Output fields keep the API names.

| MCP tool | HTTP operation | Required scopes |
|---|---|---|
| `purchase_capabilities` | `GET /purchase-capabilities` | Active merchant connection |
| `purchase_order_list` | `GET /purchase-orders` | `purchase_orders.read` |
| `purchase_order_get` | `GET /purchase-orders/{id}` | `purchase_orders.read` |
| `purchase_order_receipt_preview` | `POST /purchase-orders/{id}/receipt-preview` | `purchase_orders.read` + `receipts.read` |
| `purchase_order_receive` | `POST /purchase-orders/{id}/receipts` | `purchase_orders.read` + `receipts.write` |
| `stock_receipt_list` | `GET /stock-receipts` | `receipts.read` |
| `stock_receipt_get` | `GET /stock-receipts/{id}` | `receipts.read` |
| `supplier_list` | `GET /suppliers` | `suppliers.read` |
| `supplier_get` | `GET /suppliers/{id}` | `suppliers.read` |
| `supplier_create` | `POST /suppliers` | `suppliers.write` |
| `supplier_update` | `PATCH /suppliers/{id}` | `suppliers.write` |
| `supplier_archive` | `POST /suppliers/{id}/archive` | `suppliers.write` |
| `supplier_restore` | `POST /suppliers/{id}/restore` | `suppliers.write` |
| `supplier_product_list` | `GET /suppliers/{id}/products` | `suppliers.read` + `catalog.read` |
| `product_reorder_suggest` | `GET /product-reorder-suggestions` | `purchase_orders.read` + `catalog.read` |
| `purchase_order_create_draft` | `POST /purchase-orders` | `purchase_orders.write` |
| `purchase_order_replace_draft` | `PUT /purchase-orders/{id}/draft` | `purchase_orders.write` |
| `purchase_order_pdf` | `GET /purchase-orders/{id}/pdf` | `purchase_orders.read` + `purchase_costs.read` |
| `purchase_order_mark_sent` | `POST /purchase-orders/{id}/mark-sent` | `purchase_orders.write` |
| `purchase_order_cancel` | `POST /purchase-orders/{id}/cancel` | `purchase_orders.write` |
| `purchase_order_close_remainder` | `POST /purchase-orders/{id}/close-remainder` | `purchase_orders.write` + `receipts.write` |
| `purchase_order_reopen_remainder` | `POST /purchase-orders/{id}/reopen-remainder` | `purchase_orders.write` + `receipts.write` |
| `stock_receipt_correct` | `POST /stock-receipts/{id}/corrections` | `receipts.read` + `receipts.correct` |
| `stock_receipt_cancel` | `POST /stock-receipts/{id}/cancel` | `receipts.read` + `receipts.correct` |
| `purchase_stock_lot_list` | `GET /purchase-stock-lots` | `purchase_orders.read` + `catalog.read` |
| `purchase_stock_valuation` | `GET /purchase-stock-valuation` | `purchase_orders.read` + `purchase_costs.read` |
| `purchase_material_list` | `GET /purchase-materials` | `materials.read` |
| `purchase_material_get` | `GET /purchase-materials/{id}` | `materials.read` |
| `purchase_material_create` | `POST /purchase-materials` | `materials.write` |
| `purchase_material_update` | `PATCH /purchase-materials/{id}` | `materials.write` |
| `purchase_material_initialize` | `POST /purchase-materials/{id}/opening-stock` | `materials.write` |
| `purchase_material_value` | `POST /purchase-materials/{id}/valuation` | `materials.write` + `purchase_costs.write` |
| `material_reorder_suggest` | `GET /material-reorder-suggestions` | `materials.read` + `purchase_orders.read` |
| `purchase_direct_receive` | `POST /stock-receipts` | `receipts.write` |
| `purchase_expense_list` | `GET /purchase-expenses` | `expenses.read` |
| `purchase_expense_get` | `GET /purchase-expenses/{id}` | `expenses.read` |
| `purchase_expense_create` | `POST /purchase-expenses` | `expenses.write` |
| `purchase_expense_mark_paid` | `POST /purchase-expenses/{id}/settlement` | `expenses.read` + `expenses.settle` |
| `purchase_expense_attachment_get` | `GET /purchase-expenses/{id}/attachment` | `expenses.read` + `expense_files.read` |
| `purchase_expense_attachment_add` | `POST /purchase-expenses/{id}/attachment` | `expenses.write` + `expense_files.write` |
| `production_recipe_list` | `GET /production-recipes` | `production.read` |
| `production_recipe_get` | `GET /production-recipes/{id}` | `production.read` |
| `production_recipe_create` | `POST /production-recipes` | `production.write` |
| `production_recipe_replace` | `PUT /production-recipes/{id}` | `production.write` |
| `production_batch_list` | `GET /production-batches` | `production.read` |
| `production_batch_get` | `GET /production-batches/{id}` | `production.read` |
| `production_batch_preview` | `POST /production-batches/preview` | `production.read` + `materials.read` + `catalog.read` |
| `production_batch_create` | `POST /production-batches` | `production.write` + `materials.write` + `catalog.write` |
| `production_batch_correct` | `POST /production-batches/{id}/corrections` | `production.write` + `materials.write` + `catalog.write` |
| `production_batch_cancel` | `POST /production-batches/{id}/cancel` | `production.write` + `materials.write` + `catalog.write` |
| `purchase_order_dispatch_preview` | `POST /purchase-orders/{id}/dispatch-preview` | `purchase_orders.read` + `suppliers.read` + `purchase_costs.read` |
| `purchase_order_dispatch` | `POST /purchase-orders/{id}/dispatch` | `purchase_orders.send` + `purchase_orders.write` + `purchase_costs.read` |
| `purchase_order_reminder_list` | `GET /purchase-orders/{id}/reminders` | `purchase_orders.read` |
| `purchase_reminder_preview` | `POST /purchase-reminders/preview` | `purchase_orders.read` + `suppliers.read` |
| `purchase_reminder_send` | `POST /purchase-reminders/send` | `purchase_orders.read` + `purchase_orders.send` |
| `purchase_dispatch_get` | `GET /purchase-dispatches/{id}` | `purchase_orders.read` |
| `supplier_import_preview` | `POST /suppliers/import-preview` | `suppliers.read` + `suppliers.write` |
