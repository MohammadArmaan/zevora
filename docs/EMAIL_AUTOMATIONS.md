# Email automations

All email goes through the `email` BullMQ queue (retries, durable) and the SMTP mailer. Templates live in `apps/api/src/modules/mail/templates.ts`; the rules live in `automations.service.ts`.

## Sign-up verification (OTP)

- Registration sends one email with a **6-digit code** (10 minutes, 5 guesses, single use) and a link (24 hours). Either one verifies the address; you cannot sign in before that.
- `POST /auth/verify-email-code { email, code }`: every failure returns the same "wrong or has expired" error, so it can't reveal which emails have accounts. Rate limited per IP and per email.
- Resending issues a new code and invalidates the old one. Codes are stored hashed in Redis (`otp:verify:<userId>`), never in the database.
- The point: an address that can't receive mail can never become an account, so bots cannot register with other people's emails.

## Welcome and feedback

- Welcome email once per account when it is first verified (link, code, or Google sign-in). Guarded in Redis so it can't repeat.
- Three days later a one-time "how is Zevora working for you?" email asks the person to reply; it is skipped for deactivated accounts and for people who turned email notifications off.

## Unread-message digest

Sent when someone has unread messages and is not connected to the app. It names chats and counts only, **never message text**.

| Rule                         | Value                                                                                                                                          |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| First unread message waits   | 2 min (people who open the app in time get no email)                                                                                           |
| Still unread                 | a second email 5 min later, a third 10 min after that, then reminders stop                                                                     |
| New messages after that      | batched into one email, at most every 10 min                                                                                                   |
| Reading the chat             | cancels the pending reminder and restarts at 2 min                                                                                             |
| Flood (150+ unseen messages) | the email goes out immediately (at most once per 10 min) and the next one waits 10 min                                                         |
| Skipped when                 | the person muted the chat, read everything by send time, or turned off "Email me about unread messages" (Settings → Notifications)             |
| Postponed when               | the person is looking at the app as the email falls due (checked again 2 min later). A hidden, unfocused or idle (2 min) window does not count |

Redis keys per recipient: `mailq:pending:<id>` (counts), `mailq:sched:<id>` (the scheduled job), `mailq:cool:<id>` (cooldown), `mailq:flood:<id>`, `mailq:step:<id>` (emails sent in this unread stretch), `mailq:ok:<id>` (cached eligibility, 10 min). Pending counts expire after an hour.

## Operating notes

- Gmail SMTP (App Password) caps around 500 emails/day on free accounts; use a transactional provider (Resend, Postmark, SES) before real traffic. Only `SMTP_*` and `MAIL_FROM` change.
- The feedback email asks people to reply, so `MAIL_FROM` should be an inbox someone reads in production.

## Local and live never share a queue

Digest and feedback jobs become emails only when they run, with links built from the worker's own `FRONTEND_URL`. A `localhost` frontend therefore uses its own queue namespace (`zv-local`), so a laptop pointed at the live Redis cannot send live users `localhost` links. The database and other Redis keys are still shared if your `.env` points at the live ones; use local Postgres and Redis (`pnpm infra:up`) for development.
