# Order actions, advances and returns

Use [merchant OAuth or managed-key STDIO](../README.md#choose-a-connection). Check the connected shop, currency and available actions with `shop_get_capabilities`. Writes require an active administrator or manager. Each example is independent. Replace all identifiers, amounts, versions and keys with the values for your shop.

| MCP tool | HTTP path under `/api/partner/v1` | Required permissions |
| --- | --- | --- |
| `order_transition` | `POST /orders/{order_id}/transitions/{action}` | `sales.write`, `sales.read`, `catalog.read` |
| `order_line_remove` | `DELETE /orders/{order_id}/lines/{line_id}` | `sales.write`, `sales.read`, `catalog.read` |
| `order_draft_discard` | `DELETE /orders/{order_id}` | `sales.write`, `sales.read`, `catalog.read` |
| `payment_get` | `GET /payments/{id}` | `sales.read`, `payments.read` |
| `order_advance_record` | `POST /orders/{order_id}/advances` | `sales.write`, `sales.read`, `payments.read` |
| `order_return_list` | `GET /orders/{order_id}/returns` | `sales.read`, `payments.read` |
| `order_return_preview` | `POST /orders/{order_id}/returns/preview` | `sales.read`, `payments.read`, `catalog.read` |
| `order_return_create` | `POST /orders/{order_id}/returns` | `sales.write`, `sales.read`, `payments.read`, `catalog.read`, `catalog.write` |

The connector supplies the shop and authentication, places IDs and the action in the path, and sends `idempotency_key` in the `Idempotency-Key` header. POST and DELETE carry the remaining arguments in a JSON body. On every write, show the user the exact operation, obtain approval and follow the [confirmation and retry rules](merchant-writes.md#confirmation-and-retries). Use a new key per operation. After a timeout, retry only the same tool with identical arguments in the same shop under the same operator. A replay returns `replayed: true`.

## Read the current order

Before each order action or advance, read `order_get` with only the lines block. Copy `data.snapshot_version` into `expected_version`. The basic `data.version` and snapshots for other selections cannot replace it.

```json
{
  "name": "order_get",
  "arguments": {
    "orderID": 12,
    "include": [
      "lines"
    ]
  }
}
```

Check the status, current gross total and persisted line IDs. For transitions, inspect `data.allowed_transitions` with the required permissions. The register checks eligibility again at confirmation. After any change, read the order again before the next action. For `version_conflict` or `price_changed`, refresh the order and prices, then confirm the revised request with a new key.

Use `order_transition`, `order_line_remove` and `order_draft_discard` only on eligible merchant orders. An existing advance or payment blocks changes to a draft. Use the appointment workflow for linked bookings. For `dedicated_flow`, handle the operation at the register.

## Validate a quote or manage preparation

For line-by-line preparation, see [Preparation and delivery](operations.md). To complete a sale entirely through MCP, validate the quote before finishing preparation, then record the payment. If you finish preparation on an unvalidated draft, finalize the sale at the register.

Choose one action for `order_transition`. Confirm the current gross total and any stock effects with the user before setting `confirm_stock` to true.

| Action | Effect |
| --- | --- |
| `validate` | Issue an unpaid invoice for an eligible merchant quote without an advance. Specify an open register and obtain explicit invoice approval. |
| `send_to_preparation` | Mark the order for preparation. |
| `recall` | Recall an eligible order from preparation. |
| `complete_preparation` | Finish preparation for all stations. |

Only `validate` accepts `cash_register_id` and `confirm_invoice`. No payment is collected. Preparation actions do not print tickets. The reply uses the same `preparation_status` as `order_get`. Without a positive recorded duration, a completed order can still show `sent`.

```json
{
  "name": "order_transition",
  "arguments": {
    "order_id": 12,
    "confirm_stock": true,
    "expected_total": "12.00",
    "action": "validate",
    "cash_register_id": 3,
    "confirm_invoice": true,
    "expected_version": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "confirm": true,
    "idempotency_key": "validate-12-01"
  }
}
```

## Remove a line or discard a draft

Choose an editable line on an unpaid draft. Recalculate the entire remaining cart with [calculate_cart](cart-quotes.md). For `order_line_remove`, supply its new gross total. Verify the effect on reserved stock before confirming. At least one line must remain.

```json
{
  "name": "order_line_remove",
  "arguments": {
    "order_id": 12,
    "confirm_stock": true,
    "expected_total": "9.50",
    "line_id": 9,
    "expected_version": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "confirm": true,
    "idempotency_key": "remove-line-12-09"
  }
}
```

Use `order_draft_discard` only with specific approval to abandon the entire draft and release its stock. Supply the original total. A linked appointment, payment or invoice prevents discarding. The reply reports `state: "discarded"`. Keep the receipt and use [returns](#return-all-or-part-of-a-sale) for an eligible invoiced sale.

```json
{
  "name": "order_draft_discard",
  "arguments": {
    "order_id": 12,
    "confirm_stock": true,
    "expected_total": "12.00",
    "expected_version": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "confirm": true,
    "idempotency_key": "discard-12-01"
  }
}
```

## Inspect a payment or record an advance

Find an ID with [payment_list](merchant-reads.md#explain-a-balance) and call `payment_get`. Check the original or reversing entry and the allocation before explaining a balance. The payment reference is masked. The `source` field identifies active or archived storage. Check `allocation.destination` and `allocation.customer_credit_delta`. A null delta means the adjustment is unknown.

```json
{
  "name": "payment_get",
  "arguments": {
    "payment_id": 21
  }
}
```

For an eligible active, unvalidated order (`open` or `quote`), record only an advance already received outside this API. Choose an open register and an active payment method of type 80 through 83. Supply its method ID. The positive decimal string must respect shop precision and be strictly below the remaining balance. To settle an eligible merchant order, follow the [ordinary payment workflow](merchant-writes.md#preview-and-record-payments). For dedicated flows, settle at the register.

```json
{
  "name": "order_advance_record",
  "arguments": {
    "order_id": 12,
    "cash_register_id": 3,
    "payment_method_id": 9,
    "amount": "2.50",
    "external_id": "advance-12-01",
    "expected_version": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "confirm": true,
    "idempotency_key": "advance-12-record-01"
  }
}
```

Keep `data.payment_id`, verify the cumulative `data.paid_amount` and the remaining `data.balance`. The order stays unvalidated. No terminal or bank is contacted.

## Return all or part of a sale

1. Read the original sale with `order_return_list`. Check prior credit notes, remaining quantities, amounts and eligibility. If `uncertain` is true or an amount is unknown, reconcile the linked documents in Kash first. Only eligible, active, validated and fully paid sales can proceed. Local payments of types 0, 1, 2, 13 and 27 are supported. Advances of types 80 to 83 must match their API receipts. Use Kash for provider-specific workflows.

```json
{
  "name": "order_return_list",
  "arguments": {
    "order_id": 39
  }
}
```

2. For `order_return_preview`, list each affected original line once. Include all remaining quantities explicitly for a full return. Supply 1 to 100 lines, quantities from 0.001 to 10000 with up to three decimal places, and a `restock` choice for each line. Select an open register and an active local method corresponding to the refund (type 3, 4, 5, 14 or 28). Supply its method ID. This preview leaves the sale and stock unchanged.

```json
{
  "name": "order_return_preview",
  "arguments": {
    "order_id": 39,
    "cash_register_id": 3,
    "payment_method_id": 5,
    "lines": [
      {
        "line_id": 71,
        "quantity": 1,
        "restock": true
      },
      {
        "line_id": 72,
        "quantity": 2,
        "restock": false
      }
    ]
  }
}
```

3. Show the user the amount, VAT, discounts, product and department stock changes and refund record. Verify that the customer refund has been handled outside the API. After approval, repeat the exact selection with `order_return_create`, using the preview’s `data.version` and a unique source reference. The tool issues a linked credit note and records the confirmed stock changes. It never initiates a bank refund.

```json
{
  "name": "order_return_create",
  "arguments": {
    "order_id": 39,
    "cash_register_id": 3,
    "payment_method_id": 5,
    "lines": [
      {
        "line_id": 71,
        "quantity": 1,
        "restock": true
      },
      {
        "line_id": 72,
        "quantity": 2,
        "restock": false
      }
    ],
    "external_id": "return-39-01",
    "expected_version": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "confirm": true,
    "idempotency_key": "credit-39-01"
  }
}
```

4. Save the credit note’s `data.id`, `data.invoice_number` and `data.payment_id`. Check the remaining balance by calling `order_return_list` again on the original sale. For `return_exceeded`, `return_requires_review` or `version_conflict`, reconcile the latest returns before generating a new preview or obtaining fresh approval.
