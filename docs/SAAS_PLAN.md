# Zevora — SaaS layer plan

> Status: draft for review, 2026-12-11. Phase 1 (billing and limits) is built, see [BILLING.md](BILLING.md); the rest is not. It replaces the plan tiers (`pro`, `pro_ai`) in `SUBSCRIPTION_MODEL.md`; the Razorpay flow, webhook handling and entitlement design there still apply.

## 1. Plans

| Plan          | Monthly | Yearly (10% off) | Who it is for                                                   |
| ------------- | ------- | ---------------- | --------------------------------------------------------------- |
| Free          | ₹0      | ₹0               | Everything that exists today, with fair-use limits              |
| Business Bots | ₹300    | ₹3,240           | Someone selling or promoting through a bot                      |
| Enterprise    | ₹1,000  | ₹10,800          | Organisations: private workspace, whiteboard, coding interviews |

Open: whether Enterprise is per organisation or per member (see §8), and whether prices include GST.

## 2. Business Bots (₹300)

Today's bots are chat personas. A business bot adds fixed, predictable flows for money and stock. The AI understands what the customer is asking; **prices, seats, payment status and refunds always come from the database, never from the model.**

### 2a. Selling (first example: movie tickets)

1. The owner sets up listings: show, time, seat layout, price.
2. A customer picks in chat using cards and buttons.
3. Seats are held for 10 minutes, so two people cannot buy the same seat.
4. The customer pays through Razorpay Checkout.
5. Only a verified Razorpay webhook confirms the order. The bot then sends a ticket with a QR code.
6. The owner gets a dashboard: orders, check-in scan, refunds, export.

**Where the money goes:** each owner connects **their own Razorpay account**, so customers pay the owner directly and Zevora never holds other people's money. Collecting on their behalf and paying out later is regulated; if we ever want that, it needs Razorpay Route and legal advice.

### 2b. Promotions

- Only to people who opted in to that bot. No uploading or buying email lists.
- Delivered as a Zevora message, and by email only where the person agreed to email.
- Every message has one-tap unsubscribe, which also applies immediately.
- A monthly send quota per plan, a rate limit, and a report button. Repeated reports pause the sender.
- Needs a bulk email provider and our own domain. Gmail SMTP cannot be used for this.

## 3. Enterprise (₹1,000)

### 3a. Organisations and isolation

The base for everything else in this plan, and the riskiest part.

- New: organisations, memberships (owner, admin, member, guest), invitations, verified email domain.
- Every organisation conversation, file, call, whiteboard and code session carries an `orgId`.
- One central access check, plus PostgreSQL row-level security as a second barrier.
- People outside the organisation cannot find, message or see it unless invited as a guest.
- Search, files, notifications and AI context are scoped to the organisation.
- Automated tests that try to read another organisation's data through every endpoint and socket event.
- Admin tools: member management, remove access at once, audit log, data export, retention.

Personal chats stay separate from work chats in the same account.

### 3b. Teams-style messaging

Teams, channels, announcements, mentions, pinned files, scheduled meetings.

### 3c. Whiteboard on calls, with AI

- Excalidraw (MIT licence) with live shared editing. tldraw needs a paid licence for production, so avoid it.
- AI can turn a discussion or call notes into a diagram or task list, which people then edit.
- Boards are saved to the conversation.
- Group calls currently disable LiveKit data messages; sync can go over our own sockets, which also covers 1:1 calls.

### 3d. Live coding interviews

- Shared Monaco editor next to the video call; interviewer and candidate see the same code.
- Candidates join by a guest link that expires.
- **Running code is a separate service** on its own small server: no network, strict CPU, memory and time limits, a fresh container per run. It must never run inside the API. It cannot run on Render or Vercel.
- Start with JavaScript and Python. Keep the session replay and interviewer notes.

## 4. Limits (proposed starting values, stored in the database)

|                              | Free                  | Business Bots | Enterprise         |
| ---------------------------- | --------------------- | ------------- | ------------------ |
| Business bots                | 0                     | 3             | 3 per organisation |
| Orders per month             | —                     | 1,000         | 1,000              |
| Promotion messages per month | —                     | 2,000         | 2,000              |
| AI requests                  | small daily allowance | larger        | largest            |
| Group call size              | small                 | small         | larger             |
| Whiteboard                   | view only as guest    | —             | ✓                  |
| Code runs per month          | —                     | —             | 1,000              |

The API enforces every limit. The web app only shows them.

## 5. Before charging anyone

- **Hosting:** Vercel's free Hobby plan does not allow commercial use, so move to a paid plan or another host. Render's free tier sleeps, which would lose webhooks' timeliness and break calls.
- **Domain** and a proper email provider.
- **Razorpay** account with completed verification.
- **Legal pages:** terms, privacy, refunds and cancellation, contact. Razorpay expects these.
- **Data protection** (India's DPDP rules): consent records, deletion on request.
- **GST** and invoicing: confirm with an accountant.
- **Database backups** with a tested restore.
- **Name and logo** trademark check.

Rough fixed cost once live: ₹3,000–4,000 a month (web hosting, API, a small server for code runs, domain), plus AI usage, email and payment fees. These are estimates to be checked against current prices. That is roughly 12 Business Bots or 4 Enterprise subscribers to break even.

## 6. Build order

| Phase | What                                               | Why here                                |
| ----- | -------------------------------------------------- | --------------------------------------- |
| 1     | Billing, subscriptions, limits, billing page       | Everything paid depends on it           |
| 2     | Business bots: listings, orders, payments, tickets | Quickest to sell                        |
| 3     | Business bots: opt-in promotions                   | Builds on phase 2                       |
| 4     | Organisations and isolation                        | Must exist before organisation features |
| 5     | Teams and channels                                 | Daily use for organisations             |
| 6     | Whiteboard with AI                                 |                                         |
| 7     | Live coding interviews                             | Needs the extra server                  |

Each phase ends with a review. Phases 1–3 are a sellable first release.

## 7. Risks

| Risk                                       | Answer                                                                             |
| ------------------------------------------ | ---------------------------------------------------------------------------------- |
| One organisation sees another's data       | Central checks, row-level security, cross-tenant tests, review before launch       |
| Paid but no ticket, or one seat sold twice | Webhook-only confirmation, idempotent processing, seat holds, daily reconciliation |
| Promotions used as spam                    | Opt-in only, quotas, unsubscribe, reports                                          |
| Code runner escape                         | Separate server, sandboxed containers, no network, no secrets on it                |
| Fraudulent sellers                         | Their own verified Razorpay account, reports, ability to suspend a bot             |
| AI cost above revenue                      | Hard monthly token cap per plan                                                    |

## 8. Decisions needed

1. ~~Enterprise price~~ **Decided (2026-12-14): per organisation, member cap 25.**
2. ~~Does Enterprise include Business Bots?~~ **Decided (2026-12-14): yes, 3 bots per organisation.**
3. Are prices inclusive of GST?
4. Can we spend on paid hosting and a domain before the first customer? If not, build and test with Razorpay test keys only.
5. First selling example: movie tickets only, or a general "sell an item or a slot" bot with tickets as one template? (Recommended: general, with a ticket template.)

Not in this plan: the AI mock interviews and MCQ practice from the original product spec. They can follow phase 7.
