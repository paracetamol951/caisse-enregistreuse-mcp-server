# Products and options

Use a managed key in `KASH_PARTNER_API_KEY` for STDIO, or connect the merchant account through OAuth. Check the shop and grants with `shop_get_capabilities` before proposing a change. The connected shop provides the product catalogue and determines the currency. The identifiers below are examples.

| Tool | Purpose | Required permissions |
| --- | --- | --- |
| `product_unit_list` | Read product unit IDs, symbols and inventory precision | `catalog.read` |
| `product_options` | Resolve the active choices for one product | `catalog.read` |
| `product_dependencies` | Check whether a product can be withdrawn | `catalog.read` |
| `product_create` | Create one product, subject to the active product quota | `catalog.write` and `catalog.read` |
| `product_update` | Change selected fields and return the new version | `catalog.write` and `catalog.read` |
| `product_archive` | Withdraw the product from sale and preserve history | `catalog.write` and `catalog.read` |

An active administrator or manager must authorize writes. Before each write, show the user the selected shop, product and exact changes. Set `confirm: true` only after approval. Use a fresh `idempotency_key` for each intent. Use 8 to 128 characters, starting with an ASCII letter or digit. Later characters may also include underscores, dots, colons or hyphens.

## Create a product

Check for an existing product by barcode and internal reference. Use the shop’s department and VAT IDs. Call `product_unit_list` with `{}` to choose a unit. The returned `precision` applies to stock quantities. Unit 53 represents whole pieces. Other units support up to five decimal places.

The following example creates a product with `product_create`.

```json
{
  "confirm": true,
  "idempotency_key": "product-create-42-001",
  "fields": {
    "name": "Green tea 100 g",
    "price": "4.30",
    "vat_id": 2,
    "department_id": 12,
    "unit_id": 53,
    "internal_reference": "TEA-100",
    "barcode": "0012345678905",
    "shop_hidden": false
  }
}
```

- Supply `name`, `price`, `vat_id` and `department_id` on creation. Use 0 for no explicit VAT or department assignment. The default `unit_id` is 53.
- Use up to 100 characters for the name and 64 for each code. Preserve leading zeroes. An empty string clears a code. Do not include surrounding whitespace or control characters. An existing active product with the same nonempty code blocks creation.
- Send sale prices as nonnegative decimal strings with at most nine integer digits and two decimal places. The optional `buying_price` allows four decimal places and also requires `purchase_costs.read`, `purchase_costs.write`, an eligible licence and purchase cost tracking. The receipt omits the cost amount.
- Confirm online visibility with the merchant. An active storefront may show a new product immediately unless `shop_hidden` is `true`. On update, omitting this field preserves visibility. Price changes may appear online immediately. Restore an unavailable product in Kash before changing its visibility.
- Individual stock tracking starts disabled. Never put stock quantities in `fields`. Record supplier deliveries in [Purchases](purchases.md). Check current quantities with [inventory_balances](inventory.md#separate-current-and-expected-stock).

## Resolve options and edit a record

Call `product_options` with `{"product_id":25}`. Read `data.groups` in order. A product group overrides the department group at the same slot. Empty groups and unavailable choices are omitted. Select one active choice per reached group, using its signed `unit_supplement`. Stop when a selected choice has `ending: true`. Supply choice IDs as `variant_ids` to `calculate_cart` for final pricing.

Check the current product. Copy `data.version` from `product_dependencies` or `product_options` with the same shop and grants. Replace the illustrative version in this `product_update` example.

```json
{
  "product_id": 25,
  "expected_version": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "fields": { "price": "4.50", "shop_hidden": true },
  "confirm": true,
  "idempotency_key": "price-42-25-001"
}
```

Omit fields that should remain unchanged. Review `data.fields`, `data.changed_fields` and `data.version`. An empty change list means the submitted values already matched. Product versions exclude inventory quantities.

## Archive and recover

Call `product_dependencies` with `{"product_id":25}`. If `data.can_archive` is false, review `data.blockers`. Remaining stock, packs, open sales, pending supplier orders and production recipes block withdrawal or unit changes. Open sales can also block department changes. The value `restricted_dependency` masks details outside the granted permissions. Check with an authorized manager before continuing.

After approval, call `product_archive` with `product_id`, `expected_version`, `confirm: true` and a new `idempotency_key`. The server rechecks usage before withdrawal. The receipt includes `data.id` and `data.archived: true`. Historical sales remain available.

After a timeout, retry with identical credentials, key and arguments. A successful replay sets `replayed: true`. On `version_conflict`, read the latest values, review the new changes with the user and obtain fresh approval. On `idempotency_conflict`, reconcile the original operation before proceeding.
