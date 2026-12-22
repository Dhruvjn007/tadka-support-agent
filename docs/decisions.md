# Decisions

| Decision | Why |
|---|---|
| MongoDB, as in the base app | No rewrite needed, and Atlas covers vector search for the help articles later |
| The fake payment provider has its own page and records | The app has to ask it whether an order was paid, exactly as with Stripe, so the same checks are tested |
| Orders are priced in one file, in paise | One place to check, and no rounding errors when splitting fees between restaurants |
| Unpaid card orders are kept as "Awaiting Payment", then "Cancelled" | The base app deleted them, which loses history needed for support |
| A changed price stops the order | The customer is never charged more than the total they saw |
| Tests use a temporary Atlas database per file | This machine has no local MongoDB, and separate databases let the files run in parallel |
