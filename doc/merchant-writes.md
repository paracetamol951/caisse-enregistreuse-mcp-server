# Customer, order and payment JSON tools

Use [merchant OAuth or managed-key STDIO](../README.md#choose-a-connection). The connected operator must be an active administrator or manager. The publisher catalog is separate. Call `shop_get_capabilities` to verify the shop, currency and actions. All examples use fictional data. Replace the illustrative IDs, keys, prices and versions with the values for your shop.

| Tool | HTTP path under `/api/partner/v1` | Permissions |
| --- | --- | --- |
| `customer_create` | `POST /customers` | `customers.write` and `customers.read` |
| `customer_update` | `PATCH /customers/{id}` | `customers.write` and `customers.read` |
| `order_create_json` | `POST /orders` | `sales.write`, `sales.read`, `catalog.read` |
| `order_update` | `PATCH /orders/{order_id}` | `sales.write`, `sales.read`, `catalog.read` |
| `order_payment_preview` | `POST /orders/{order_id}/payments/preview` | `sales.read` and `payments.read` |
| `order_payment_record` | `POST /orders/{order_id}/payments` | `sales.read`, `payments.read` and `sales.write` |

Linking a customer to an order also requires `customers.read`. The connector sets `shop_id` from the connection, puts the target ID in the path, passes `idempotency_key` in the `Idempotency-Key` header and sends the remaining arguments as JSON.

## Confirmation and retries

1. Show the user the exact changes and obtain approval before setting `confirm` to `true`. The payment preview needs neither confirmation nor a key.
2. Save the complete arguments with a fresh `idempotency_key` per operation. Use 8 to 128 characters. Start with a letter or digit and use ASCII letters, digits, underscores, dots, colons or hyphens. A UUID works.
3. For each new customer, order or payment, supply a stable `external_id` from the source system. It follows the same character rules with a length of 1 to 96. It must be unique for that operation type within the shop.
4. After a timeout, retry only with the same operator, shop, key and arguments. A successful replay returns `replayed: true`. Customer tools reread the current record. Orders and payments return the original result. Reconcile `idempotency_conflict` or `external_id_conflict` against the original request before proceeding. Never submit the same sale through a second tool after an uncertain result.
5. On `version_conflict`, repeat the relevant read or preview. Review the new values and get approval for the revised operation before using a new key.

## Customers

Search first with [`customer_list` and `customer_get`](merchant-reads.md#verify-the-shop-and-find-a-customer). Resolve any `duplicate_customer` before creating another record.

```json
{"name":"customer_create","arguments":{"external_id":"crm-2026-158","fields":{"nom":"Durand","prenom":"Camille","email":"camille@example.test","codeBarre":"000812"},"confirm":true,"idempotency_key":"crm-create-158"}}
```

Read the saved customer in `data`. Use the latest `customer_get` response for `expected_version`, taken from `data.version`. This change sets the city and clears the second address line. Omitted fields keep their values.

```json
{"name":"customer_update","arguments":{"customer_id":8,"expected_version":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","fields":{"ville":"Nantes","adresseligne2":null},"confirm":true,"idempotency_key":"crm-address-158"}}
```

Supply at least one field and satisfy the shop’s mandatory fields. The saved customer needs at least one identifier among `nom`, `prenom`, `email`, `telephone`, `telephone2`, `rcs` and `codeBarre`. Other supported names are `numtva`, `adresseligne1`, `adresseligne2`, `commentaireadresse`, `codepostal`, `ville` and `pays`. Use nonempty strings, including for barcodes, phone numbers and registration numbers. Only `customer_update` accepts `null` to clear a field. Consent settings are outside this update.

### Basic contacts on merchant OAuth

For `client_add` and `client_edit`, check for duplicates and confirm the shop and intended customer. Supply only the requested contact fields. At least one of `name` (family or company name), `surname` (given name), `phone` or `email` is required. Use a fresh `idempotencyKey` for each change and reuse it only for identical retries. Do not enter identity documents or notes in contact fields.

- `client_add` can send the shop’s welcome message. If supplying an email address, confirm the recipient and possible send with the user before setting `confirmWelcomeEmail` to `true`. Omit this flag when no email is given. If the shop requires a billing address or registration number, use the customer form in Kash.
- `client_edit` requires the existing shop customer’s positive `id`. Set `confirm: true` only after the merchant approves the exact customer and changes. Omitted fields stay unchanged. Edits send no welcome email and reject `confirmWelcomeEmail`. The connector removes `confirm` before submitting the form to Kash.

These restrictions apply to the two contact tools on the hosted connector. The versioned JSON tools above and the local API-key connection have separate schemas.

### Customers on hosted quotes

On merchant OAuth, `order_create` and `order_edit` can attach an existing customer using `idClient` alone. Omit the inline contact and both confirmation fields in that case.

When the merchant explicitly requests a contact change with the quote, check possible matches first. Kash can update a matching contact by phone or email, or create a new one. Use the inline `client` field only after confirming the change. It requires `customers.write` in addition to `sales.write`.

- Provide at least one of `firstname`, `lastname`, `phone` or `email` and set `confirmCustomerChange` to `true` at the top level. Include address fields only when needed.
- If supplying an email address, also confirm the recipient and the possible welcome email, then set `confirmWelcomeEmail` to `true`. Omit this flag without an email address.
- Keep the same arguments and idempotency key on retry. For an older request with an uncertain outcome, check both the quote and customer in Kash before proceeding.

## Quotes and open orders

Call [`calculate_cart`](cart-quotes.md) and review `totals.gross`, currency, variants and quantities. A cart calculation does not reserve stock. Saving a document may reserve stock immediately according to the shop’s settings. Kash checks prices and availability again.

```json
{"name":"calculate_cart","arguments":{"lines":[{"item_id":1,"quantity":1}],"context":"on_premises"}}
```

```json
{"name":"order_create_json","arguments":{"external_id":"web-2026-408","type":"open","customer_id":8,"cash_register_id":3,"context":"on_premises","lines":[{"item_id":1,"quantity":1}],"expected_total":"12.00","confirm":true,"idempotency_key":"order-408-create"}}
```

Choose `quote` for a quote or `open` for an unpaid order. The `lines` follow `calculate_cart` with up to 100 catalog lines. Use `expected_total` as a decimal string for the entire resulting cart, including taxes. Payment is a separate step. The [existing `order_create` and `order_edit` tools](../README.md#recording-sales-and-payments-with-order_create-and-order_edit) have their own arguments and retry keys.

For an edit, call `order_get` with only the `lines` block. Copy `data.snapshot_version` and use the persisted line IDs. Recalculate the entire resulting cart and confirm the revised total before submission.

```json
{"name":"order_get","arguments":{"orderID":12,"include":["lines"]}}
```

```json
{"name":"order_update","arguments":{"order_id":12,"expected_version":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","operations":[{"op":"set_quantity","line_id":7,"quantity":2}],"expected_total":"24.00","confirm":true,"idempotency_key":"order-408-update-1"}}
```

Use `add` with `item_id`, `quantity` and optional `variant_ids`, `set_quantity` with `line_id` and `quantity` or `remove` with `line_id`. Supply 1 to 100 operations, a `customer_id` change or both. Each existing line may appear once. Set `customer_id` to `null` to unlink a customer. Settled, validated, dispatched or already prepared orders can require a different workflow.

## Preview and record payments

For an advance that should keep a quote open, use [`order_advance_record`](sales-lifecycle.md#inspect-a-payment-or-record-an-advance). See [order actions and returns](sales-lifecycle.md) for explicit invoice validation, preparation, draft removal and credit notes.

Use an eligible open register and payment methods for the shop. The preview checks the split and computes the resulting balance and validation state. Use 1 to 10 distinct methods with positive decimal strings at shop precision. The combined amount must fit within the outstanding balance. Neither tool contacts a terminal or bank.

```json
{"name":"order_payment_preview","arguments":{"order_id":12,"cash_register_id":3,"payments":[{"payment_method_id":7,"amount":"5.00"}]}}
```

Show `data.before` and `data.after` to the user. For a €24.00 balance, €5.00 already received leaves €19.00 outstanding. Even a partial first payment validates and numbers the quote or open order. A full payment closes the sale. Check the `validated` and `closed` flags, then confirm the amounts actually received, register and methods. Copy `data.version` from this preview. A change to the split or order requires a fresh preview.

```json
{"name":"order_payment_record","arguments":{"order_id":12,"cash_register_id":3,"payments":[{"payment_method_id":7,"amount":"5.00"}],"expected_version":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","external_id":"receipt-2026-910","confirm":true,"idempotency_key":"receipt-910-record"}}
```

Keep the returned `data.payments[].payment_id` and check `data.after.balance`. A further partial payment needs its own preview, external reference and key. For reconciliation see [`payment_list` and customer balances](merchant-reads.md#explain-a-balance).

Run `npm run build` then `node --import tsx --test tests/merchant-writes.test.mjs tests/oauth-mcp.test.mjs` to exercise the two transports with synthetic responses. The PHP integration harness can run `tests/merchant-writes-e2e.mjs` against its local fixture.
