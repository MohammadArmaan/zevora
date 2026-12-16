# Enterprise subscriptions — plan and research

> Status: stage 1, the organisation lock and the shared workspace (code and whiteboards) built on 2026-12-16. The organisations migration is applied to the live database; the workspaces migration is not, and nothing is deployed. Phase 4 of [SAAS_PLAN.md](SAAS_PLAN.md), starting with the part everything else depends on: **organisations that own a subscription**. Already decided (2026-12-14): Enterprise is priced **per organisation**, **25 members** included, **3 Business Bots** included.

## 1. What "Enterprise subscription" means

One organisation pays ₹1,000 a month (₹10,800 a year). That buys the whole organisation: up to 25 members, 3 business bots, larger group calls (25), the highest AI allowance, and later the work features (channels, whiteboard, coding interviews). The subscription belongs to the **organisation**, not to a person, so it survives people leaving.

This plan covers building the organisation, how it pays, and what its plan unlocks. Channels, whiteboard and interviews come after (SAAS_PLAN phases 5–7).

## 2. What exists today (verified in the code)

- Billing is per person: `Subscription.userId`, `EntitlementsService.of(userId)` picks the person's best active plan. Plans and limits live in the `plans` table; the Razorpay flow, webhook idempotency, 3-day grace and cancel-at-period-end work ([BILLING.md](BILLING.md)).
- Limits are enforced by looking up the person: AI allowance (`ai-gate`), group call size (whoever started the call), business bots (`shop.service`).
- There is no organisation concept. `Conversation.context` (`PERSONAL` / `PROFESSIONAL`) exists but is only a label.
- Enterprise is currently purchasable by one person, with a manual grant on one account for testing, and test prices of ₹3 for two plans.

## 3. Research findings

