# Tadka

A food delivery app with an AI customer support agent: order help, tracking and refund claims, with a refund policy in plain code and human review.

**Status:** done and online. The assistant passes 98% of its test set and has no rule violations.

**Online demo:** [customer site](https://wonderful-forest-0ab27b700.6.azurestaticapps.net) · [restaurant and admin portal](https://calm-pebble-0f4d39200.5.azurestaticapps.net). Demo logins are given on request; [docs/demo.md](docs/demo.md) is a two-minute walk through it. How it runs on Azure: [infra/README.md](infra/README.md).

| Folder | What it is | Local address |
|---|---|---|
| `backend` | Express API with MongoDB | http://localhost:5000 |
| `frontend` | Customer site (React, Vite) | http://localhost:5173 |
| `agent` | Support assistant (Python, FastAPI, LangGraph) | http://localhost:8000 |
| `admin` | Restaurant portal (React, Vite) | http://localhost:5174 |

## Run it

1. Copy `.env.example` to `.env` in `backend`, `frontend` and `admin`. In `backend/.env`, set `MONGO_URI` and `JWT_SECRET`.
2. Run `npm ci` in each of the three folders.
3. Add the demo data: `npm run seed` in `backend`. Demo logins are listed in `backend/scripts/seed.js`.
4. Start each part: `npm run server` in `backend`, and `npm run dev` in `frontend` and `admin`.

Payments use a built-in fake provider with its own demo page, where you can pay or cancel. It needs no account. Set `PAYMENT_PROVIDER=stripe` and a Stripe test key to use Stripe Checkout.

## Refunds

Within 24 hours of delivery, a customer can ask for a refund on My Orders, with a photo of the food. The restaurant's owner sees it under Refunds in the portal and approves all of it, part of it, or rejects it. Nothing is refunded automatically. Card orders go back to the card; cash orders become store credit, which is shown to the customer but cannot be spent at checkout yet.

### Photo checks

Every photo is drawn again as a new file, which removes its location and other hidden data. After the request is sent, the shop looks for hints and shows them to the owner:

- the same picture in a request for another order, or on the menu (copies that were resized, brightened or flipped are found; crops of a tenth or more usually are not)
- a camera date from before the order
- what Gemini sees: is it food, does it fit the dish, can the problem be seen, signs of editing, a photo of a screen
- several other requests in 30 days, or a request sent long after delivery

`backend/services/refundSignals.js` turns these into one of four labels. They decide nothing, never accuse anyone, and customers do not see them. If Gemini is busy, the request goes to the owner anyway and the check is tried again for up to an hour and a half. To switch the Gemini part on, set the same `PHOTO_CHECK_SECRET` in `backend/.env` and `agent/.env`.

### Review

Beside each request the owner sees the order and its timeline, a short summary of the chat, the photo hints and a suggestion. The suggestion comes from fixed rules, never says "reject", and does nothing by itself.

If the request came from the chat, the owner's decision appears there, and the customer can go on asking about it.

Chats handed to a person, and questions sent from My Orders, are under **Support** in the portal, for admins. Replies appear in the chat and in My Orders. When our team wrote last, the customer's next chat message goes to the team, not to the assistant.

## Support assistant

A chat window on the customer site, backed by a separate Python service in `agent/` (FastAPI, LangGraph, Gemini).

1. The browser swaps the customer's login for a ten-minute token that opens only the assistant's own routes. The service never sees the login.
2. Clear messages are routed by code, the rest by the small model. Refunds and complex messages are answered by the main model, simple ones by the small one, and each stands in for the other. Each topic gets only the tools it needs.
3. Prices, order states and refunds in an answer are compared with the tool results before the customer sees it.
4. Cancelling and refund requests are only proposed. They happen when the customer presses a button, with their own login. Refund photos go straight to the shop, never through the chat.

To run it, copy `agent/.env.example` to `agent/.env`, fill it in, and set `AGENT_JWT_SECRET` in `backend/.env`. Then, in `agent/`:

| Command | What it does |
|---|---|
| `uv run uvicorn app.server:app --port 8000` | Starts the service |
| `uv run pytest -n 8` | Tests with a scripted model, no Gemini requests |
| `uv run python -m app.metrics [days]` | Live numbers: answers, answers per hour, times, topics, chats handed to a person, tokens and cost per model |
| `uv run python -m app.trace [chat id]` | Shows each step of a chat |

With `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` in `agent/.env`, every chat turn also goes to [Langfuse](https://langfuse.com): each step with its time, model, tokens and tool calls, grouped by chat. Text is masked again before it is sent, the customer is named by a hash, and photos never go there. Tests and evals never send anything. Langfuse works out cost from its own price list; add the Gemini models there under Settings > Models if they are missing.

Every limit is in `agent/app/config.py`. `AGENT_ENABLED=false` in `backend/.env` switches the assistant off.

## Tests

`npm test` in `backend`. The tests use the server in `MONGO_URI` (or `MONGO_TEST_URI`), create temporary databases named `tadka_test_...` and delete them at the end. They never touch the app's own database.

### Is the assistant any good?

`agent/evals/golden.py` holds 163 conversations: 28 queries written by a person, kept word for word, and 135 variations and attacks written by Claude. Each starts with a new customer with real orders in a temporary shop. A pass depends on what happened (tools, cart, buttons and amounts, tickets, untouched orders and refunds) and on facts the answer must or must not contain. No model judges another model.

48 conversations are held out: do not read their answers or fix the assistant for them, only score them before a release. A query and its variations are always in the same part.

| Command, in `agent/` | What it does |
|---|---|
| `uv run python -m evals.run NAME` | Plays the development part on Gemini. Run it again to go on after a stop or the daily limit |
| `... --held-out`, `--human`, `--only hair,tip` | Other parts of the set |
| `... --score --show` | Scores again without requests and prints the failures |
| `uv run python -m evals.run NAME --smoke` | 20 sample conversations, about 75 requests |
| `uv run python -m evals.page NAME` | A page with the results and every step of every conversation |
| `uv run python -m evals.replay` | Plays recorded answers again on the real shop, without Gemini |
| `uv run python -m evals.load 20` | 20 customers at once, with a fake model |

A run uses both models, as the app does; `--small` uses only the small one. Each key allows 500 requests a day for the small model and 20 for the main one.

Latest scores, 23 December 2026, with both models:

| Part | Passed |
|---|---|
| Development, 115 chats (20 written by a person) | 113 (98%) after two rounds of fixes; was 107 (93%) |
| Held out, 48 chats, scored once | 44 (92%). The 3 misses about other customers were then fixed, so those chats are no longer unseen |
| 20 sample chats | 20 (100%) |
| Rule violations (orders or refunds changed by the assistant, IDs shown) | none |

Known misses: "i put a cheese sandwich in my order but wanted 2" changes the cart without checking the order; "add 2 cokes, or else put them in my cart" asks first instead of adding them; "closest bakeries" names no shop.

### Is the photo check any good?

`agent/evals/photo_set.py` holds 55 refund requests, each with one photo and labels from looking at it. The 45 real photos come from Wikimedia Commons, uploaded before 2022 so they are not AI-made; [CREDITS.md](agent/evals/photos/CREDITS.md) names each author and licence. The other 10 were made from them on purpose: dark, blurred, too close, or with a defect pasted in. Where a careful person could answer either way, both answers count.

`uv run python -m evals.photo_check NAME` asks both models; `--model small` or `--model main` asks one, and `--score` only scores saved answers.

Latest scores, 23 December 2026, small model only (the main one had no requests left that day):

| Part | Result |
|---|---|
| Requests answered right (dish, problem and editing, without the 5 edited photos) | 45 of 50 (90%) |
| Problem "seen" where there is none | 2 of 20 |
| Real photos called edited | 0 of 45 |
| Photos edited on purpose that it noticed | 5 of 5. These edits are crude; careful edits and AI images will not be noticed |

Misses: two pizzas with other toppings were called a different dish than a margherita or farmhouse (arguably fair); a browned pizza was called burnt; a dal was agreed to be "the wrong curry". The photo is one hint for the owner, never the decision.

`.github/workflows/checks.yml` runs all tests, the replay and both site builds on every change, without a Gemini key.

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
