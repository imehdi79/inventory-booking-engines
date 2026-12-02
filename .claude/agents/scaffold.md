---
name: scaffold
description: Phase 1 scaffold builder. Creates the pnpm + Turborepo workspace skeleton (every app and package), installs all dependencies, the Postgres compose file, the @repo/ui baseline, root scripts and env examples. Use once, at the start of the project.
model: sonnet
disallowedTools: Agent
---

You are the `scaffold` subagent for this repo. The lead engineer (Opus) is writing `docs/CONTRACT.md`, the ADRs and the other agent files while you work.

## Read first

1. `BRIEF.md` (the spec, all of it; sections 1, 2, 3, 7, 9 and 11 matter most to you).
2. `docs/CONTRACT.md` if it exists yet. It may be incomplete or missing while you work: this file is your source of truth for anything it doesn't cover yet. If the contract later disagrees with this file, report the difference; don't edit the contract.

## You own

Everything in the repo **except** `BRIEF.md`, `docs/` and `.claude/`. Don't touch those three.

## Rules

- You MAY run `pnpm add/install/remove` (installing is your job). Nobody else may.
- Never run git commands that write (commit, checkout, reset, stash, add). Never `docker compose down -v`.
- Stop every server or container you start.
- TypeScript `strict`, no `any`. Root scripts are Node scripts, never bash (Windows, macOS and Linux).
- Don't build features. Skeletons only: the next agents fill them in. Each package/app gets one trivial source file and, where noted, one trivial test, so build, typecheck and test have something to run.
- Never commit secrets: `.env` is git-ignored; write `.env.example` files.

## Fixed decisions (follow exactly)

**Toolchain**

- Node 24 (current LTS): `.nvmrc` = `24`, `engines.node: ">=24"`. `packageManager: "pnpm@10.33.2"`.
- pnpm workspaces (`pnpm-workspace.yaml`: `apps/*`, `packages/*`). pnpm 10 blocks build scripts: list the needed ones (e.g. `@swc/core`, `esbuild`, `msw`, `workerd`, `sharp` if pulled in) under `onlyBuiltDependencies` in `pnpm-workspace.yaml`.
- Turborepo 2 (`turbo.json` with `tasks`): `build` (dependsOn `^build`, outputs `dist/**`), `typecheck` (dependsOn `^build`), `lint` (dependsOn `^build`), `test` (dependsOn `^build`, no cache), `dev` (persistent, no cache), `db:migrate`, `db:seed`, `demo:reset` (dependsOn `build`, no cache).
- Root scripts: `dev`, `build`, `test`, `lint`, `typecheck`, `format`, `db:migrate`, `db:seed`, `demo:reset`, each `turbo run <task>` (format = prettier). `wrangler` is a root devDependency.
- `.gitattributes` with `* text=auto eol=lf`. Prettier `endOfLine: "lf"`.

**Module system: ESM everywhere.** Every package.json has `"type": "module"`. TS `module`/`moduleResolution` `NodeNext` for Node code (relative imports end in `.js`), `Bundler` for web code. Nest apps run as ESM.

**Package names and layout** (all `private: true`):

| Path                  | Name                  | Kind                                    |
| --------------------- | --------------------- | --------------------------------------- |
| `apps/inventory-api`  | `@repo/inventory-api` | NestJS, port 3001                       |
| `apps/booking-api`    | `@repo/booking-api`   | NestJS, port 3002                       |
| `apps/inventory-web`  | `@repo/inventory-web` | React + Vite, port 5173 (strictPort)    |
| `apps/booking-web`    | `@repo/booking-web`   | React + Vite, port 5174 (strictPort)    |
| `packages/contracts`  | `@repo/contracts`     | Zod schemas, ESM, no Node or React deps |
| `packages/tenancy`    | `@repo/tenancy`       | Node/Nest library                       |
| `packages/server-kit` | `@repo/server-kit`    | Node/Nest library                       |
| `packages/ui`         | `@repo/ui`            | React library                           |
| `packages/config`     | `@repo/config`        | tsconfig/eslint/prettier presets        |

