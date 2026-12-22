# Decisions

| Decision | Why |
|---|---|
| MongoDB, as in the base app | No rewrite needed, and Atlas covers vector search for the help articles later |
| The fake payment provider has its own page and records | The app has to ask it whether an order was paid, exactly as with Stripe, so the same checks are tested |
| Orders are priced in one file, in paise | One place to check, and no rounding errors when splitting fees between restaurants |
| Unpaid card orders are kept as "Awaiting Payment", then "Cancelled" | The base app deleted them, which loses history needed for support |
| A changed price stops the order | The customer is never charged more than the total they saw |
| Tests use a temporary Atlas database per file | This machine has no local MongoDB, and separate databases let the files run in parallel |
| No refund is automatic; the restaurant's owner decides each one | Product decision. It replaces the original plan of approving small refunds automatically |
| A food photo is required, except when nothing arrived | The owner needs evidence, but missing food cannot be photographed |
| One refund request per restaurant in an order | Each owner decides only about their own food |
| Approval and payment are separate steps for cards | If the provider is down, the approval is kept and the payment can be sent again without paying twice |
| Delivery is refunded only when nothing arrived | The delivery itself was done in the other cases |
