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
| Confirm buttons use the customer's own login, not the agent token | Even a fully misled assistant cannot cancel or request anything |
| The assistant cannot cancel an order that is already paid | It would mean giving money back, and that is always a person's decision |
| Answers appear at once, with live progress before that | Streaming word by word would show text before it is checked |
| Old tool results are dropped after each answer | They go out of date; the assistant looks things up again |
| Illness and allergy messages are handled by code | They reach a person even when Gemini is down |
| Refunds and complex messages go to `gemini-4-helium`, the rest to `gemini-3.5-flash-lite` | Of the models our free key could use in December 2026, helium was the quickest that got a refund request right. It allows 20 free requests a day, about 7 refund messages, and is sometimes overloaded; then the other model answers |
| One Gemini key, no switching between keys | Google counts limits per project, not per key, and does not allow going around them |
