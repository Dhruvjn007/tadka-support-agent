# The online demo on Azure

Everything is in the resource group `tadka-demo` of an Azure for Students subscription, described by
[main.bicep](main.bicep).

| Part | Azure service | Region |
|---|---|---|
| Customer site, admin portal | Static Web Apps (Free) | East Asia |
| Shop API, assistant | Container Apps, workload-profiles environment, Consumption | Korea Central |
| Dish pictures, refund photos | Azure Files shares in a storage account with no public access, mounted into the shop | Korea Central |
| Atlas login, Gemini and Langfuse keys, signing secrets, demo passwords | Key Vault, read by the apps through a managed identity | East Asia |
| Logs | Log Analytics, 30 days, capped at 0.1 GB a day | Korea Central |
| Budget | 10 a month, emails at 50% and 90%, and when the forecast passes 100% | |
| Images | GHCR, public, tagged with the commit | |

The apps run in Korea Central because Google's Gemini API refuses requests from East Asia (Hong Kong). Static
Web Apps is offered in no other allowed region.

The database is the same Atlas cluster as on your computer, but the demo uses its own databases (`tadka_demo`,
`tadka_agent_demo`) and its own Atlas user, which can only read and write those two. Container Apps send their
traffic from a large shared pool of addresses, so Atlas accepts any address; the limited user is what protects the
rest.

## How a change goes live

A push to `main` runs the checks. When they pass, GitHub builds both images, signs in to Azure with OIDC (no
password or key is stored in GitHub), releases the images and waits for both health checks. If one fails, both apps
go back to the images they had before. Then both sites are built against the live services and uploaded.

The repository variables `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID` and `AZURE_RESOURCE_GROUP`
switch the deploy on; they are IDs, not secrets.

## Everyday commands

After `az login` (your college account needs two-step sign-in; if the Windows sign-in window fails, run
`az config set core.enable_broker_on_windows=false` and sign in through the browser):

| Command | What it does |
|---|---|
| `.\infra\ops.ps1 status` | Health, image and revision of each app, and whether the assistant is on |
| `.\infra\ops.ps1 assistant-off` / `assistant-on` | Kill switch for the assistant. The shop keeps working |
| `.\infra\ops.ps1 rollback <commit>` | Both apps back on the images of an earlier commit |
| `.\infra\ops.ps1 logs shop` / `logs assistant` | The latest log lines |

Demo logins are in Key Vault (`demo-customer-password`, `demo-owner-password`, `demo-admin-password`), for the same
emails as in `backend/scripts/seed.js`. The passwords written in that file only work on your own computer.

## Setting it up again from nothing

1. `az group create -n tadka-demo -l eastasia`
2. `az deployment group create -g tadka-demo -f infra/main.bicep -p deployerObjectId=$(az ad signed-in-user show --query id -o tsv) budgetEmails='["you@example.com"]'`
3. `python infra/secrets.py <vault name from the output>` copies Gemini, Langfuse and Atlas from your `.env` files and
   makes new random values for the rest. Then point `mongo-uri` at a demo-only Atlas user.
4. Fill the demo database: `node scripts/seed.js` in `backend`, with `MONGO_URI` and `SEED_*_PASSWORD` from Key Vault.
5. Push once, so GitHub builds the images, then deploy again with `deployApps=true`.
6. Set the four repository variables above. From then on every push to `main` deploys.
