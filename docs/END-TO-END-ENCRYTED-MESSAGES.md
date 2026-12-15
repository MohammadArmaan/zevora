# Encrypted messages (encryption at rest)

Zevora encrypts private text before it is written to Postgres and decrypts it when it is read,
using a secret that lives in the server's environment (`MESSAGE_ENCRYPTION_KEYS`). Someone who
gets a copy of the database, a backup, or a database login sees only ciphertext.

> **What this is, and is not.** This is encryption _at rest_ with a server-held key. It is
> **not** true end-to-end encryption: the server must read messages to deliver them, to run
> Zevora AI, bots and link previews. It protects against database exposure, not against someone
> who has both the database **and** the server's environment variables.

## What is encrypted

| Where         | Fields                                                                        |
| ------------- | ----------------------------------------------------------------------------- |
| Messages      | `body`, and inside `metadata`: `poll`, `location`, `contact`, `calendarEvent` |
| Link previews | `url`, `title`, `description`, `siteName`                                     |
| Stories       | `caption`                                                                     |
| User reports  | `details`, `evidence` (the copied messages)                                   |
| Files         | `fileName`                                                                    |
| Chats         | `title`, `description`                                                        |

Deliberately **not** encrypted: usernames, display names, emails (people search and sign in by
them), and message metadata that is not content (`ai`, `requestedBy`, `callKind`, timestamps,
sender ids, sequence numbers). An attacker with the database can still see _who talked to whom
and when_, not _what was said_.

## How it works

- **Cipher:** AES-256-GCM (authenticated; tampering is detected), a fresh random nonce per value.
- **Key:** `MESSAGE_ENCRYPTION_KEYS="k1:<base64 of 32 random bytes>"`. The working key is
  derived from it with HKDF-SHA256, so the raw secret is never used directly.
- **Stored form:** `zv1:<keyId>:<nonce>:<ciphertext>:<tag>` in the same column as before.
  JSON values become `{ "_enc": "zv1:…" }`.
- **Where:** one Prisma client extension (`packages/db/src/field-encryption.ts`, installed by
  `createPrismaClient`). Every create/update/upsert encrypts the fields above; every query
  result, including nested `include`d rows, is decrypted. No service code handles ciphertext,
  so no read or write path can forget it. The API server and the worker share it.
- **Old plain-text rows keep working.** Only values in the exact `zv1:` format that pass the
  authentication check are decrypted; everything else is returned as is. Encrypting existing
  data is therefore a separate, optional-in-time step (see the runbook).
- **Never scrambled text in the app.** If a value cannot be decrypted (wrong or missing key),
  the app shows `Message can't be displayed` instead of ciphertext, and the rest of the chat
  still loads.
