# Tadka

A food delivery app that will get an AI customer support agent: order help, tracking and refund claims, with a refund policy in plain code and human review.

**Status:** Phase 1 (base app and rebrand) is done. There is no AI agent or refund flow yet.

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

Payments use a built-in fake provider that needs no account and always succeeds. Set `PAYMENT_PROVIDER=stripe` and a Stripe test key to use Stripe Checkout.

## Known problems in the base code

These are fixed in Phase 2. Do not deploy before then: some routes trust a user ID, prices or a payment result sent by the browser. The dashboard also overstates revenue when an order has a discount or several restaurants.

## Credit

Based on [TNTDanh/Software_Hangry](https://github.com/TNTDanh/Software_Hangry), MIT licensed. The original [LICENSE](LICENSE) is kept.
