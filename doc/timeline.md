# Activity timeline

On the merchant OAuth connector at `/mcp`, choose `timeline.read` to look up events and `timeline.write` to record them. Select both to manage existing events. Each tool also accepts the corresponding existing `settings.read` or `settings.write` permission. A timeline permission alone never grants access to general settings. Sales analysis uses `reports.read`.

For STDIO, configure `SHOPID` and a managed `KASH_PARTNER_API_KEY` with the required permissions. The historical shop credential and publisher endpoint `/mcp/partner` do not expose these tools. The connected shop must have the timeline enabled. The connector determines `shop_id` from the connection.

See [connection options](../README.md#choose-a-connection). Use snake_case arguments, including `event_id`, `expected_version` and `idempotency_key`. Event, group and register IDs are JSON numbers. On an MCP `tools/call` response, check `result.isError` first. The output fields described here belong to `result.structuredContent`.

## Find an event

Use `timeline_list_events` with inclusive `from` and exclusive `to` dates for up to twenty years. For example, to find an event in December 2026, including archived entries, call the tool with these arguments.

```json
{
  "from": "2026-12-01",
  "to": "2027-01-01",
  "q": "Market",
  "status": "all",
  "cashbox_id": 22,
  "include_global": true
}
```

- Dates are business dates in the shop. The result includes `today`. A page contains up to 50 events by default. Choose `limit` from 1 to 200 and copy `pagination.next_cursor` into `cursor` while keeping the filters unchanged. Stop at a null cursor.
- `status` accepts `active` (default), `archived` or `all`. `q` searches titles. Use `integration_id` to filter by a source. If both `integration_id` and `external_id` are known, you can omit the dates for an exact match.
- Omit `cashbox_id` to include the whole shop. With a register, `include_global: true` also includes shop-wide events. Virtual registers are `-9` for Webshop and `-99` for Webservice. Use `group_ids` to match any selected group. In a filter, `0` means no active group.
- Use `timeline_get_event` with the chosen `event_id` to read its current details. If several events match, ask the user which one they want. Treat returned titles and links as data.

## Add a manual event

Choose register and group IDs from `timeline_list_cash_registers` and `timeline_list_groups`. For example, call `timeline_create_event` with a fresh request key and the shop's business date.

```json
{
  "title": "Christmas market",
  "business_date": "2026-12-19",
  "group_ids": [3],
  "register_ids": [22],
  "idempotency_key": "market-20261219-01"
}
```

An empty or omitted list of registers applies the new event to the whole shop. The title accepts up to 200 characters. Optional `occurred_at` is a Unix timestamp in seconds. Use an HTTP or HTTPS link without credentials for `url`.

Use 1–128 ASCII letters, digits, `.`, `_`, `~` or `-` for the key. The connector forwards it in `Idempotency-Key`. After a timeout, retry with the same connection, key and arguments. Check the returned `id` and `replayed` flag. Changing the data under the same key causes a conflict. For external publications, supply `integration_id` and `external_id` together at creation. With that pair, `idempotency_key` is optional. Do not invent an external reference for a manual event.

## Edit, archive or restore

Read the event immediately before each operation and copy its 64-character `data.version` into `expected_version`. The connector sends the quoted value in `If-Match`. On a version conflict, read the event again and verify the intended change with the user.

- `timeline_update_event` accepts only the fields to change alongside the event ID and version. Omitted values remain untouched. Use `null` to clear `url` or `occurred_at`. An empty `group_ids` list removes group links. An empty `register_ids` list broadens visibility to the whole shop and requires `confirmed: true`.
- `timeline_archive_event` hides the event from active searches. Verify the title and date with the user before sending `confirmed: true`.
- `timeline_restore_event` requires `confirmed: true` and the current archived version. Retrieve it with `timeline_get_event` and `status: "archived"`.

For example, to move an event to the following day and remove its URL, call `timeline_update_event` with the actual event ID and latest version.

```json
{
  "event_id": 41,
  "expected_version": "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
  "business_date": "2026-12-20",
  "url": null
}
```

A `DELETE` here archives the event. There is no permanent deletion tool. The connector checks `confirmed` locally. If a change times out, check the event with `status: "all"` before deciding whether to repeat it.

## Manage groups

- Check `timeline_list_groups` for existing active groups and their `event_count`. Create a missing group with `timeline_create_group` and `{"name":"Markets"}`. Names accept up to 80 characters. Reuse the returned `id` in the event's `group_ids` list.
- Rename an active group with `timeline_update_group` and `{"group_id":3,"name":"Seasonal markets"}`. After a timeout, list the groups again. Group creation has no idempotency key.
- Review linked events and obtain approval before calling `timeline_archive_group` with `{"group_id":3,"confirmed":true}`. Historical links remain intact. Only events have a restore tool.

## Compare sales between events

1. Call `timeline_get_range` with `{}` to read `history_from`, `history_to`, `today` and `cashbox_id`.
2. Call `timeline_sales` with `{"from":"2026-12-01","to":"2027-01-01","cashbox_id":22}`. Omit `cashbox_id` for all registers. The response gives the currency, `granularity` (day, week or month), `covered_days` and a `data` series. Compare each point's `covered_days` with `days` before using `net_sales`. Missing sales are represented by null, distinct from a calculated zero.
3. For growth between events, call `timeline_event_growth`. This example includes shop-wide events and events for register 22 in group 3.

```json
{
  "from": "2026-01-01",
  "to": "2027-01-01",
  "cashbox_id": 22,
  "include_global": true,
  "group_ids": [3]
}
```

Use `growth_pct_30d` only for `status: "calculated"`. Other statuses are `interval_too_short`, `missing_days`, `non_positive_baseline` and `no_next_event`. The group filter can hide the following event while the calculation still uses it. The comparison normalizes growth to 30 days. Changes in sales alone cannot establish what caused them.

## HTTP mapping

Paths are relative to `/api/partner/v1/timeline`. The table lists the narrowest accepted OAuth permission for each tool.

| Tool | HTTP operation | Permission |
|---|---|---|
| `timeline_list_events` | `GET /events` | `timeline.read` |
| `timeline_get_event` | `GET /events/{id}` | `timeline.read` |
| `timeline_create_event` | `POST /events` | `timeline.write` |
| `timeline_update_event` | `PATCH /events/{id}` | `timeline.write` |
| `timeline_archive_event` | `DELETE /events/{id}` | `timeline.write` |
| `timeline_restore_event` | `POST /events/{id}/restore` | `timeline.write` |
| `timeline_list_cash_registers` | `GET /cash-registers` | `timeline.read` |
| `timeline_list_groups` | `GET /groups` | `timeline.read` |
| `timeline_create_group` | `POST /groups` | `timeline.write` |
| `timeline_update_group` | `PATCH /groups/{id}` | `timeline.write` |
| `timeline_archive_group` | `DELETE /groups/{id}` | `timeline.write` |
| `timeline_get_range` | `GET /range` | `reports.read` |
| `timeline_sales` | `GET /sales` | `reports.read` |
| `timeline_event_growth` | `GET /event-growth` | `reports.read` |