- **No extra database work.** Encryption runs in the API process; there are no extra queries.
  The only schema change is `VARCHAR(n)` → `TEXT` on a few columns, because ciphertext is longer
  than the text (an instant, non-destructive change in Postgres; length limits are still enforced
  by the API's validation).

## Configuration

| Variable                  | Meaning                                                                                                                                                              |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MESSAGE_ENCRYPTION_KEYS` | Comma-separated `id:<base64 32 bytes>`. The **first** key encrypts new data; **all** keys decrypt. Unset = nothing is encrypted (a warning is logged in production). |

Generate a key: `openssl rand -base64 32`, then write it as `k1:<that value>`.

**Local and production must use the same value while they share one database.** The local
`.env` points at the live Neon database; if the two used different keys, each side would write
data the other cannot read.

**Back the key up outside Render and Neon** (for example a password manager). If it is lost,
every encrypted message is permanently unreadable. Nobody, including us, can recover it.

## Runbook: turning it on for the live database

The order matters. Do not skip steps.

1. **Deploy the code first, with no key.** Render's configuration is unchanged. Nothing is
   encrypted yet and everything behaves as before. (Production logs a warning that the key is
   unset.)
2. **Apply the migration** (`VARCHAR` → `TEXT`; instant, no data changes):
   `cd packages/db && pnpm -s migrate:status`, then `pnpm -s migrate:deploy`.
3. **Add the key on Render** (`MESSAGE_ENCRYPTION_KEYS`) and redeploy. From now on **new**
   messages are stored encrypted. Old ones are still plain and still readable.
4. **Put the same key in the local `.env`** (uncomment the prepared line). Do this only after
   step 3, so local and Render never disagree.
5. **Dry run** (writes nothing):
   `pnpm --filter @zevora/api exec tsx --env-file ../../.env src/scripts/encrypt-existing.ts`
   It prints how many rows per table would change.
6. **Apply:** the same command with `--apply`. Safeguards, all automatic:
   - Everything runs in **one transaction**; any problem changes nothing.
   - Every value is proven to decrypt back to the original before it is written.
   - Before the transaction can commit, every changed row is **read back inside it** and
     compared with its original; a single difference rolls the whole thing back.
   - A **backup of the original values** is saved to `~/zevora-encryption-backup-<time>.enc`
     (mode 600, outside the repo, itself encrypted with the key) before the commit. If it cannot
     be written, nothing changes.
   - Values already encrypted are skipped, so running it twice is safe.
   - Each message keeps its original edit time.
7. **Verify.** The script ends with `plain-text rows remaining`; every number must be `0`. Open
   the app and check an old chat, a poll, a location, a file name and a group name. Then in the
   database: `SELECT body FROM messages WHERE body IS NOT NULL AND body NOT LIKE 'zv1:%'` returns
   no rows.
8. **Keep the backup file** somewhere safe until you are happy (it is useless without the key,
   and so is the database). Neon's own point-in-time restore on the same branch is a second
   safety net while its history window lasts; check your plan's window in the Neon console.

### Rolling back

Encryption is reversible with the key, so nothing is lost:

- _Before step 6:_ nothing was changed. Removing the key from Render stops new messages from
  being encrypted, but anything already encrypted shows as unavailable until the key is
  restored, so prefer leaving the key in place.
- _After step 6:_ the app keeps working. If a problem is found, the backup file holds every
  original value (decrypt it with the key); ask for a restore script, or use Neon's
  point-in-time restore on the same branch if the window still covers the change.

## Key rotation

1. Generate a new key and put it **first**: `MESSAGE_ENCRYPTION_KEYS="k2:<new>,k1:<old>"`.
   Keep the old key listed.
2. Deploy with the same value on Render and locally. New and edited data uses `k2`; old data is
   still read with `k1`.
3. Old rows keep their `k1` ciphertext until they are rewritten. A bulk re-encrypt tool is not
   built yet; until then, **never remove an old key** that still has data on it.

## Rules for developers

- Use Prisma (`prisma.message...`) for these tables, never raw SQL, or you will read and write
  ciphertext/plain text by mistake. Raw SQL is fine for counters and ids.
- **You cannot filter or sort by an encrypted column** (`where: { body: { contains: ... } }`
  finds nothing), because every value has a different random ciphertext. Filter by ids,
  conversation, type or time instead. Server-side text search is not available for these fields.
- To protect another text field, add it to `TEXT_FIELDS` in `field-encryption.ts` (and make sure
  its column is `TEXT`), then run the backfill.
- Tests run with a test key (`makeTestEnv`), so the whole suite exercises encrypted rows.

## What this does not protect

- Someone with database access **and** the server environment (or code execution on the server).
- Message text while it moves through Redis (Upstash) and Socket.IO, which carry normal
  messages unencrypted so the server can deliver them.
- Text sent to the AI provider when someone asks Zevora AI or a bot about a chat.
- Push notification text, which is built on the server from the decrypted message.
- Usernames, display names, emails, and who-talks-to-whom metadata.

If you need protection against the server operator, that is true end-to-end encryption
(device-held keys, Signal-style protocol), which would disable server-side AI, previews and
search for those chats. It is a separate project.
