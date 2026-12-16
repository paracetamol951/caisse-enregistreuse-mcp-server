# Agenda appointments

Use [merchant OAuth or managed-key STDIO](../README.md#choose-a-connection). Select the shop and explicitly enable the Agenda permissions. Check `shop_get_capabilities` for the actions available to the connected profile. The publisher connector has a separate catalog. For business events and sales comparisons use the [activity timeline](timeline.md).

| MCP tool | HTTP path under `/api/partner/v1` | Required permissions |
| --- | --- | --- |
| `agenda_service_list` | `GET /agenda/services` | `agenda.read` |
| `agenda_staff_list` | `GET /agenda/staff` | `agenda.read` |
| `agenda_appointment_list` | `GET /agenda/appointments` | `agenda.read` |
| `agenda_appointment_get` | `GET /agenda/appointments/{order_id}` | `agenda.read` |
| `agenda_availability` | `POST /agenda/availability` | `agenda.read` |
| `agenda_appointment_create` | `POST /agenda/appointments` | `agenda.write`, `agenda.read`, `sales.write`, `sales.read`, `catalog.read` |
| `agenda_appointment_update` | `PATCH /agenda/appointments/{order_id}` | `agenda.write`, `agenda.read` |
| `agenda_appointment_transition` | `POST /agenda/appointments/{order_id}/transitions/{action}` | `agenda.write`, `agenda.read` |

An optional `customer_id` on creation also requires `customers.read`. On an appointment detail, Kash can include a linked customer's ID and name with `customers.read` and recorded deposits with `payments.read`. An omitted deposit gives no information about the amount paid.

The connection supplies `shop_id` and the operator. Administrators and managers can consult the team calendar. Sales staff are restricted to their own calendar. Preparation and delivery profiles have consultation access only, with delivery orders restricted to the assigned courier. If scheduling is disabled, appointment reads can return order history with `history_only: true`. The five-minute entries use the planned or creation date indicated by `date_source`. Treat them as order history, never as confirmed reservations.

## Find appointments

Use shop-local dates from 1900 through 2099. `from` is inclusive and `to` is exclusive. For example, to find confirmed appointments for staff member 7 on 15 March 2027, call `agenda_appointment_list` with these arguments.

```json
{"from":"2027-03-15","to":"2027-03-16","staff_id":7,"status":"confirmed","limit":50}
```

Search up to 93 days at a time. Omit `staff_id` and `status` for all visible entries. Use `staff_id: 0` for unassigned appointments. For each of the three list tools the default page size is 50, with a maximum of 200. Copy `pagination.next_cursor` into `cursor` with the same filters until it is null. Narrow the date range if the calendar contains too many entries.

Pass the returned `order_id` to `agenda_appointment_get`. Check the status, staff, start and end, phases, `validated` and `needs_recalculation` before proposing a change. Save the current `data.version` for edits.

## Find and book a slot

These examples use fictional IDs, times, versions and prices. Substitute values from the connected shop.

1. Call `agenda_service_list` and `agenda_staff_list` with `{}`. Services include variant choices and phases in seconds. A processing phase can release staff. Staff entries give the scheduling step, buffers and overlap policy. The `online` flags describe publication. They do not guarantee a free slot.
2. Call `agenda_availability` for one staff member over at most 42 days. Supply exactly one of `lines` for a new booking, `order_id` to move an existing one or `duration_minutes` for a simple duration of 1 to 1440 whole minutes. The `order_id` option requires an explicit appointment in status `pending` or `confirmed`, with `validated: false` and `needs_recalculation: false`. If supplied, `timezone` must match the shop. Use service lines for the final availability check before creation.

```json
{
  "from": "2027-03-15",
  "to": "2027-03-16",
  "staff_id": 7,
  "timezone": "Europe/Paris",
  "lines": [{"item_id": 12, "quantity": 1, "variant_ids": [5]}]
}
```

3. Review `data.slots`. No slot is held. The result always has `reserved: false`. Shorten the range if `truncated` is true. Copy an exact `start` in local `YYYY-MM-DDTHH:mm:ss` form, without an offset or a trailing Z.
4. Call [`calculate_cart`](cart-quotes.md) with the same lines and `context: "on_premises"`. Show the customer, services, staff, time, time zone, status and gross price to the user. Get explicit confirmation. Copy `totals.gross` as a decimal string.
5. Call `agenda_appointment_create`. Choose `pending` or `confirmed` (the default). This creates the linked unpaid quote. Do not create a second order using sales tools.

```json
{
  "staff_id": 7,
  "start": "2027-03-15T09:00:00",
  "lines": [{"item_id": 12, "quantity": 1, "variant_ids": [5]}],
  "customer_id": 5,
  "expected_total": "24.00",
  "status": "confirmed",
  "external_id": "booking-20270315-17",
  "idempotency_key": "agenda-create-20270315-17",
  "confirm": true
}
```

## Move or change an appointment

Read `agenda_appointment_get` again before each change. Check `explicit_appointment: true` and `validated: false`. Historical entries and sales with a date alone are read-only. The linked ticket must still be active and free of pending checks or online deposit requests. Use a fresh `expected_version` from that read. Ask the user to confirm the exact change before every write.

To move a pending or confirmed appointment, resolve any `needs_recalculation` warning in Kash first. Check `agenda_availability` with the existing `order_id` and the target `staff_id`. Submit the new `start`, the new `staff_id` or both to `agenda_appointment_update`.

```json
{
  "order_id": 3,
  "start": "2027-03-15T10:00:00",
  "expected_version": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "idempotency_key": "agenda-move-20270315-17",
  "confirm": true
}
```

Use `agenda_appointment_transition` for a change of status. Select an action from the current status.

| Current status | Action and result |
| --- | --- |
| `pending` | `confirm` → `confirmed`, `cancel` → `cancelled` |
| `confirmed` | `arrive` → `arrived`, `cancel` → `cancelled`, `absent` → `absent` |
| `arrived` | `start` → `in_progress`, `cancel` → `cancelled` |
| `in_progress` | `complete` → `completed` |
| `completed`, `cancelled`, `absent` | No further transitions |

```json
{
  "order_id": 3,
  "action": "arrive",
  "expected_version": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  "idempotency_key": "agenda-arrive-20270315-17",
  "confirm": true
}
```

## Check the result and retry safely

- If Kash returns `agenda_review_required`, check the operation in the shop calendar before any retry.
- The receipt includes `data.order_id`, local times, staff, status, version and `data.effects`. Check the planning effect. These operations leave stock and deposits unchanged. Cancelling an appointment frees the slot and retains the original times in its history.
- `data.effects.messages.planned` lists the notifications that the shop settings would normally schedule. The appointment tools invalidate obsolete notifications and offers without sending or queuing new messages. Both `sent` and `queued` are zero.
- Follow the [key and reference rules](merchant-writes.md#confirmation-and-retries). The server passes `idempotency_key` as the `Idempotency-Key` header. Keep the stable `external_id` for the source booking and a unique key for each operation. After a timeout, retry only the same tool and arguments under the same operator and shop. A replay returns `replayed: true`.
- On `slot_unavailable`, check availability again. On `price_changed`, recalculate the cart. On `version_conflict` or `invalid_transition`, read the current appointment. Obtain approval for any revised request and use a new key. Reconcile `external_id_conflict` and `idempotency_conflict` with the original operation.
- On `stock_reservation_required`, the shop requires an immediate stock change for this cart. Use Kash to finish the operation. For `appointment_locked`, inspect the appointment in Kash before taking further action.
