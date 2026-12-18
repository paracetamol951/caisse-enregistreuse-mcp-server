# Email an order document

Use merchant OAuth or managed-key STDIO. Check `shop_get_capabilities` for the shop and requested actions. Require `sales.read`, `invoices.read` and `customers.read`. An active administrator or manager must preview and submit. Only submission needs the additional `invoices.send` permission.

1. Call `order_document_list` with `{"orderID":100}`. Pick an available ID. For an invoice or credit note use `pdf`, for a quote use `quote`. Order forms, delivery notes, priceless receipts and expense notes depend on the order.
2. Call `order_dispatch_preview` with `{"order_id":100,"channel":"email","document_id":"pdf"}`. Show the linked customer ID, document type, test mode and quota. On hosted OAuth, the merchant checks the recipient, subject and message using the private `approval_url` in Kash. Only give that link to the merchant. Never open or forward it. A null link means the current access cannot submit. Managed-key STDIO shows the full preview. The linked customer must allow transactional emails. No recipient overrides or copies are accepted.
3. After explicit approval (in Kash for hosted OAuth), call `order_dispatch` within ten minutes. Replace the placeholders below with values from that exact preview and save a unique key.
4. Call `document_dispatch_get` with `{"dispatch_id":123}` using the returned `data.id`.

```json
{
  "order_id": 100,
  "expected_version": "{data.version}",
  "preview_token": "{data.preview_token}",
  "confirm": true,
  "idempotency_key": "document-100-001"
}
```

The email attachment limit is 25 MiB. The server attaches the order PDF directly. You can [download a smaller PDF](detailed-reads.md) separately to review it.

The preview checks the current allowance. Submission checks it again without spending prepaid credits. An expired unused token or changed order or customer requires a new preview and approval.

Check `status` and `recipients`. For `accepted`, the mail service accepted the submission and delivery remains unverified. A later receipt can show `delivered` on confirmation or `failed` after a bounce or spam complaint. For `simulated` no email left the test shop. For `rejected` check `reason`. For `unknown` check the mailbox with `reference` and do not resubmit. An unresolved attempt blocks another submission of that document to the same customer. If the connection drops, only replay the identical request with its original key.
