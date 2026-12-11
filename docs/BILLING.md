# Billing and plan limits

Phase 1 of [SAAS_PLAN.md](SAAS_PLAN.md). Code: `apps/api/src/modules/billing/`, page: Settings → Plan.

## Plans and limits

Prices and limits live in the `plans` table, seeded by the migration. Edit a row to change them; it applies at once.

|                        | Free | Business Bots | Enterprise       |
| ---------------------- | ---- | ------------- | ---------------- |
| Monthly / yearly       | ₹0   | ₹300 / ₹3,240 | ₹1,000 / ₹10,800 |
| AI requests a day      | 30   | 200           | 1,000            |
| People in a group call | 8    | 8             | 25               |

Enforced today: the AI allowance (assistant, bots, auto-replies, catch-up tools) on top of the 20-per-10-minutes burst limit, and group call size (by the plan of whoever started the call). The other limits (business bots, orders, promotions, whiteboard, code runs) are stored for later phases; the page marks those features "Soon".

For now a subscription belongs to one person. Enterprise moves to organisations in phase 4.

## How a purchase works

1. `POST /api/v1/billing/subscriptions` creates a Razorpay subscription. Razorpay plans are created on first use, so nothing has to be set up in their dashboard.
2. The browser opens Razorpay Checkout and sends the signed result to `…/subscriptions/verify`. This grants nothing.
3. `POST /api/v1/billing/webhook` receives the signed event, and only that switches the plan on.

Redelivered events have no second effect, late events are ignored, and a failed renewal keeps access for 3 days. Cancelling keeps the plan until the paid period ends. An upgrade starts a new subscription at full price and cancels the old one (no proration); moving down means cancelling and choosing again afterwards.

## Setting it up

1. In the Razorpay dashboard, switch to **Test mode** and generate API keys. Subscriptions must be enabled on the account.
2. Add a webhook to `https://<api host>/api/v1/billing/webhook` with a secret of your choice, and select all `subscription.*` events.
3. Set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET` on the API.
4. Apply the migration to the database: `pnpm --filter @zevora/db migrate:deploy`.

Razorpay cannot reach `localhost`, so to complete a purchase locally you need a tunnel to the API; otherwise try it on the deployed site with test keys. Live keys are ignored unless `NODE_ENV=production`.

## Not done yet

- No daily reconciliation with Razorpay: if a webhook is lost for good, an active plan lapses 3 days after its period ends.
- No GST invoices, refunds screen or emails about payments.
- Read [SAAS_PLAN.md §5](SAAS_PLAN.md) before charging real money.
