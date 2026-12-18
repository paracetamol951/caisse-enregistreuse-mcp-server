# Webshop and shipping

These tools use the connected merchant shop on `/mcp` or the shop configured with `SHOPID` and `KASH_PARTNER_API_KEY` in STDIO. The routes below are relative to `/api/partner/v1`. Substitute real shop identifiers and dates in the examples. Check `shop_get_capabilities` for current permissions.

| Tool | HTTP operation | Required permissions |
| --- | --- | --- |
| `webshop_status_get` | `GET /webshop/status` | `settings.read` |
| `webshop_opening_hours_get` | `GET /webshop/opening-hours` | `settings.read` |
| `fulfillment_availability` | `POST /fulfillment/availability` | `settings.read`, `catalog.read` |
| `delivery_quote` | `POST /delivery-quotes` | `settings.read`, `catalog.read` |
| [`calculate_cart`](cart-quotes.md) | `POST /cart-quotes` | `catalog.read`, plus `customers.read` for a customer and `settings.read` for a register or zone |
| `shipment_list` | `GET /shipments` | `sales.read` |
| `order_shipment_get` | `GET /orders/{order_id}/shipment` | `sales.read`, plus `customers.read` for the address |
| `order_shipment_update` | `PUT /orders/{order_id}/shipment` | `sales.write`, `sales.read`, `settings.read` |

## Check online ordering

```json
{"name":"webshop_status_get","arguments":{}}
```

Check `published`, `open_now` and `accepting_orders` separately. Use `checked_at`, `timezone`, the available methods and `reasons` when explaining a refusal. A published shop may still reject orders outside its opening hours or when its cart is disabled.

```json
{"name":"webshop_opening_hours_get","arguments":{}}
```

Read weekly `days` and their `periods` in shop-local time. Monday is 1 and Sunday is 7. Check the scheduling mode, minimum lead time, slot length and maximum booking horizon. An empty `exceptions` array means no exceptions are supplied. Use the availability calculation for a specific cart and date.

## Find a time and quote delivery

```json
{
  "name": "fulfillment_availability",
  "arguments": {
    "delivery_method_id": 1,
    "from": "2030-03-11",
    "days": 2,
    "zone_id": 3,
    "lines": [{"item_id": 17, "quantity": 2, "variant_ids": [42]}]
  }
}
```

Choose a local start date within the shop’s 31-day horizon and request 1 to 7 days. Use a configured method from `webshop_status_get`. For method 1 supply a zone when the shop uses zones. For method 5 supply `pickup_point_id` if managed pickup points are enabled. Use ordinary catalog lines with optional variants. Review `slots`, `excluded` and `reasons`. The result never holds a time or reserves stock.

```json
{
  "name": "delivery_quote",
  "arguments": {
    "amount": "12.00",
    "scheduled_at": "2030-03-11T12:15:00+01:00",
    "zone_id": 3
  }
}
```

Use the gross amount before delivery. The webshop checks the order minimum before adding the automatic delivery fee. A surcharge cannot make an otherwise insufficient amount eligible. Send an RFC 3339 time with an offset and seconds set to `00`.

The hosted merchant connector requires the shop’s `zone_id`. Use 0 only for a destination known to be outside all zones. If the zone is unknown, check it in Kash. The connector rejects GPS coordinates. With a managed API key over STDIO the existing `address` option remains available as an alternative to `zone_id`.

Check `eligible`, `minimum`, `fee`, `total`, `currency`, `valid_until` and `reasons`. A successful estimate expires after five minutes or at the handoff time, whichever comes first. Missing fees or totals do not imply free delivery. A `cart_required` reason calls for [cart pricing](cart-quotes.md) with the actual items. Its gross total already includes applicable fees. Recheck at checkout. [Order handoff planning](operations.md) requires its own version and confirmation.

## Pack a shipping order

```json
{"name":"shipment_list","arguments":{"from":"2030-03-11","to":"2030-03-13","limit":25}}
```

The date range uses local calendar dates, including `from` and excluding `to`. Sent orders are excluded by default. Filter `status` with `todo`, `prep`, `pack`, `label`, `handover`, `sent` or `issue`. Filter `progress` with `empty`, `partial`, `packed` or `unknown`. Pass `pagination.next_cursor` as `cursor` with the same filters to read another page. Page sizes range from 1 to 200. Status describes Kash’s internal shipping workflow. Check the carrier separately for tracking.

```json
{"name":"order_shipment_get","arguments":{"order_id":12}}
```

Check `lines`, `remaining_quantity`, existing `parcels`, `sent_parcels` and `version`. Only request `include_address: true` when needed. This requires an authorized active operator and customer access. Queues and write receipts withhold addresses. Older parcels recorded as free text can have unknown quantities. Check them in Kash. Never assume that null quantities are available.

```json
{
  "name": "order_shipment_update",
  "arguments": {
    "order_id": 12,
    "expected_version": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "parcels": [
      {"weight_kg": "0.500", "lines": [{"line_id": 7, "quantity": "1.00"}]},
      {"weight_kg": "0.650", "lines": [{"line_id": 7, "quantity": "1.00"}]}
    ],
    "confirm": true,
    "idempotency_key": "pack-12-01"
  }
}
```

**This replaces the entire parcel composition.** Include any parcels that should remain. Use order line IDs, with a single quantity per line inside each parcel. The example splits two units across two parcels. Enter decimal strings for quantities and weights in kilograms. Use 1 to 50 parcels, 1 to 100 lines per parcel, up to 500 line entries overall. Each weight is between 0 and 1000 kg with up to three decimals. Each quantity is positive with up to five decimals.

An active administrator or manager must review the full composition before confirmation. Copy the version from a fresh read and use a new key. After a timeout, retry with identical arguments and key in the same shop and profile. A replay returns the original receipt with `replayed: true`. On conflict, reload and obtain fresh approval. Recheck remaining quantities after saving. Parcels at the label, handover or sent stage, and packages of uncertain composition, require review in Kash. Keep the generated contents text within 1000 bytes per parcel. Saving does not buy postage, send a notification or mark the parcel as dispatched.
