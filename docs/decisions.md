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
| Several Gemini keys, each from its own project; the next is used when one reaches a limit | Google's terms forbid using several projects to get around free limits. In December 2026 the project owner was told by Google's support that it is allowed for these keys; keep that answer in writing. Before this, one key was used |
| Photo checks give the owner hints and never decide | A photo is one signal. Edited or AI-made pictures cannot be detected reliably |
| Points are added up in code, not by the model | The same facts always give the same label, and the rules can be read and tested |
| Photos are checked after the request is sent | The customer does not wait, and a busy Gemini never blocks a refund request |
| Photo fingerprints count as the same up to 60 of 256 differences | On 32 real dish photos, edited copies were mostly below 60 and different dishes never below 96 |
| The model gets the photo, reason and dishes, not the customer | It does not need to know who is asking |
| The assistant asks the shop for decisions; the shop does not send them | Nothing is lost if the assistant is down, and the customer's own token decides what it may see |
| The suggestion to the owner comes from rules and never says "reject" | It is predictable, and turning a customer down needs a person's judgement |
| The owner sees an AI summary of the chat, not the chat | It may contain things about other restaurants. Admins see the last 12 messages of a handed-over chat |
| Admins answer support tickets, owners do not | A ticket can be about any restaurant or about personal matters |
| Conversations are scored by code from database state, tools and required facts | It is repeatable, costs nothing, and a model judge would need checking itself |
| Playing and scoring are separate steps | A wrong expectation can be corrected without using up requests |
| Durations and distances that no tool or fact contains are stopped, like prices | The assistant invented "5 to 7 working days" for card refunds |
| Changes to orders already placed, notes to the kitchen, tips and account changes are said to be impossible in the chat | The app has none of these. The assistant offers a person instead |
| Langfuse for chat traces, beside our own traces in MongoDB | It shows each step's time, tokens and cost without building a dashboard. Our own traces stay, so metrics and debugging work without it, and it is off unless keys are set |
| Azure Container Apps in Korea Central, Static Web Apps and Key Vault in East Asia | Azure for Students allows five regions. Google's Gemini API refuses requests from East Asia (Hong Kong), and Static Web Apps exists in no other allowed region |
| A regular (workload-profiles) Container Apps environment, not the new default "Express" kind | Express environments cannot mount file shares |
| Dish and refund photos on Azure Files shares mounted into the shop, not Blob Storage | The shop reads and writes files; a mount needs no code change. The storage account allows no public access either way |
| Atlas accepts any address; the demo has its own Atlas user limited to its two databases | Container Apps send traffic from about 180 shared addresses that can change, and a fixed address costs about $30 a month |
| GitHub signs in to Azure with OIDC as a managed identity, not an app registration | No secret is stored in GitHub, and a student directory may not allow app registrations |
| The shop keeps one copy running; the assistant sleeps when idle | The site never waits for a cold start, an idle copy is billed at a low rate, and the first chat after a quiet spell waits a few seconds |
