# syntax=docker/dockerfile:1.7
# Zevora API / worker / migrator images. Build from the repository root.
#
#   docker build -f infrastructure/docker/api.Dockerfile -t zevora-api .                     # runtime (default)
#   docker build -f infrastructure/docker/api.Dockerfile --target migrator -t zevora-migrate .
#
# The runtime image runs both processes:
#   api:    node dist/server.js   (default CMD)
#   worker: node dist/worker.js
# Migrations run from the separate `migrator` target (CI job / k8s Job / compose service),
# so the runtime image does not carry the Prisma CLI (~250 MB).

ARG NODE_VERSION=24

# ── 1. Base with pnpm ────────────────────────────────────────────────────────
FROM node:${NODE_VERSION}-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable
WORKDIR /repo

# ── 2. Build: install, generate Prisma client, bundle ────────────────────────
FROM base AS build
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json turbo.json ./
COPY packages/config/package.json packages/config/
COPY packages/contracts/package.json packages/contracts/
COPY packages/db/package.json packages/db/
COPY apps/api/package.json apps/api/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@zevora/api..."
COPY packages ./packages
COPY apps/api ./apps/api
RUN pnpm --filter @zevora/db generate \
 && pnpm --filter @zevora/api build

# ── 3. Migrator: applies Prisma migrations, then exits ───────────────────────
FROM build AS migrator
WORKDIR /repo/packages/db
USER node
CMD ["pnpm", "exec", "prisma", "migrate", "deploy"]

# ── 4. Prune to production dependencies (workspace packages are bundled) ─────
FROM build AS prune
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm --filter @zevora/api deploy --prod --legacy /out \
 && cp -r apps/api/dist /out/dist

# ── 5. Runtime: small, non-root ──────────────────────────────────────────────
FROM node:${NODE_VERSION}-slim AS runtime
RUN apt-get update \
 && apt-get install -y --no-install-recommends tini ca-certificates \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production PORT=4000
WORKDIR /app
COPY --from=prune --chown=node:node /out ./
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# tini = PID 1: forwards SIGTERM to node and reaps zombies.
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "--enable-source-maps", "dist/server.js"]
