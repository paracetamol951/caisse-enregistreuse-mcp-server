# Quote a Kash cart

`calculate_cart` returns a read-only preview for the connected shop with item prices, variant supplements, line amounts, tax breakdown and cart totals. Checkout remains a separate operation and recalculates the amount using the rules in effect at checkout.

| Transport | Required credentials |
| --- | --- |
| HTTP OAuth | A Kash connection bound to a shop that grants `catalog.read`. |
| STDIO | Set `SHOPID` and `KASH_PARTNER_API_KEY` in the MCP server environment. The latter is a managed partner key for that shop with `catalog.read`. Keep any legacy API key in the existing `APIKEY` variable for legacy tools. The quote tool is exposed only when a managed key is configured. |

Both transports use `POST /api/partner/v1/cart-quotes`. Replace the sample PLU and optional variant choice IDs with those from your connected catalog.

```json
{
  "name": "calculate_cart",
  "arguments": {
    "lines": [
      { "item_id": 17, "quantity": 2, "variant_ids": [42] },
      { "item_id": 23, "quantity": 1 }
    ],
    "context": "on_premises"
  }
}
```

For example, ask "Show the total price and VAT for this cart before I check out." Read `structuredContent.totals.gross` for the total and `structuredContent.taxes` for the VAT by rate. Monetary values are decimal strings in the response currency.

The tool accepts ordinary catalog PLUs and their variant choices, with quantities of up to three decimal places in the PLU's sale unit, fixed or percentage catalog discounts, and the applicable VAT rate. Combine quantities for identical PLUs, choices and offer IDs on one line. Choose `on_premises` (the default) or `takeaway`. Delivery requires an eligible shop configuration.

## Price a composed cart

```json
{
  "name": "calculate_cart",
  "arguments": {
    "context": "delivery",
    "customer_id": 25,
    "cashbox_id": 2,
    "zone_id": 3,
    "lines": [
      {"item_id": 17, "quantity": 1, "pack_id": 5},
      {"item_id": 23, "quantity": 1, "pack_id": 5},
      {"item_id": 17, "quantity": 1, "menu_id": 9},
      {"item_id": 31, "quantity": 1, "menu_id": 9}
    ]
  }
}
```

Use the PLUs and eligible offers from your shop. Set either `pack_id` or `menu_id` on each participating line. Lines with the same offer ID form a group. Supply a complete selection with at most 500 sets per offer. Use whole units for menu components. Keep lines in different groups separate, even when the PLU and choices match. A shop may apply automatic rules to ordinary lines as well. If the combination cannot be priced, check the selection in Kash before continuing.

The base permission remains `catalog.read`. Supplying `customer_id` for customer-specific pricing requires `customers.read`. Supplying `cashbox_id` for register rules or `zone_id` for delivery requires `settings.read`. For delivery in a shop with configured zones, provide the zone ID or 0 for an address outside all zones. Omit it when zones are disabled.

When available, `applied_rules` groups rules by `name` and `kind`. The possible kinds are `pack`, `menu`, `discount`, `surcharge`, `automatic_item` and `delivery_fee`. `totals.gross` includes `totals.fees`. Keep that total intact. Use [webshop availability and delivery estimates](webshop.md) to check handoff times. For online delivery eligibility, call `delivery_quote` with the gross amount before the automatic delivery fee. The webshop checks its minimum before adding this fee.

These options apply to standalone cart pricing only. The cart fields embedded in coupon, loyalty and personal voucher calls still accept ordinary catalog lines and context. Appointments, handoff availability and JSON order creation also use ordinary catalog lines. Review composed orders in Kash before saving.

Kash rejects free lines, forced prices, manually entered discounts, active quantity entry factors and VAT on margins. Scales and price-encoded barcodes remain outside the input contract. Always check stock separately.

Run the local transport tests with `node --import tsx --test tests/cart-quotes.test.mjs`.
