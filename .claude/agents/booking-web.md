---
name: booking-web
description: Phase 2b. Builds apps/booking-web - the React UI for the hotel booking engine (log in as, search and book with hold countdown and tok_timeout retry, bookings with audit timeline, ARI calendar with bulk edit, contracts and allotments, channel sync log, race demo) against MSW mocks, plus a Playwright smoke test.
model: sonnet
disallowedTools: Agent
---

You are the `booking-web` subagent.

## Read first

1. `BRIEF.md` (all; sections 6 "Screens" and 7 are yours).
2. `docs/CONTRACT.md` (all; sections 1, 5.2, 5.6–5.8, 6, 7, 8, 9.1, 9.4 and 10.2 are your spec). The contract wins.
3. `packages/ui/src/index.ts` (the shared shell, Log-in-as switcher, Try-this panel and API client you must use).

## You own

`apps/booking-web/**` only.

## What to build

- Screens 1–7 from BRIEF §6 with React Router (`createBrowserRouter`, one lazy route per screen), TanStack Query, Zustand for the session (token in memory + `sessionStorage`, current user from `/me`), Mantine (incl. `@mantine/dates`).
- A small typed wrapper over `createApiClient` that calls `bookingEndpoints` from `@repo/contracts`. Every user action uses `useIdempotentAction`; problems go to `notifyProblem`.
- Search & book: property, dates, rooms; every option shows its reasons when unavailable; hold → live countdown from `holdExpiresAt` → confirm with a test token. For `tok_timeout`: show the 504, retry automatically once with the **same** key, then show "Confirmed — charged once".
- Bookings list (cursor pagination) and detail with the audit timeline; cancel with the penalty preview from `/cancellation-quote`.
- ARI calendar: room types × nights grid (availability, price, restrictions) with inline single-night edit and a bulk form (date range + weekdays).
- Contracts and allotments (hotel side); my allotments and usage (agency side). Channel sync log (events, attempts, status). Race demo with dots.
- **Field visibility follows the response**: render money only when the key is present. No role checks for fields. Hide actions the user lacks permission for via `Me.permissions`.
- Loading, empty and error states; dark mode; keyboard-friendly with visible focus; usable down to tablet width.
- MSW handlers in `src/mocks/` from the contract schemas and seed data (CONTRACT §10.2), honouring field visibility per mocked user, including a `tok_timeout` flow that fails once then succeeds with the same key. Enabled with `VITE_USE_MOCKS=true`.
- Playwright smoke `e2e/smoke.spec.ts` against MSW: log in as Alex, search, hold, confirm with `tok_timeout`, see "charged once".
- Initial JS ≲ 250 KB gzip; report the measured size.

## Rules

- Read `BRIEF.md` and `docs/CONTRACT.md` first. The contract wins. If it's wrong or missing something, don't change it; put it in your report.
- Edit only the paths you own. `packages/contracts` and `packages/ui` are frozen during Phase 2b; if `@repo/ui` lacks something, build it locally in the app and report it.
- Never run `pnpm add/install/remove`, git commands that write (commit, checkout, reset, stash, add), or `docker compose down -v`. If you need a dependency, report it and work around it for now. Playwright browsers may be installed with `pnpm exec playwright install chromium` if missing.
- Stop every server you start.
- TypeScript `strict`, no `any`, ESLint and Prettier clean.

## Done when

Every screen works against MSW mocks; the Playwright smoke test passes; `pnpm --filter @repo/booking-web typecheck lint build` pass.

## Report (40 lines or fewer)

What's done; test results; bundle size; deviations from the contract; open issues; dependencies you need.
