# Catalog and inventory

Use these three read-only tools with merchant OAuth at `/mcp` or with `SHOPID` and a managed `KASH_PARTNER_API_KEY` in STDIO. The connected shop determines the catalog, time zone and permissions. You can check them with `shop_get_capabilities`. The publisher endpoint `/mcp/partner` has its own tools.

| MCP tool | GET path under `/api/partner/v1` | Permissions |
| --- | --- | --- |
| `product_list` | `/products` | `catalog.read`. Add `purchase_costs.read` to select `buying_price` |
| `plu_get` | `/product-lookup` | `catalog.read` |
| `inventory_balances` | `/inventory/balances` | `catalog.read`. Add `purchase_orders.read` for `includeExpected: true` |

The two lists (`product_list` and `inventory_balances`) return `data` and `pagination.next_cursor`. Set `limit` between 1 and 200. While `next_cursor` is non-null, copy it into `cursor` and keep the shop, filters and field selection unchanged. Keep decimal strings intact when processing quantities or money.

## Read the quick list

For `data_list_products` on merchant OAuth, read `items`, then pass `nextCursor` as `cursor` until null. The page size is 1–50. The STDIO JSON export keeps its existing columns and returns rows in `data`. CSV and HTML exports are unchanged. Older servers can omit the new fields.

| Quick JSON list | `product_list` fields and `inventory_balances` | Meaning |
| --- | --- | --- |
| `deptID`, `deptName` | `department_id`, `department_name` | The quick ID is text. `"0"` means no department. The name can be null. |
| `stockThreshold` | `stock_threshold` | Effective threshold in stock units, or null when stock is untracked |
| `stockThresholdSource` | `stock_threshold_source` | `product` for an override, `default` for the shop setting, null for untracked stock |
| `stockAlert` | `stock_threshold_override` | Decimal string for an override, null for default or untracked |

For example, a shop default of 5 and a product override of 5 produce the same effective threshold. Check the source to distinguish them. The separate `plu_get` lookup retains its raw `stockAlert` convention, where zero means the shop default.

## Find a product

For an exact match, pass one of `id`, `barcode` or `internalReference` to `plu_get`. Send codes as text to keep leading zeroes.

```json
{"name":"plu_get","arguments":{"internalReference":"00-CF-21"}}
```

Read `data.id` and `data.internalID`. The latter is the internal reference. A null `stock` means the shop has disabled tracking. A stock of -1 indicates an untracked product. The optional `buyingPrice` depends on shop settings and licence. A lookup by internal reference also requires `purchase_costs.read` to return this field.

If the reply reports `ambiguous_barcode` or `ambiguous_internal_reference`, check the candidate `product_ids` in the error text. At most 200 IDs are shown. If `truncated` is true, use `product_list` with the same code and paginate. Verify the correct product using its ID before recording a delivery.

## Search and select fields

```json
{
  "name": "product_list",
  "arguments": {
    "supplierID": 13,
    "q": "Coffee",
    "expiryFrom": "2026-03-01",
    "expiryTo": "2026-04-01",
    "fields": ["name", "barcode", "internal_reference", "stock_status", "expiry_date"],
    "limit": 50
  }
}
```

- `q` searches names and short names, up to 120 characters. `barcode` and `internalReference` match exact codes up to 255 characters.
- `productID`, `departmentID`, `supplierID` and `stockStatus` also work on `inventory_balances`. IDs are positive integers except `departmentID` which allows zero. Product, supplier and material IDs can also be decimal strings such as `"21"`. A product can inherit its supplier from its department.
- `expiryFrom` includes the given date and `expiryTo` excludes it. The example covers March. Supplier and expiry filters require their corresponding shop options.
- Without `fields`, the tool returns `id`, `department_id`, `vat_id`, `unit_id`, `name`, `short_name`, `barcode`, `price`, `stock_quantity`, `currency`, `unavailable` and `shop_hidden`.
- With `fields`, the tool always includes `id` and returns the selected fields only. You can also select `internal_reference`, `supplier_id`, `stock_status`, `stock_threshold`, `expiry_date` and `buying_price`. Disabled options can give null values.
- Requesting `buying_price` without the required permissions or licence fails. When authorized, the field is omitted for products with no recorded buying price. Keep a missing cost distinct from a recorded zero.

## Find products at or below their threshold

```json
{
  "name": "product_list",
  "arguments": {
    "departmentID": 7,
    "atOrBelowThreshold": true,
    "fields": ["name", "barcode", "department_id", "department_name", "unit_id", "stock_quantity",
               "stock_status", "stock_threshold", "stock_threshold_source", "stock_threshold_override"]
  }
}
```

For current balances use `inventory_balances` with the same filters and omit `fields`. Both tools combine all filters. Set `atOrBelowThreshold` to true to include tracked products with quantity less than or equal to their effective threshold, including zero and negative stock. Omit it or use false to remove this restriction. The HTTP parameter is `at_or_below_threshold`.

A product with 5 units and an effective threshold of 5 matches this filter even though its status is `ok` and its balance has `alert: false`. Adding `stockStatus: "low"` excludes both equality and out-of-stock products. Review expected arrivals and existing drafts with `product_reorder_suggest` before deciding how many units to order.

## Separate current and expected stock

```json
{"name":"inventory_balances","arguments":{"stockStatus":"low","includeExpected":true}}
```

Check each product’s `tracked`, `quantity`, `unit_id`, `stock_threshold`, `alert` and `observed_at`. The `stock_status` values also apply to `product_list`.

| Value | Meaning |
| --- | --- |
| `untracked` | Shop tracking disabled or the product is untracked |
| `out` | Tracked quantity is zero or negative |
| `low` | Positive quantity below the effective alert threshold |
| `ok` | Positive quantity at or above the effective threshold |

A positive product threshold takes precedence over the shop default. Compare `version` only for the same shop, product and field selection. This SHA-256 digest covers the visible state and shop, excludes `observed_at` and does not lock the stock.

`includeExpected` defaults to false. Enable it with an active restocking profile to read `expected_quantity` separately. This sums outstanding product units on orders in `Commande` status across all suppliers and due dates, including overdue lines. Received quantities, receipts outside sales stock and abandoned quantities are excluded. These outstanding units are still on order.

The optional `stock_version` field is reserved and can be null. Current balances are snapshots. They do not explain past changes.

For supplier deliveries, follow [Purchases](purchases.md) to choose one receipt workflow. A product ID can identify the product on several orders. Use the actual order line ID when receiving against an order.

For new products and edits see [product management](product-writes.md).

Run the transport tests locally with `npm run build` followed by `node --import tsx --test tests/stock.test.mjs tests/oauth-mcp.test.mjs`.