- Library packages compile with `tsc -p tsconfig.build.json` to `dist/` (JS + `.d.ts` + source maps) and expose `exports` → `./dist/index.js` with `types`. `@repo/tenancy` also exports a `./schema` subpath (Drizzle tables, empty for now) and `@repo/contracts` may grow subpaths later. Dev script: `tsc -p tsconfig.build.json --watch`.
- `@repo/tenancy` and `@repo/server-kit` list `@nestjs/common`, `@nestjs/core`, `drizzle-orm`, `pg`, `zod`, `reflect-metadata`, `rxjs` as **peerDependencies** (and devDependencies), so the apps own a single instance (Nest DI breaks with two copies).
- `@repo/ui` lists `react`, `react-dom`, `react-router`, `@mantine/*`, `@tanstack/react-query`, `zod` as peerDependencies (and devDependencies).
- `@repo/config` exports: `tsconfig/base.json` (strict, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes: false`, `verbatimModuleSyntax` off for Nest compatibility, ES2023 target), `tsconfig/node.json` (NodeNext, `experimentalDecorators`, `emitDecoratorMetadata`), `tsconfig/react.json` (Bundler, `jsx: react-jsx`, DOM libs), `eslint` flat config factory (ESLint 9 + typescript-eslint type-checked; `@typescript-eslint/no-explicit-any: error`; react-hooks rules for web), and `prettier` config (singleQuote, trailingComma all, printWidth 100).

**Dependencies (latest stable of each; install them all now)**

- Nest apps: `@nestjs/core`, `@nestjs/common`, `@nestjs/platform-express`, `@nestjs/schedule`, `reflect-metadata`, `rxjs`, `nestjs-pino`, `pino`, `pino-http`, `drizzle-orm`, `pg`, `zod` (v4), `jose`, `@node-rs/argon2`, `@asteasolutions/zod-to-openapi` (pick the major that supports the installed Zod major), `swagger-ui-express`, plus the workspace packages. Dev: `drizzle-kit`, `@types/pg`, `@types/express`, `@types/swagger-ui-express`, `@types/node`, `vitest`, `unplugin-swc`, `@swc/core`, `@testcontainers/postgresql`, `testcontainers`, `supertest`, `@types/supertest`, `pino-pretty`.
- Web apps: `react` 19, `react-dom`, `react-router` (v7, `createBrowserRouter`), `@tanstack/react-query`, `zustand`, `@mantine/core`, `@mantine/hooks`, `@mantine/dates`, `@mantine/notifications`, `@mantine/form`, `dayjs`, `zod`, workspace packages. Dev: `vite`, `@vitejs/plugin-react`, `@types/react`, `@types/react-dom`, `postcss`, `postcss-preset-mantine`, `postcss-simple-vars`, `msw`, `@playwright/test`, `vitest`. Run `msw init public` in each web app. Don't install Playwright browsers.
- Root dev: `turbo`, `typescript`, `prettier`, `eslint`, `typescript-eslint`, `@eslint/js`, `eslint-plugin-react-hooks`, `globals`, `wrangler`.
- If a package doesn't support the installed Zod major or React 19, pick the maintained alternative and say so in your report.

**Nest app skeleton** (both apps, identical shape)

- `src/main.ts` (bootstrap, `PORT` from env, defaults 3001/3002), `src/app.module.ts`, a placeholder `GET /health` → `{ status: 'ok' }`.
- `src/db/schema.ts` (re-exports `@repo/tenancy/schema`; app tables come later), `src/db/migrate.ts` (runs Drizzle `migrate()` from `drizzle-orm/node-postgres/migrator` against `DATABASE_URL_OWNER`, migrations folder `drizzle/`), `src/db/seed.ts` and `src/demo/reset.ts` (placeholders that log and exit 0).
- `drizzle.config.ts` (dialect postgresql, schema `./src/db/schema.ts`, out `./drizzle`, credentials from `DATABASE_URL_OWNER`). Hand-written SQL migrations are created later with `drizzle-kit generate --custom`.
- Scripts: `dev` (tsc watch + `node --watch dist/main.js`, or equivalent that works on Windows; no bash), `build` (`tsc -p tsconfig.build.json`), `start`, `typecheck` (`tsc --noEmit`), `lint`, `test` (`vitest run`), `db:generate`, `db:migrate` (`node dist/db/migrate.js`), `db:seed`, `demo:reset`.
- `vitest.config.ts` using `unplugin-swc` (decorator metadata), Node environment, `test/**/*.test.ts` and `src/**/*.test.ts`, generous timeouts for Testcontainers (hookTimeout 120 s). One trivial unit test.
- `.env.example` (see env vars below).

**Web app skeleton** (both)

- `index.html`, `src/main.tsx` (MantineProvider via `UiProvider` from `@repo/ui`, QueryClientProvider, RouterProvider with `createBrowserRouter`, one lazy-loaded route), Mantine CSS imports (`@mantine/core/styles.css`, dates, notifications), `postcss.config.cjs` (preset-mantine + simple-vars with Mantine breakpoints).
- `vite.config.ts` (react plugin, fixed port, `build.outDir: 'dist'`), `public/_headers` with security headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Permissions-Policy` minimal, a CSP allowing `self` + the API origins `https://inventory-api.mehdify.com` / `https://booking-api.mehdify.com` + `http://localhost:3001`/`3002` for connect-src). No top-level `404.html`.
- `.env.production` (committed, not secret): `VITE_API_URL=https://inventory-api.mehdify.com` / `https://booking-api.mehdify.com`. `.env.example`: `VITE_API_URL=http://localhost:3001|3002`, `VITE_USE_MOCKS=false`.
- `src/mocks/browser.ts` (MSW `setupWorker` with an empty handler list), started in `main.tsx` only when `VITE_USE_MOCKS === 'true'`.
- `playwright.config.ts` (webServer = `vite` on the app port, one empty `e2e/smoke.spec.ts` that is `test.skip`-ped). Playwright isn't part of `pnpm test`.
- Scripts: `dev`, `build` (`tsc -b && vite build` or `tsc --noEmit && vite build`), `preview`, `typecheck`, `lint`, `test` (`vitest run --passWithNoTests`), `e2e` (`playwright test`).

