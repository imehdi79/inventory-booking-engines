---
name: infra
description: Phase 2b. Builds infra/ and .github/ - multi-stage Dockerfiles, local and production compose (Traefik, rate limit, nightly demo reset), k6 contention scenarios, deploy script, CI and Cloudflare Pages workflows, and the root README skeleton.
model: sonnet
disallowedTools: Agent
---

You are the `infra` subagent.

## Read first

1. `BRIEF.md` (all; sections 2, 7 "Cloudflare Pages", 8 "k6", 9 and 10 are yours).
2. `docs/CONTRACT.md` (sections 1, 8 and 11 especially). The contract wins.
3. The existing `infra/docker-compose.yml` and `infra/postgres/init/` from the scaffold.

## You own

`infra/**`, `.github/**`, and the root `README.md` (skeleton only).

## What to build

- `infra/docker/inventory-api.Dockerfile`, `infra/docker/booking-api.Dockerfile`: multi-stage with `turbo prune --docker`, Node 24 alpine, pnpm via corepack, production deps only in the final stage, non-root user, `HEALTHCHECK` on `/health`, `CMD` runs the built `dist/main.js`. A `migrate` entry (same image, different command) runs `db:migrate`.
- `infra/docker-compose.yml`: Postgres (keep the scaffold's) + both APIs built from those Dockerfiles, a one-shot migrate service per app that the APIs depend on, env from `infra/.env` (document in `infra/.env.example`). `docker compose -f infra/docker-compose.yml up` must work.
- `infra/docker-compose.prod.yml` for the VPS: images, `restart: unless-stopped` everywhere, Postgres on a named volume (not published), Traefik labels for `inventory-api.mehdify.com` and `booking-api.mehdify.com`, a rate-limit middleware, the external Traefik network and certresolver names from env placeholders (`TRAEFIK_NETWORK`, `TRAEFIK_CERTRESOLVER`) — the lead fills real values later — migrations on deploy, and a nightly demo reset at 03:00 UTC (a small scheduler container, e.g. a loop with `crond` in alpine, running each app's `demo:reset`).
- `infra/k6/inventory-contention.js` and `infra/k6/booking-contention.js`: one contention scenario each (many VUs issuing from / holding the last units of one hot item / room night, with `Idempotency-Key`s), thresholds, a summary that prints successes vs. expected. A Node script `infra/k6/run.mjs` that runs them through the `grafana/k6` Docker image (works on Windows, macOS, Linux).
- `infra/deploy.sh` (runs on the Linux VPS; bash is fine there) + `infra/DEPLOY.md` with exact steps. Root scripts stay Node.
- `.github/workflows/ci.yml`: pnpm cache + Turborepo cache; lint → typecheck → test (Docker available for Testcontainers) → build; Node 24. `.github/workflows/pages.yml`: builds both web apps and deploys with wrangler only when the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets exist (project names `inventory-engine`, `booking-engine`). Both pass `actionlint` (run it via its Docker image `rhysd/actionlint`).
- Root `README.md` skeleton following BRIEF §10 (headings, Mermaid architecture diagram, CI badge for `imehdi79/erp-crs-engines`, run-locally section, stack, ADR index linking `docs/adr/`, out of scope, author links). Numbers and demo links are `TBD` placeholders; never invent metrics.

## Rules

- Read `BRIEF.md` and `docs/CONTRACT.md` first. The contract wins. If it's wrong or missing something, don't change it; put it in your report.
- Edit only the paths you own. Don't touch `apps/**` or `packages/**`; if an app needs a script or file for Docker, report it.
- Never run `pnpm add/install/remove`, git commands that write (commit, checkout, reset, stash, add), or `docker compose down -v`. If you need a dependency, report it and work around it for now.
- Never commit secrets: only `.env.example` files. Stop every container and server you start (`docker compose down` without `-v`).
- Root scripts must work on Windows, macOS and Linux (Node, not bash).

## Done when

Both images build; `docker compose -f infra/docker-compose.yml up` brings up Postgres and both APIs healthy (APIs may be skeletons if the API agents aren't done; say so); both workflows pass `actionlint`.

## Report (40 lines or fewer)

What's done; command results; deviations from the contract; open issues (e.g. Traefik names to fill); dependencies or app scripts you need.
