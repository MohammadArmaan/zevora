-- CreateEnum
CREATE TYPE "BillingInterval" AS ENUM ('MONTHLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "SubscriptionStatus" AS ENUM ('CREATED', 'AUTHENTICATED', 'ACTIVE', 'PENDING', 'HALTED', 'PAUSED', 'CANCELLED', 'COMPLETED', 'EXPIRED');

-- CreateTable
CREATE TABLE "plans" (
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "tagline" TEXT NOT NULL,
    "monthly_paise" INTEGER NOT NULL,
    "yearly_paise" INTEGER NOT NULL,
    "limits" JSONB NOT NULL,
    "rank" INTEGER NOT NULL,

    CONSTRAINT "plans_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "provider_plans" (
    "id" UUID NOT NULL,
    "plan_key" TEXT NOT NULL,
    "interval" "BillingInterval" NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "provider_key_id" TEXT NOT NULL,
    "provider_plan_id" TEXT NOT NULL,

    CONSTRAINT "provider_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscriptions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "plan_key" TEXT NOT NULL,
    "interval" "BillingInterval" NOT NULL,
    "status" "SubscriptionStatus" NOT NULL DEFAULT 'CREATED',
    "provider_subscription_id" TEXT NOT NULL,
    "current_period_end" TIMESTAMPTZ(3),
    "grace_until" TIMESTAMPTZ(3),
    "cancel_at_period_end" BOOLEAN NOT NULL DEFAULT false,
    "last_event_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "provider_payment_id" TEXT NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "method" TEXT,
    "status" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_webhook_events" (
    "provider_event_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_webhook_events_pkey" PRIMARY KEY ("provider_event_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "provider_plans_plan_key_interval_amount_paise_provider_key__key" ON "provider_plans"("plan_key", "interval", "amount_paise", "provider_key_id");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_provider_subscription_id_key" ON "subscriptions"("provider_subscription_id");

-- CreateIndex
CREATE INDEX "subscriptions_user_id_idx" ON "subscriptions"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_provider_payment_id_key" ON "payments"("provider_payment_id");

-- CreateIndex
CREATE INDEX "payments_user_id_created_at_idx" ON "payments"("user_id", "created_at");

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_key_fkey" FOREIGN KEY ("plan_key") REFERENCES "plans"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- The plans on sale (docs/SAAS_PLAN.md).
INSERT INTO "plans" ("key", "name", "tagline", "monthly_paise", "yearly_paise", "limits", "rank") VALUES
  ('free', 'Free', 'Chat, calls, stories and a daily AI allowance.', 0, 0,
   '{"businessBots":0,"ordersPerMonth":0,"promoMessagesPerMonth":0,"aiRequestsPerDay":30,"groupCallSize":8,"whiteboard":false,"codeRunsPerMonth":0}', 0),
  ('business_bots', 'Business Bots', 'Sell and promote through your own bots.', 30000, 324000,
   '{"businessBots":3,"ordersPerMonth":1000,"promoMessagesPerMonth":2000,"aiRequestsPerDay":200,"groupCallSize":8,"whiteboard":false,"codeRunsPerMonth":0}', 1),
  ('enterprise', 'Enterprise', 'A workspace for your organisation, with whiteboard and coding interviews.', 100000, 1080000,
   '{"businessBots":3,"ordersPerMonth":1000,"promoMessagesPerMonth":2000,"aiRequestsPerDay":1000,"groupCallSize":25,"whiteboard":true,"codeRunsPerMonth":1000}', 2);
