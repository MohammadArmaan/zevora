# Zevora

AI-native communication platform: WhatsApp-style messaging and calls, Teams-style professional
collaboration, and an AI layer for summaries, search, scheduling and interview practice.

> Status: **Stage 1 — foundation.** See [docs/DEVELOPMENT_ROADMAP.md](docs/DEVELOPMENT_ROADMAP.md).

## Stack

| Layer    | Tech                                                                                 |
| -------- | ------------------------------------------------------------------------------------ |
| Web      | Next.js 16 (App Router), React 19, Tailwind 4, shadcn/ui, Aceternity UI → **Vercel** |
| API      | Node 24, Express 5, Socket.IO, BullMQ, Zod, Prisma 7 → **Render** (Docker)           |
| Data     | Neon Postgres (+ pgvector), Upstash Redis, AWS S3                                    |
| AI       | Groq behind provider interfaces; self-hosted embeddings                              |
| Calls    | WebRTC with our own signaling; LiveKit for large groups                              |
| Payments | Razorpay                                                                             |

## Repository

```
apps/web            Next.js frontend
apps/api            Express API + Socket.IO + BullMQ worker (one image, two commands)
packages/contracts  Zod schemas & types shared by web and api (REST DTOs, socket events, errors)
packages/db         Prisma schema, migrations, database client
packages/config     Shared tsconfig / ESLint presets
infrastructure/     Dockerfile, Render blueprint, Kubernetes manifests
docs/               Architecture and design documents (start with ARCHITECTURE.md)
```

## Getting started

Prerequisites: Node 24 (`nvm use`), pnpm 11 (`corepack enable`), Docker.

```bash
pnpm install
cp .env.example .env
pnpm infra:up        # Postgres :5433, Redis :6379, S3 (RustFS) :9000/:9001, Mailpit :8025
pnpm db:migrate      # apply migrations to the local database
pnpm dev             # web on :3000, api on :4000
```

Open http://localhost:3000. The badge at the top shows whether the web app can reach the API.

| Command                                      | What it does                                    |
| -------------------------------------------- | ----------------------------------------------- |
| `pnpm dev`                                   | Run web + api in watch mode                     |
| `pnpm build`                                 | Build everything                                |
| `pnpm lint` / `pnpm typecheck` / `pnpm test` | Quality gates (same as CI)                      |
| `TEST_INTEGRATION=1 pnpm test`               | Also run tests against the local Postgres/Redis |
| `pnpm db:migrate`                            | Create/apply a migration in development         |
| `docker compose --profile full up --build`   | Run the production API image + migrator locally |

## Deployment (summary — details in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md))

- **Web → Vercel.** Root directory `apps/web`. Set `API_ORIGIN` (Render URL) and the `NEXT_PUBLIC_*` vars.
  The browser calls `/api/v1/*` on the Vercel domain and Next.js proxies it to Render, so auth cookies stay first-party.
- **API → Render** via `infrastructure/render/render.yaml`. The GitHub `deploy` workflow migrates Neon and then
  triggers the Render deploy hook.
- **Free-tier keep-alive:** the API pings its own `KEEPALIVE_URL`, and `.github/workflows/keep-alive.yml` pings
  `/health/live` every 5 minutes, which also wakes a sleeping instance.
