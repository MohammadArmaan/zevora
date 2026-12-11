# Business bots: selling (phase 2)

Phase 2 of [SAAS_PLAN.md](SAAS_PLAN.md). The AI understands what a customer asks; prices, stock, payment status and tickets always come from the database.

## Steps

| Step | What                                                                            | State |
| ---- | ------------------------------------------------------------------------------- | ----- |
| 2a   | Seller connects their own Razorpay account and creates listings for their bots  | Built |
| 2b   | Customer picks in chat, stock is held 10 minutes, pays, gets a ticket with a QR | Next  |
| 2c   | Seller dashboard: orders, check-in scan, refunds, export                        | Later |

Each step ends with a review.

## Decisions

- One general "sell an item or a slot" bot; a movie ticket is a listing with a date and a place. Numbered seat maps are not in 2b: stock is a count.
- Money goes straight to the seller's account. Zevora never holds it.
- A "business bot" is any of your bots with a listing. The plan says how many may have one (3).
- Only a verified webhook from the seller's account will confirm an order (2b).

## 2a: what exists

- Settings → Selling, `GET /api/v1/shop` and the routes under it (`apps/api/src/modules/shop/`).
- Seller keys are checked with Razorpay, and the secret is stored encrypted with `SELLER_SECRETS_KEY`. Live keys are accepted only in production.
- Tables `seller_accounts` and `listings`. Apply with `pnpm --filter @zevora/db migrate:deploy`.
