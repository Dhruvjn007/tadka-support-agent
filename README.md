# Tadka

A food delivery app that will get an AI customer support agent: order help, tracking and refund claims, with a refund policy in plain code and human review.

**Status:** Phases 1 to 3 (base app, security fixes, refunds) are done. There is no AI agent yet.

| Folder | What it is | Local address |
|---|---|---|
| `backend` | Express API with MongoDB | http://localhost:5000 |
| `frontend` | Customer site (React, Vite) | http://localhost:5173 |
| `admin` | Restaurant portal (React, Vite) | http://localhost:5174 |

## Run it

1. Copy `.env.example` to `.env` in `backend`, `frontend` and `admin`. In `backend/.env`, set `MONGO_URI` and `JWT_SECRET`.
2. Run `npm ci` in each of the three folders.
3. Add the demo data: `npm run seed` in `backend`. Demo logins are listed in `backend/scripts/seed.js`.
4. Start each part: `npm run server` in `backend`, and `npm run dev` in `frontend` and `admin`.

Payments use a built-in fake provider with its own demo page, where you can pay or cancel. It needs no account. Set `PAYMENT_PROVIDER=stripe` and a Stripe test key to use Stripe Checkout.

## Refunds

Within 24 hours of delivery, a customer can ask for a refund on My Orders, with a photo of the food. The restaurant's owner sees it under Refunds in the portal and approves all of it, part of it, or rejects it. Nothing is refunded automatically. Card orders go back to the card; cash orders become store credit, which is shown to the customer but cannot be spent at checkout yet.

## Tests

`npm test` in `backend`. The tests use the server in `MONGO_URI` (or `MONGO_TEST_URI`), create temporary databases named `tadka_test_...` and delete them at the end. They never touch the app's own database.

## Found and fixed in the base code

| Problem | Fix |
|---|---|
| Sending someone's `userId` let you act as them | The user comes only from the login token |
| Support tickets had no login check | Login required; customers see only their own |
| Prices and totals came from the browser | Orders are priced from the database |
| Card orders were saved as paid before payment | Paid only after the provider confirms |
| Anyone could mark an order paid, or delete it | Login, ownership and a provider check |
| The payment ID was never saved | Saved, so a payment can be refunded |
| Cities and reviews were open to everyone | Admin or order owner only |
| Revenue counted delivery once per restaurant and ignored discounts | Revenue equals what customers paid |

See the [threat model](docs/threat-model.md) for remaining gaps and [decisions](docs/decisions.md) for the reasons behind main choices.

## Credit

Based on [TNTDanh/Software_Hangry](https://github.com/TNTDanh/Software_Hangry), MIT licensed. The original [LICENSE](LICENSE) is kept.
