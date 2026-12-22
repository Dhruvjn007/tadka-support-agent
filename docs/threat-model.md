# Threat model

Covers the ordering app after Phase 2. Refunds, the agent and photos are added in their own phases.

## What we protect

Customer data (orders, addresses, tickets), money (prices, payment state, refunds later), and restaurant and admin functions.

**Main rule:** the browser is never trusted. It may say *what* the customer wants (dish IDs, quantities, a promo code). Who they are, what it costs and whether it was paid are decided on the server.

## Who could attack, and what stops them

| Attacker | Attempt | What stops it | Test |
|---|---|---|---|
| Customer | Acts as someone else by sending their `userId` | The user comes only from the signed token | `access` |
| Customer | Reads another customer's orders or tickets | Every query includes the caller's ID; others get "not found" | `access`, `payments` |
| Customer | Sets their own price, fee or discount | `services/pricing.js` prices orders from the database | `orders` |
| Customer | Claims an unpaid order is paid | The API asks the payment provider and compares order, amount and currency | `payments` |
| Customer | Verifies or cancels another person's order | Login and ownership check | `payments` |
| Customer | Writes a ticket reply as "admin" | The author comes from the caller's role | `access` |
| Customer | Reviews an order they did not receive | Must own the order and it must be delivered | `access` |
| Restaurant owner | Changes or views another restaurant's dishes, orders or revenue | Ownership is checked on the record itself, not on an ID in the request | `access`, `orders` |
| Former admin | Uses an old token | Role and active state are read from the database on every request | `access` |
| Visitor | Sends database operators such as `{"$gt": ""}` | Rejected before any controller runs | `access` |
| Visitor | Forges a Stripe webhook | Signature check, then the session is fetched from Stripe | `payments` |
| Anyone | Sends the same request many times at once | Payment and cart changes are single atomic updates | `payments`, `orders` |

## Known gaps

| Gap | Plan |
|---|---|
| `npm audit` still reports packages that only a major version fixes: Mongoose 9, React Router 7 and, in the admin portal, Vite 8. `bcrypt` also installs through an outdated `tar` | Decide on the major updates before the public deployment |
| No rate limit on login or registration | Before the public deployment (Phase 8) |
| The login token is kept in browser storage, so a script injection could read it. It expires after 7 days | Accepted for the demo |
| Demo logins are public in `scripts/seed.js`, including an admin | Use a different admin password in the deployed app (Phase 8) |
| Uploaded dish photos are checked by declared type and size, not content | Reviewed with photo evidence (Phase 5) |
| Real Stripe has not been tried, only a stand-in in tests | Optional, before enabling it |
