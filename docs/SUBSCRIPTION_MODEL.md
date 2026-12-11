# Zevora — Subscription Model

> As built, with the differences from this design: [BILLING.md](BILLING.md).

> Status: Stage 0 draft for review. All prices and limits below are **placeholders**. They live in the `SubscriptionPlan` / `PlanEntitlement` tables and are edited without code changes.

## 1. Plans

| Plan key                   | Audience                   | Core idea                                                                 |
| -------------------------- | -------------------------- | ------------------------------------------------------------------------- |
| `free`                     | Everyone                   | Full messaging/calls with fair-use caps; a taste of AI                    |
| `pro`                      | Power users                | Generous AI for chats, NL search, event extraction, advanced calendar     |
| `pro_ai` (Professional AI) | Job seekers, professionals | Everything in Pro + interviews, coding/MCQ practice, meeting intelligence |

Billing intervals: monthly and yearly (separate `SubscriptionPlan` rows). Currency: INR first; the schema supports others.

## 2. Entitlement keys (placeholder limits)

| Feature key                     | free        | pro  | pro_ai | Period |
| ------------------------------- | ----------- | ---- | ------ | ------ |
| `messaging.core`                | ✓           | ✓    | ✓      | —      |
| `media.max_upload_mb`           | 64          | 512  | 2048   | —      |
| `calls.group.max_participants`  | 4           | 16   | 32     | —      |
| `calls.minutes` (fair use)      | 6000        | ∞    | ∞      | month  |
| `ai.assist.count`               | 30          | 1000 | 3000   | month  |
| `ai.summary.count`              | 10          | 300  | 1000   | month  |
| `ai.search.count`               | 0           | 300  | 1000   | month  |
| `ai.event_extraction`           | ✗           | ✓    | ✓      | —      |
| `ai.gif_suggest.count`          | 30          | 1000 | 1000   | month  |
| `ai.tokens` (hard safety cap)   | 200k        | 5M   | 15M    | month  |
| `interview.sessions`            | 0 (1 trial) | 0    | 60     | month  |
| `interview.voice.minutes`       | 0           | 0    | 300    | month  |
| `sandbox.exec.count`            | 0           | 0    | 1000   | month  |
| `meeting.transcription.minutes` | 0           | 0    | 600    | month  |

`ai.tokens` is a backstop against runaway cost even when count-based limits remain.

## 3. Feature access checks

```ts
await entitlements.assert(userId, 'ai.summary.count', 1); // throws PLAN_LIMIT_REACHED (403) with { featureKey, limit, used, resetsAt }
```

- The plan is resolved from the active `Subscription` (status ACTIVE, or HALTED/PENDING within `graceUntil`), defaulting to `free`.
- Entitlements are cached in Redis per user (invalidated on subscription change).
- Usage is checked against the Redis counter and recorded via `UsageRecord` after success (see `AI_ARCHITECTURE.md` §6).
- **The frontend only displays limits; the backend enforces them.**

## 4. Razorpay integration (behind `BillingProvider`)

```ts
interface BillingProvider {
  createSubscription(input: {
    userId;
    planProviderId;
    customer;
  }): Promise<{ providerSubscriptionId; checkoutPayload }>;
  cancelSubscription(id: string, atPeriodEnd: boolean): Promise<void>;
  changePlan(id: string, newPlanProviderId: string, when: 'now' | 'cycle_end'): Promise<void>;
  verifyWebhook(rawBody: Buffer, headers: Headers): boolean;
  parseWebhook(rawBody: Buffer): NormalizedBillingEvent;
}
```

Implementations: `RazorpayBillingProvider` (now); `StripeBillingProvider` (possible later for international).

**Flow:**

1. `POST /billing/subscriptions { planKey }` → server creates a Razorpay subscription for the plan's `providerPlanId` → stores `Subscription(status=CREATED)` → returns `subscription_id` + public key.
2. Client opens Razorpay Checkout. On success, Checkout returns `razorpay_payment_id`, `razorpay_subscription_id`, `razorpay_signature`. `POST /billing/subscriptions/verify` checks the signature and shows "activating…" in the UI. **It does not grant access.**
3. The webhook (`subscription.authenticated` / `subscription.activated` / `subscription.charged`) is verified → `Subscription.status=ACTIVE`, the period is set, `Payment` is recorded, the entitlement cache is invalidated, and the user is notified via socket.

**Webhook → state mapping:**

| Razorpay event                    | Our action                                            |
| --------------------------------- | ----------------------------------------------------- |
| `subscription.authenticated`      | status AUTHENTICATED                                  |
| `subscription.activated`          | ACTIVE, set period                                    |
| `subscription.charged`            | ACTIVE, extend period, record Payment                 |
| `subscription.pending`            | PENDING, `graceUntil = now + 3 days` (configurable)   |
| `subscription.halted`             | HALTED; access is downgraded once `graceUntil` passes |
| `subscription.cancelled`          | CANCELLED; access until `currentPeriodEnd`            |
| `subscription.completed`          | COMPLETED → free                                      |
| `subscription.paused` / `resumed` | PAUSED / ACTIVE                                       |
| `payment.failed`                  | record Payment(failed), notify user                   |

Unknown events are stored and ignored. Event processing is idempotent (`BillingWebhookEvent.providerEventId` unique) and order-tolerant (state transitions check `event.created_at` against the last applied event time).

## 5. Upgrades, downgrades, cancellation

- **Upgrade:** effective immediately (Razorpay plan change; proration per Razorpay's subscription-update rules). Entitlements switch on webhook confirmation.
- **Downgrade:** scheduled at cycle end (`cancelAtPeriodEnd` on the old plan + new plan at renewal, or a Razorpay update with `schedule_change_at=cycle_end`).
- **Cancel:** at period end by default; access continues until `currentPeriodEnd`.
- **Grace:** a failed renewal keeps paid access until `graceUntil`, then the user drops to free. Data (e.g. interview history) is retained but premium actions are blocked.
- A daily `billing.reconcile` job fetches subscription states from Razorpay for any subscription whose webhook-derived state looks stale.

## 6. Invoices & tax

Razorpay provides payment receipts. GST invoicing requirements must be confirmed with an accountant before launch; the `Payment` table keeps the necessary fields (amount, tax, currency, method, timestamps).

## 7. Tests

Invalid webhook signature → 400 and no state change; duplicate event → single effect; out-of-order events; subscription expiry → downgrade; upgrade/downgrade; a premium endpoint called by a free user → 403; a Checkout "success" without a webhook → no access.
