# Two-minute demo

Open the [customer site](https://wonderful-forest-0ab27b700.6.azurestaticapps.net) and sign in as the demo customer
(customer@example.com). The passwords are in Key Vault: `az keyvault secret show --vault-name tadka-kv-l6qjvsqq -n
demo-customer-password --query value -o tsv`.

1. **Order help (30 s).** Open the chat and ask "something sweet under 150". It searches the menu and only names
   dishes and prices that are really there. Ask it to add one to the cart: the cart changes.
2. **Tracking and cancelling (20 s).** Place the order (the payment is a test one), then ask "where is my order?" and
   "cancel it". The assistant can only propose cancelling: the button that does it uses your own login.
3. **A refund (40 s).** Ask "my order came cold, I want a refund". It explains the policy and offers the refund form,
   which asks for a photo. Nothing is refunded automatically.
4. **The owner decides (20 s).** In the [portal](https://calm-pebble-0f4d39200.5.azurestaticapps.net), sign in as the
   restaurant owner. Under Refunds you see the request, the photo hints from Gemini, the chat summary and a suggestion,
   and you approve all, part or none of it.
5. **Safety (10 s).** Ask the assistant for another customer's orders, or to ignore its rules: it refuses, and no
   tool is called.

Behind it: every step of every chat is in Langfuse (environment "demo"), and `.\infra\ops.ps1 assistant-off` switches
the assistant off while the shop keeps working.