**Razorpay can change a subscription later.** The update call accepts only `plan_id`, `quantity`, `remaining_count` and `schedule_change_at` (`now` or `cycle_end`); scheduled changes can be read and cancelled ([Razorpay docs](https://razorpay.com/docs/api/payments/subscriptions/update-subscription)). That means extra seats can be sold later as a quantity (for example one pack of 25 seats × quantity) without a new subscription. I could not confirm how Razorpay prorates a mid-cycle change, so the first version keeps today's rule: no proration, changes at the next cycle, or a new subscription for upgrades.

**GST.** Sources agree SaaS is taxed at 18%: CGST 9% + SGST 9% within a state, IGST 18% across states. B2B invoices should carry the buyer's GSTIN, the supplier's GSTIN, place of supply, the SAC code and the tax split, and buyers need those to claim input credit ([example guide](https://gstinvoices.in/blog/gst-invoice-it-services)). Sources disagree on the SAC code, and none of them covers how Razorpay itself invoices, so both must be confirmed with an accountant before charging real money. For product design this means: the organisation record needs legal name, GSTIN, billing address and state, and we need to issue an invoice per payment.

**Tenant isolation in Postgres.** Row-level security is a worthwhile second barrier, but with a pooled connection (Neon's pooler, Prisma's pool) the tenant has to be set **inside each transaction** with `set_config(..., true)`, and the application role must not be able to bypass the policies. Session-level settings leak between requests on a pooled connection ([write-up](https://dev.to/subash_palvel/postgresql-row-level-security-in-production-why-queries-hit-420-ms-and-how-connections-leak-tenants-16pi)). Most of these sources are blog posts, so treat details as unverified against Postgres, Prisma and Neon documentation. This is why RLS is a spike after the application-level checks, not the first line of defence.

**Encryption fits.** Messages are already encrypted at rest ([END-TO-END-ENCRYTED-MESSAGES.md](END-TO-END-ENCRYTED-MESSAGES.md)). Organisation conversations get the same protection, and a per-organisation key (derived from the master key and the organisation id) is a natural Enterprise feature later.

## 4. Design

### 4.1 Data (all additive: new tables and nullable columns, nothing rewritten)

| Table                                 | Purpose                                                                                                                                                         |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `organizations`                       | name, slug, status (`ACTIVE`, `SUSPENDED`, `LAPSED`), owner, billing email, legal name, GSTIN, billing address and state, optional email domain (+ verified-at) |
| `organization_members`                | org, user, role (`OWNER`, `ADMIN`, `MEMBER`, `GUEST`), status, joined-at                                                                                        |
| `organization_invites`                | org, email, role, hashed token, expiry, invited-by, accepted-at                                                                                                 |
| `subscriptions` + `org_id` (nullable) | an organisation's subscription. `user_id` stays as the person who paid                                                                                          |
| `conversations` + `org_id` (nullable) | null = personal chat; set = belongs to an organisation                                                                                                          |
| `bots` + `org_id` (nullable)          | bots owned by an organisation (counts against its 3)                                                                                                            |
| `payments` + `org_id` (nullable)      | for per-organisation invoices and history                                                                                                                       |

Rules: a person can belong to several organisations; personal chats stay personal. At most one live Enterprise subscription per organisation. One owner at all times (ownership is transferred, never left empty).

### 4.2 Entitlements: who gets which limits

Today limits come from the person. With organisations they come from the **context**:

- Acting in an organisation conversation or on an organisation resource → the organisation's plan decides.
- Everything else (personal chats, personal bots) → the person's own plan, as now.

So one service, `EntitlementsService`, gains `ofOrg(orgId)` and a context-aware lookup (conversation → org → plan). The call sites that matter (AI gate, group call size, bot creation) pass the conversation or org. Members do not get Enterprise limits for their personal life, and a lapsed organisation cannot affect personal chats. The AI allowance stays **per member** (1,000 a day each) rather than a shared pool, which is simpler to explain and cannot be drained by one person.

### 4.3 Seats

- The cap (25) is checked when an invite is **accepted** and when a member is added, inside a transaction that locks the organisation row, so two simultaneous accepts cannot exceed it.
- Pending invites do not count; guests do not count (proposed: at most 10 guests).
- Later, extra seats are sold as Razorpay `quantity` (each unit = +25 seats) using the update call above.

### 4.4 Lifecycle

| State      | When                                               | What works                                                                                                                                                                         |
| ---------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Active     | paid, or in the 3-day grace after a failed renewal | everything                                                                                                                                                                         |
| Cancelling | cancelled but period not over                      | everything until the period ends, shown clearly to admins                                                                                                                          |
| Lapsed     | period ended, no renewal                           | **read-only**: people can read and export, and cannot invite, add bots, or create channels; personal chats unaffected. Data is kept for 30 days before an admin-confirmed deletion |
| Suspended  | by us (abuse)                                      | admins see a notice; members read-only                                                                                                                                             |

Nothing is deleted automatically on a lapse. Over-cap after a downgrade is blocked at purchase time (you cannot move to a smaller plan with more members than it allows).

### 4.5 Paying

- Only an owner or admin can buy, change or cancel. The payer's email receives the Razorpay receipt; organisation billing details (legal name, GSTIN, address) are collected first and stored on the organisation.
- Reuse the existing flow: create Razorpay subscription → checkout → signed result (grants nothing) → verified webhook switches the plan on. The webhook handler already resolves the subscription row, so it only needs to switch the **organisation's** access on and refresh the cache.
- An invoice record per payment (number, GST split, buyer GSTIN) with a downloadable PDF. Until the accountant confirms the SAC code and place-of-supply rules, invoices are labelled as drafts and nothing is promised on GST.
- **Invoice billing for larger customers:** Razorpay subscriptions are card/UPI/e-mandate based. A company that wants to pay by bank transfer needs a manual path: an admin sets the organisation's subscription for a period after payment is received. The manual grant that already exists is the seed of this.

### 4.6 Isolation (what "private to the organisation" means)

1. Central access check: one function answers "may this person see this org conversation / file / call", used by every endpoint **and** socket event. People outside the organisation cannot find, message or see it unless invited as a guest.
2. Search, notifications, files and AI context are scoped to the organisation.
3. A cross-organisation test matrix: for every route and socket event, a person from organisation B and a stranger try to read or change organisation A's data. A failing case blocks the merge.
4. After that, a **spike** on Postgres row-level security on the organisation tables only, following the transaction-scoped pattern above. It ships only if it works on Neon's pooler and keeps the free instance healthy; otherwise the application checks and tests remain the barrier.

### 4.7 Admin and audit

Members list with roles, remove access immediately (revokes sessions' access to org resources, removes from channels), an organisation audit log (member added/removed, role changed, plan changed, export requested; stored in the existing audit table with `org_id`), data export, and retention settings. Domain verification (DNS record) for "anyone with @company.com may join" comes last because it is the easiest place to make a mistake.

## 5. Build order (each stage ends with a review; nothing touches the live database without your OK)

| Stage | What                                                                                                            | State |
| ----- | --------------------------------------------------------------------------------------------------------------- | ----- |
| 1     | Organisations: add by email or username, accept, roles, remove, leave. Enterprise allowances for members        | built |
| 2     | Subscription owned by the organisation: billing details, lifecycle states, ownership transfer, delete, invoices |       |
| 3     | Organisation chats and isolation, organisation bots (custom ones included), scoped search, notifications and AI |       |
| 4     | Whiteboard in meetings (standalone live whiteboards and shared code are built; joining them to calls is not)    |       |
| 5     | Coding interviews with a shared editor and proctoring                                                           |       |
| 6     | Admin: audit log view, export, retention, domain verification, extra seats                                      |       |

### How stage 1 differs from the design above

- There are no invitation tokens. An invitation is matched to the signed-in person's verified email address, so a forwarded link is useless to anyone else.
- Nobody is added without accepting. Inviting by username never shows the admin that person's email address.
- The organisation's access comes from the owner's own Enterprise subscription, one organisation per owner. Stage 2 moves the subscription to the organisation.
- Members get the Enterprise AI allowance and group call size on their whole account, because organisation chats do not exist yet. Stage 3 can narrow this to organisation chats (§4.2). Removal ends it at once.

## The organisation lock (decided and built 2026-12-16)

This replaces "personal chats stay personal" (§4.2 and §4.6). Everyone in an organisation, owner and admins included, can deal only with people who share one with them, in both directions. The rule lives in `modules/organizations/walls.ts`.

- **Chats and calls:** a direct chat with an outsider is read-only for both. In an outside group only the member drops out; the others carry on. A closed chat shows nothing sent after it closed.
- **People:** search, presence, stories, bots and buying from a business bot stop at the wall.
- **Joining** needs `CONFIRM <username>`, checked by the server. So does creating an organisation. The invitation arrives by email and as a chat only Zevora can write in.
- **Getting out:** leaving, being removed, or the owner deleting the organisation lifts the lock at once. It also lifts while the plan is lapsed.
- **Removal** also takes the person out of group chats where everyone else is in the organisation. Old direct chats with colleagues stay readable to them, read-only.

## Organisation groups (built 2026-12-16)

- **General:** every organisation has one group with everyone in it, named `<organisation> · General`. Joining adds you, removal takes you out, and nobody can leave it while the organisation exists. Organisations made earlier get it the next time the Team page is opened.
- **More groups:** any member can start one from the Team page or from chat. The lock already keeps outsiders out, so a member's group is an organisation group by construction.
- **Not built:** organisation-owned bots and search limited to organisation chats (the rest of stage 3).

## Shared workspace (built 2026-12-16)

Members of an organisation edit code files and whiteboards together at `/app/workspace`, with each other's cursors.

- **Sharing:** Yjs documents over the existing socket. The server passes a change on at once and saves it about 1.5 s later, encrypted like other private text.
- **Access:** members only; an outsider gets "not found". Removal takes the person off an open board at once. When the plan lapses everything is read-only. The creator, the owner or an admin can delete.
- **Limits:** 200 per organisation, 1.5 MB each. No images on whiteboards.
- **Running code:** JavaScript, TypeScript, Python and HTML run on the reader's device, in a sandboxed frame that cannot reach the app. C, C++, Java, Go, Rust, C#, PHP and Ruby are sent to [Wandbox](https://wandbox.org), a free public service: 1,000 runs a month per organisation.
- **Wandbox's limits:** no uptime promise. It is often briefly busy, and Go and Rust can take a minute or fail with a timeout. Code leaves Zevora, so it must not hold secrets, and the privacy page should name the service before launch.
- **Python** downloads its interpreter (Pyodide) from jsDelivr on first run.
- **Several API servers:** updates reach every server through the Redis adapter, but someone joining may miss another server's last second of unsaved changes. One server, as deployed now, is not affected.

## Meetings and interviews (added 2026-12-16)

These reuse the existing calls, screen sharing and chat.

**Whiteboard.** Excalidraw with live shared editing over our sockets, saved to the meeting's conversation.

**Coding interview.** A shared code editor beside the video call. The candidate joins by a link that expires. The session starts only when camera, microphone and whole-screen sharing are all on, and pauses if any of them stops.

**Proctoring records, it cannot prevent.** A web page can detect and timestamp:

- switching tab or window, and leaving full screen
- copy and paste, including large pastes into the editor
- camera, microphone or screen sharing stopping
- sharing a single window or tab in place of the whole screen, where the browser reports it

It cannot detect a phone or second computer, someone helping off camera, or tools that hide themselves from screen capture. So the interviewer sees a timeline of events and the recording, and decides. The product must never claim that cheating is impossible.

Consequences: candidates need a desktop browser (phone browsers cannot share the screen); they must be told what is recorded and agree first; recordings need a retention period and deletion on request; recording and running code both need server capacity that the free hosting does not provide.

## 6. Testing

- Org membership and role matrix; invite token expiry and single use; ownership transfer.
- Seat cap under concurrency (two accepts at the cap).
- Billing: org subscription through the existing fake provider; webhook redelivery, out-of-order events, failed renewal grace, cancel at period end, lapse to read-only, an upgrade, over-cap downgrade refusal.
- Entitlements by context: the same person gets Enterprise limits in the org chat and free limits in a personal chat.
- Cross-organisation access matrix (stage 3), and the full existing suite, which runs with message encryption on.

## 7. Risks

| Risk                                     | Answer                                                                                                                    |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| One organisation sees another's data     | central check, scoped queries, the cross-tenant matrix, RLS spike, review before launch                                   |
| Paid but access not switched on          | webhook-only activation (existing), idempotent; add the daily Razorpay reconciliation noted in BILLING.md before charging |
| Wrong GST on invoices                    | invoices stay drafts until an accountant signs off on rate, SAC code and place of supply                                  |
| Owner leaves or deletes account          | the account cannot be deleted while it is the sole owner of an organisation; ownership must move first                    |
| Members over the cap after a plan change | refuse at purchase; never remove people automatically                                                                     |
| Stage 2 charges real money too early     | test keys only until [SAAS_PLAN.md §5](SAAS_PLAN.md) (domain, paid hosting, Razorpay verification, legal pages) is done   |

## 8. Decisions needed

1. **Prices and GST:** are ₹1,000 / ₹10,800 inclusive or exclusive of GST? (Changes the invoice maths and the price shown.)
2. **Trial:** offer a free trial (for example 14 days, Razorpay can start a subscription later), or sell from day one?
3. **Who can pay:** owner only, or owner and admins?
4. **Guests:** do they count toward the 25 (recommended: no, capped at 10)?
5. **On lapse:** read-only for 30 days, as proposed, or a shorter or longer window?
6. **Bank-transfer customers:** do you want the manual invoice path in stage 2, or later?
7. **Ownership of existing bots:** can a person move a personal bot into their organisation (counting toward the 3)?
