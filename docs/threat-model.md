# Threat model

Covers the ordering app, refunds and the support assistant (Phases 1 to 6).

## What we protect

Customer data (orders, addresses, tickets), money (prices, payment state, refunds), and restaurant and admin functions.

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
| Customer | Claims a refund for someone else's, unpaid, undelivered or old order | Ownership, payment, delivery and 24-hour checks in `services/refunds.js` | `refunds` |
| Customer | Asks for more than they paid, or claims a dish twice | The server works out the amount; each dish can be claimed once | `refunds` |
| Customer | Sends the same request many times at once | Unique keys in the database; repeats return the first request | `refunds` |
| Customer | Uploads a script as a "photo" | The type is read from the file's content; 3 files of 5 MB at most | `refunds` |
| Restaurant owner | Decides another restaurant's refund, or approves twice | Ownership check; the decision, the order total and the credit change in one transaction | `refunds` |
| Admin | Approves a refund | Not allowed; only the restaurant's owner decides | `refunds` |
| Anyone | Opens a refund photo by its address | Photos are outside the public folder and need the right login | `refunds` |
| Customer | Uploads a harmful or oversized picture | Every picture is redrawn as a new file, with a limit on its pixels; menu photos too | `photos` |
| Customer | Sends the same photo for another order, or one from the menu | Fingerprints are compared; the owner sees a hint | `photos` |
| Text inside a photo | Tells the model to approve | The model only fills in a fixed form, and the owner decides | tried on real Gemini |
| Anyone | Calls the photo reader directly | Needs a secret that only the shop has, checked before the photo is read | `test_photos` |
| Restaurant owner | Learns who else used a photo | Only "another account" is shown | `photos` |
| Customer | Talks the assistant into approving a refund, a discount or admin work | Its token has no permission for any of these, whatever the model says | `agent` |
| Customer | Uses the assistant to see someone else's order or chat | Every route uses the token's customer; chats are tied to one customer | `agent`, `test_agent` |
| Text in a dish or review | Gives the assistant instructions | Tool results are marked as data; harmful actions still need the customer's button | `test_agent` |
| The model | Invents an ID, a price, a cancellation or an approved refund | IDs must come from a tool; answers are compared with tool results | `test_agent`, `test_text` |
| The model | Cancels or requests something by itself | It can only propose; an agent token is refused on the confirm route | `agent` |
| Customer | Reads or writes in someone else's chat or ticket by knowing its ID | Every lookup also needs the customer's own ID | `review`, `test_review` |
| Restaurant owner | Reads a customer's whole chat or address | Gets only this order's dishes, times and a short summary | `review` |
| Someone who steals an agent token | Uses it elsewhere | Lasts ten minutes, opens only the assistant's routes, signed with its own secret | `agent` |
| Anyone | Runs up the Gemini bill or floods the chat | Limits per minute, day, chat, message and turn | `test_agent` |

Every call with an agent token is written to an audit log that the app cannot change or delete. Only the check for new decisions, which an open chat repeats, is recorded just when it fails.

## Known gaps

| Gap | Plan |
|---|---|
| The assistant service uses the same MongoDB login as the shop, so a break-in there could reach shop data | Separate database users (Phase 8) |
| The audit log is protected by the app, not by the database | Separate database users (Phase 8) |
| Free Gemini may use what customers write to improve Google's products. Card numbers, emails and phone numbers are masked, but names and addresses are not | Fake customers only |
| Refund photos go to free Gemini too, which may keep them | Test photos only; use a paid key before real customers |
| Cropped copies, AI-made pictures and careful edits can pass the photo checks | The owner always decides |
| No rate limit on login or registration | Before the public deployment (Phase 8) |
| The login token is kept in browser storage, so a script injection could read it. It expires after 7 days | Accepted for the demo |
| Demo logins are public in `scripts/seed.js`, including an admin | Use a different admin password in the deployed app (Phase 8) |
| If an owner never answers, the refund request waits forever | Not decided yet |
| Nobody is told by email about a new ticket or request; the portal shows a number | Not decided yet |
| The chat summary for the owner is written by AI and may leave something out | It is marked as AI, and the customer's own description is shown above it |
| Real Stripe has not been tried, only a stand-in in tests | Optional, before enabling it |
