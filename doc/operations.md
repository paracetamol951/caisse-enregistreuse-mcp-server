# Preparation and delivery

Use merchant OAuth on `/mcp` or STDIO with `SHOPID` and `KASH_PARTNER_API_KEY`. Start with `shop_get_capabilities` and verify the shop, time zone and granted actions. The connection supplies the shop for every tool. Examples use fictional orders and versions. Substitute the current shop’s IDs and a fresh version before requesting approval.

The [OpenAPI contract](https://kash.click/openapi-partner-v1-fulfillment.json) describes the HTTP routes under `/api/partner/v1`.

| MCP tool | HTTP | Required permissions |
| --- | --- | --- |
| `preparation_station_list` | `GET /preparation/stations` | `sales.read` |
| `preparation_order_list` | `GET /preparation/orders` | `sales.read` |
| `order_line_preparation_update` | `PATCH /orders/{order_id}/lines/{line_id}/preparation` | `sales.write`, `sales.read`, `catalog.read` |
| `courier_list` | `GET /couriers` | `settings.read` |
| `delivery_list` | `GET /deliveries` | `sales.read` |
| `order_fulfillment_get` | `GET /orders/{order_id}/fulfillment` | `sales.read`, plus `customers.read` for `include_address: true` |
| `order_fulfillment_update` | `PUT /orders/{order_id}/fulfillment` | `sales.write`, `sales.read`, `customers.read`, `settings.read` |
| `delivery_transition` | `POST /deliveries/{order_id}/transitions/{action}` | `sales.write`, `sales.read`, `settings.read` |

For changes, obtain explicit user approval and verify the active administrator or manager profile. Save the arguments and a unique `idempotency_key` for each change. Use 8 to 128 characters beginning with a letter or digit and containing letters, digits, underscores, dots, colons or hyphens. After a network failure retry with the identical arguments, shop, actor and key. A repeated success returns `replayed: true`. If Kash reports `version_conflict`, reload the current order, review the proposed change again and obtain approval before making a new request.

## Work through a station queue

Use `preparation_station_list` to choose a station by ID and position. Check whether the shop requires manual dispatch, validation, step markers or automatic completion.

```json
{"name":"preparation_station_list","arguments":{}}
```

Filter `preparation_order_list` by `station_id`, `step`, `status`, `from` and `to` as needed. The preparation window uses shop-local time **without a UTC offset**. The start is inclusive and the end exclusive. The default `pending` filter shows outstanding lines. `prepared` and `all` show prepared lines or both states within tickets still in the active queue. A paid ticket can still need preparation.

```json
{
  "name": "preparation_order_list",
  "arguments": {
    "station_id": 2,
    "step": 1,
    "status": "pending",
    "from": "2030-05-06T11:00:00",
    "to": "2030-05-06T15:00:00",
    "limit": 50
  }
}
```

Follow `priority` in the queue. Review each line’s name, quantity, instructions, step and status. A marker has `kind: "marker"` and `station_id: null`. Use the current active station for a shared marker and complete the preceding items before advancing.

Copy the ticket’s `version` from the queue. Confirm the specific item and stock effects before calling `order_line_preparation_update`. If a draft requires automatic validation, ask the operator to validate it separately using the [order workflow](sales-lifecycle.md#validate-a-quote-or-manage-preparation) when eligible.

```json
{
  "name": "order_line_preparation_update",
  "arguments": {
    "order_id": 12,
    "line_id": 7,
    "station_id": 2,
    "status": "prepared",
    "expected_version": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "confirm_stock": true,
    "confirm": true,
    "idempotency_key": "prep-12-7-station2"
  }
}
```

Read `remaining_lines` across the ticket. `completed` is true only when the last line finishes and the shop closes preparation automatically. A line update can leave another station’s work pending. For `step_blocked` reload the preceding step. If finishing triggers automatic notifications, follow the register workflow.

Both preparation and delivery queues accept `limit` from 1 to 200. For more results, pass the previous `pagination.next_cursor` as `cursor` while keeping the shop and filters unchanged. Stop at a null cursor.

## Plan a handoff

Inspect the existing method, time, fee, total, status and version with `order_fulfillment_get`. Only add `include_address: true` if an authorized operator needs the delivery address or instructions. The detail requires `customers.read` and an active administrator or manager for that option. Queues and write receipts omit personal details.

For a validated sale, `total` is the recorded amount. If a surcharge rule has been renamed, disabled or deleted, `fee` may omit historical charges. Use the original receipt for reconciliation.

```json
{"name":"order_fulfillment_get","arguments":{"order_id":17}}
```

Use an open, unpaid order with items, before validation and preparation. Choose an enabled method and a future slot in **RFC 3339 with a UTC offset** and seconds set to `00`. Review the proposed fee and gross total including the fee. Copy the fulfillment detail’s `version`.

| Method | When to use it |
| --- | --- |
| 0 | Takeaway |
| 1 | Courier delivery to an existing address within the shop’s delivery rules and minimum amount |
| 2 | Dining in when service without a table is enabled |
| 3 | Drive-through |
| 4 | Counter service |
| 5 | Pickup location. Supply `pickup_point_id` only when the shop manages pickup locations. The ID is then required. |
| 6 | Parcel shipment to an existing address. Check `shipping_status` in the detail. |

```json
{
  "name": "order_fulfillment_update",
  "arguments": {
    "order_id": 17,
    "delivery_method_id": 1,
    "scheduled_at": "2030-05-06T12:30:00+02:00",
    "expected_fee": "2.00",
    "expected_total": "14.00",
    "expected_version": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    "confirm": true,
    "idempotency_key": "handoff-17-schedule-1"
  }
}
```

If `price_changed` is returned, review the recalculated fee and gross total with the user. Confirm the revised plan before resubmitting. For `dedicated_flow` complete the change at the register.

## Assign, release or complete a delivery

Read `courier_list` to identify couriers. The response provides `id`, `nom`, `prenom` and `statut`. The courier must have a positive status for any action. Status 2 prevents a new assignment.

```json
{"name":"courier_list","arguments":{}}
```

The existing `data_list_delivery_men` alias uses the same JSON endpoint with fields represented as strings. In STDIO it prefers a managed `KASH_PARTNER_API_KEY` and accepts a managed `APIKEY` for the base alias. The legacy key cannot read couriers. In OAuth, explicit CSV and HTML formats still use the original export. `data_list_delivery_methods` lists the shop’s handoff methods in OAuth.

Use `delivery_list` to see the open queue of validated orders for methods 1, 5 and 6 by default. Optional filters include `status` (`available`, `assigned`, `completed`), `courier_id`, `delivery_method_id`, `zone_id`, `pickup_point_id`, `from` and `to`. The start is inclusive and the end exclusive. A completed delivery requires the `completed` status filter. An assignment held by a register operator can have `status: "assigned"` with `courier_id: null`. Manage it at the register.

```json
{
  "name": "delivery_list",
  "arguments": {
    "status": "available",
    "delivery_method_id": 1,
    "from": "2030-05-06T11:00:00+02:00",
    "to": "2030-05-06T15:00:00+02:00"
  }
}
```

For shared courier delivery, choose a validated order with method 1 and completed preparation. Read `order_fulfillment_get` again, confirm the courier and use `claim` on an available order.

```json
{
  "name": "delivery_transition",
  "arguments": {
    "order_id": 12,
    "courier_id": 7,
    "action": "claim",
    "expected_version": "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
    "confirm": true,
    "idempotency_key": "delivery-12-claim-7"
  }
}
```

A successful claim returns `assigned`. Only the assigned courier can be specified for `release` (returns the order to `available`) or `complete` (records `completed`). Use a fresh version, approval and key for each action. If another courier has already claimed the delivery, reload the assignment before acting. Handle notifications and sale webhooks at the register when Kash returns `dedicated_flow`.

Record the returned `changed_at` and verify the result. Physical delivery never collects or records a payment. Use the [payment workflow](merchant-writes.md#preview-and-record-payments) separately when money has actually been received.
