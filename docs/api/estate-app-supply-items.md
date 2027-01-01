# Estate app API: fertilizer and beneficiary items (#192, #172)

For the estate app (estate owner and estate manager). These endpoints are the same ones the fertilizer order screens use (#222). **Nothing was removed or renamed**, so screens built on them keep working. The new fields are optional to use.

## What changed in short
- The price list now shows the factory's **item list**: fertilizer **and beneficiary items** (rice, dhal and so on).
- A beneficiary item with no price is **free**. It is listed with `noCharge: true`, and it can be ordered.
- Fertilizer still needs a price to be ordered, as before.
- An order must name an item on the list of the factory that gets the estate's requests.

## 1. The price list
`GET /mobile/fertilizer/prices?estateId=EST-0001`
- Optional `&kind=Fertilizer` or `&kind=Beneficiary`. Without it, both kinds are listed. Any other value is a 400.
- The list has only **active** items of the estate's factory, sorted by name.

```json
[
  {
    "item": "Rice",
    "priceSet": false,
    "ratePerKg": null,
    "unit": null,
    "bagSizeKg": null,
    "pricePerUnit": null,
    "effectiveDate": null,
    "kind": "Beneficiary",
    "category": "Rice",
    "description": null,
    "noCharge": true,
    "canOrder": true
  },
  {
    "item": "Urea Fertilizer",
    "priceSet": true,
    "ratePerKg": 90,
    "unit": "kg",
    "bagSizeKg": null,
    "pricePerUnit": 90,
    "effectiveDate": "2026-01-01",
    "kind": "Fertilizer",
    "category": null,
    "description": null,
    "noCharge": false,
    "canOrder": true
  }
]
```

New fields:
| Field | Meaning |
|---|---|
| `kind` | `"Fertilizer"` or `"Beneficiary"` |
| `category` | for beneficiary items: `"Food"`, `"Rice"` or `"Other"`; `null` for fertilizer |
| `description` | the factory's note about the item, or `null` |
| `noCharge` | `true` for a beneficiary item with no price today: show **"No charge"** instead of a price |
| `canOrder` | `true` when the item can be ordered now (it has a price, or it is `noCharge`) |

- A fertilizer item with no price is still listed, with `priceSet: false` and `canOrder: false`. Show it greyed out, as before.
- **Use `canOrder`** to decide whether an item can be added to an order. Don't use `priceSet` alone: a free beneficiary item has `priceSet: false` but can be ordered.

## 2. Ordering
`POST /mobile/estates/:estateId/fertilizer/requests`: the same body as before.

```json
{ "items": [{ "item": "Rice", "quantityKg": 25 }], "reason": "optional" }
```

- Fertilizer and beneficiary items can be in one order. Each item still becomes its own request.
- The item name is matched ignoring capitals and spaces at either end. The request is saved under the list's exact name ("rice " becomes "Rice").
- The manager → owner approval, the owner's optional `paymentMethod` and the repeat-tap rule are unchanged.

New 400 messages (`message` field):
| When | Message |
|---|---|
| the item is not on the factory's list | `Dhal isn't on the factory's item list.` |
| the factory stopped the item (inactive) | `The factory has stopped Rice. Please contact the factory.` |
| the same item twice in one order | `Each item can appear only once in an order.` |
| a fertilizer item with no price (unchanged) | `"Dolomite" has no price yet, so it can't be requested.` |

## 3. Requests
`GET /mobile/fertilizer/requests`, `GET /mobile/fertilizer/requests/:id`, and the `requests` in the order response get two fields:
| Field | Meaning |
|---|---|
| `kind` | `"Fertilizer"` or `"Beneficiary"` |
| `noCharge` | `true` when nothing will be charged. The price fields are then `null` and `estimatedRs` is `0` |

- A free beneficiary item stays free once the factory approves it. It is delivered like fertilizer, and no charge is created, so it never appears in `GET /mobile/fertilizer/charges`.
- If the factory sets a price for a beneficiary item **before** approving the request, approval fixes that price and it is charged like fertilizer. `noCharge` then turns `false`.
- **The factory stopped the item after the request** (it deactivated it):
  - the owner can't approve a manager's request for it any more: `POST /mobile/fertilizer/requests/:id/owner-approve` answers **409** with `The factory has stopped Rice. Please contact the factory.`;
  - rejecting it (`owner-reject`) still works;
  - the factory can't approve it either, only reject it;
  - a request the factory had already approved is still delivered as normal, at its approved price (or free).

## 4. Notifications
The in-app notices for a beneficiary item say **"Beneficiary item"** where fertilizer notices say "Fertilizer", for example:
- `Beneficiary item approved: Rice`;
- `Beneficiary item delivered: Rice`;
- `Beneficiary item request to approve` (to the owner, when a manager asks);
- `Fertilizer and beneficiary item request to approve` (for an order with both).

For a free item, the text says `Payment: No charge.` or `No charge.` in place of an amount. The notification `type` values are unchanged (`fertilizer_approval`, `fertilizer_update`).

## Suggested screen changes (your call)
1. In the order screen, show a tab or filter for beneficiary items (`?kind=Beneficiary`), and show "No charge" when `noCharge` is true.
2. Enable "Add" by `canOrder`.
3. In the request list and detail, show "No charge" when `noCharge` is true.