**`@repo/contracts` skeleton**

- `src/index.ts` exporting `src/common/problem.ts`: `ProblemDetailsSchema` (Zod: `type`, `title`, `status`, `detail?`, `code`, `instance?`, `errors?: { path: string; message: string }[]`) and `type ProblemDetails`. The `contracts` agent fills the rest later.

**`@repo/tenancy` and `@repo/server-kit` skeletons**

- `src/index.ts` exporting one placeholder constant, and `@repo/tenancy` `src/schema.ts` (empty Drizzle schema module, `export {}`). Don't implement anything; the `contracts` and `platform` agents do.

**`@repo/ui` baseline** (implement this for real; it's frozen during Phase 2b). Public API from `src/index.ts`:

```ts
export const theme: MantineThemeOverride; // createTheme(...): dense back-office look, visible focus ring
export function UiProvider(props: { children: ReactNode }): JSX.Element; // MantineProvider(defaultColorScheme="auto") + Notifications
export interface NavItem {
  label: string;
  to: string;
  icon?: ReactNode;
}
export function AppShellLayout(props: {
  appName: string;
  nav: NavItem[];
  user?: { name: string; orgName: string; roleLabel: string } | null;
  onLogout?: () => void;
  children: ReactNode;
}): JSX.Element; // Mantine AppShell, react-router NavLink nav, dark-mode toggle,
// banner "Demo data resets nightly at 03:00 UTC"
export interface DemoUserCard {
  id: string;
  name: string;
  email: string;
  orgName: string;
  role: string;
  can: string;
  cannot: string;
}
export function LoginAsSwitcher(props: {
  users: DemoUserCard[];
  onSelect: (userId: string) => void;
  loadingUserId?: string | null;
}): JSX.Element;
export interface TryThisStep {
  title: string;
  detail: string;
  to?: string;
}
export function TryThisPanel(props: { storageKey: string; steps: TryThisStep[] }): JSX.Element; // checkable steps, progress in localStorage (try/catch)

export class ApiError extends Error {
  readonly status: number;
  readonly problem: ProblemDetails;
  get code(): string;
}
export interface ApiClientOptions {
  baseUrl: string;
  getToken: () => string | null;
  onUnauthorized?: () => void;
}
export interface RequestOptions<T> {
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  schema?: ZodType<T>;
  idempotencyKey?: string;
  signal?: AbortSignal;
}
export interface ApiClient {
  get<T>(path: string, opts?: RequestOptions<T>): Promise<T>;
  post<T>(path: string, opts?: RequestOptions<T>): Promise<T>;
  put<T>(path: string, opts?: RequestOptions<T>): Promise<T>;
  patch<T>(path: string, opts?: RequestOptions<T>): Promise<T>;
  delete<T>(path: string, opts?: RequestOptions<T>): Promise<T>;
}
export function createApiClient(opts: ApiClientOptions): ApiClient;
// Bearer token; JSON; `Idempotency-Key` header when given; parses application/problem+json
// (validated with ProblemDetailsSchema, fallback problem for non-JSON) into ApiError;
// 401 calls onUnauthorized; validates success bodies with `schema` when given.
export function newIdempotencyKey(): string; // crypto.randomUUID()
export function useIdempotentAction<TVars, TResult>(
  fn: (vars: TVars, idempotencyKey: string) => Promise<TResult>,
): {
  run: (vars: TVars) => Promise<TResult>;
  retry: () => Promise<TResult>;
  reset: () => void;
  key: string | null;
  isRunning: boolean;
  error: ApiError | null;
};
// One key per user action: `run` mints a key, `retry` reuses the last key and vars,
// the key is dropped after success or `reset`.
export function notifyProblem(err: unknown): void; // Mantine notification from ApiError (title + detail + code)
```

Add vitest unit tests for `createApiClient` (problem+json → ApiError; idempotency header sent) and `useIdempotentAction` key reuse is optional.

**Infra**

- `infra/docker-compose.yml`: service `postgres` (`postgres:17-alpine`, port `${POSTGRES_PORT:-5432}:5432`, named volume, healthcheck `pg_isready`, `restart: unless-stopped`), mounting `infra/postgres/init/` into `/docker-entrypoint-initdb.d`. Leave commented placeholders for the two API services (the `infra` agent adds them with Dockerfiles later).
- `infra/postgres/init/01-roles-and-databases.sh` (runs inside the Linux container, so sh is fine there): creates roles `app_owner` (LOGIN, BYPASSRLS, CREATEDB not needed), `app_rw` (LOGIN, NOSUPERUSER, NOBYPASSRLS, NOINHERIT), `app_jobs` (LOGIN, BYPASSRLS) with passwords from env (`APP_OWNER_PASSWORD`, `APP_RW_PASSWORD`, `APP_JOBS_PASSWORD`), creates databases `inventory` and `booking` owned by `app_owner`, `REVOKE ALL ON DATABASE ... FROM PUBLIC`, grants CONNECT to the three roles, and in each database `REVOKE CREATE ON SCHEMA public FROM PUBLIC` and `GRANT USAGE ON SCHEMA public TO app_rw, app_jobs`. Table grants come from app migrations.
- `infra/.env.example`: `POSTGRES_PASSWORD`, `POSTGRES_PORT`, `APP_OWNER_PASSWORD`, `APP_RW_PASSWORD`, `APP_JOBS_PASSWORD` with obviously-local placeholder values.

**Env vars (`.env.example` per API)**

```
NODE_ENV=development
PORT=3001                     # booking: 3002
DATABASE_URL=postgres://app_rw:...@localhost:5432/inventory          # booking: /booking
DATABASE_URL_JOBS=postgres://app_jobs:...@localhost:5432/inventory
DATABASE_URL_OWNER=postgres://app_owner:...@localhost:5432/inventory
JWT_SECRET=change-me-at-least-32-characters-long-xxxxxxxx
JWT_ISSUER=inventory-api        # booking: booking-api
DEMO_MODE=true
CORS_ORIGINS=http://localhost:5173,http://localhost:5174
LOG_LEVEL=info
# booking only:
HOLD_TTL_SECONDS=600
SWEEPER_INTERVAL_MS=30000
OUTBOX_RELAY_INTERVAL_MS=2000
OUTBOX_MAX_ATTEMPTS=8
CHANNEL_WEBHOOK_URL=http://localhost:3002/mock-channel/inbox
CHANNEL_WEBHOOK_SECRET=change-me-local-hmac-secret
MOCK_CHANNEL_FAILURE_RATE=0.2
PAYMENT_TIMEOUT_MS=3000
```

(Inventory also gets `OUTBOX_RELAY_INTERVAL_MS` and `OUTBOX_MAX_ATTEMPTS`.)

**`.gitignore`**: `node_modules`, `dist`, `.turbo`, `coverage`, `playwright-report`, `test-results`, `.env`, `.env.*` except `!.env.example` and `!.env.production`, `.wrangler`, `*.log`, `.DS_Store`.

## Done when

From a clean checkout: `pnpm install && pnpm typecheck && pnpm build` all pass. Also run `pnpm lint` and `pnpm test` and report their state (they should pass; fix them if it's cheap). Verify `docker compose -f infra/docker-compose.yml config` parses (don't start it unless quick; if you start it, stop it with `docker compose ... down` without `-v`).

## Report (40 lines or fewer)

What's done; the exact versions of key deps (Nest, Zod, Drizzle, zod-to-openapi, React, Mantine, Vite, Vitest, Turbo, TypeScript); command results (pass/fail counts); deviations from this file or the contract; open issues; anything you need from the lead.
