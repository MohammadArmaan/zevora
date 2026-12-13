# Business bots: selling (phase 2)

Phase 2 of [SAAS_PLAN.md](SAAS_PLAN.md). The AI understands what a customer asks; prices, stock, payment status and tickets always come from the database.

## Steps

| Step | What                                                                            | State |
| ---- | ------------------------------------------------------------------------------- | ----- |
| 2a   | Seller connects their own Razorpay account and creates listings for their bots  | Built |
| 2b   | Customer picks in chat, stock is held 10 minutes, pays, gets a ticket with a QR | Built |
| 2c   | Seller dashboard: orders, check-in scan, refunds, export                        | Later |

Each step ends with a review.

## Decisions

- One general "sell an item or a slot" bot; a movie ticket is a listing with a date and a place. Numbered seat maps are not in 2b: stock is a count.
- Money goes straight to the seller's account. Zevora never holds it.
- A "business bot" is any of your bots with a listing. The plan says how many may have one (3).
- A payment only counts once Razorpay itself confirms it. The seller needs no webhook: the server checks the signed proof, then asks Razorpay for the payment with the seller's own keys.

## 2a: what exists

- Settings → Selling, `GET /api/v1/shop` and the routes under it (`apps/api/src/modules/shop/`).
- Seller keys are checked with Razorpay, and the secret is stored encrypted with `SELLER_SECRETS_KEY`. Live keys are accepted only in production.
- Tables `seller_accounts` and `listings`. Apply with `pnpm --filter @zevora/db migrate:deploy`.

## 2b: how buying works

- A buyer opens a published bot's chat. If the seller has saved Razorpay keys and a plan that includes selling, a bar under the chat offers **Browse and buy** (`GET /api/v1/shop/stores/:botId`).
- **Buy** (`POST /shop/orders`) takes the quantity out of the listing for 10 minutes and creates a Razorpay order on the **seller's** account. Orders are only placed from the buyer's own chat with that bot, never for your own bot, at most 10 per order and 5 unpaid at once.
- After paying, the browser sends Razorpay's signed proof (`POST /shop/orders/:id/confirm`). The server checks the signature with the seller's secret, fetches the payment from Razorpay, and checks order, amount and currency. Then it marks the order paid, makes one ticket per item (an unguessable code, shown as a QR) and posts a card in the chat. Confirming twice does nothing the second time.
- Cancelling, or letting the hold run out, puts the stock back. A sweep every minute does this and also asks Razorpay about holds that ran out, so someone who paid and closed the page still gets their ticket. If Razorpay cannot be reached the hold is kept for up to an hour.
- Paying after the hold ran out works if the stock is still there. If it sold out in between, the payment is refunded through the seller's account automatically.
- Tables `orders` and `tickets`. Apply with `pnpm --filter @zevora/db migrate:deploy`.

### Not in 2b

- Seller view of orders, scanning tickets at the door, manual refunds and export (2c). `tickets.checked_in_at` is ready for the scan.
- Email receipts. The ticket lives in the chat.
