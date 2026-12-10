# Local test stack for visual checks

A local copy of the app's data layer for screenshots and Playwright checks (plan section 5).
It never touches production, BINA or any hosted service.

```
Next.js dev server  http://127.0.0.1:3100   (tools/localstack/dev.sh, env from .env.test)
        │  supabase-js, NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:55434
        ▼
gateway (caddy:2)   http://127.0.0.1:55434  /rest/v1/*  -> PostgREST
                                            /storage/v1, /realtime/v1, /auth/v1, /functions/v1 -> 503 JSON
PostgREST v12.2.3   http://127.0.0.1:55433  (direct, for debugging)
        │  role authenticator -> anon / authenticated / service_role (JWT role claim)
        ▼
gestelit-migcheck-db (supabase/postgres 15.8, existing local container), database <db>
```

## Quick start

```bash
cd <worktree>                                   # any Gestelit worktree with node_modules
tools/localstack/up.sh "$PWD" gestelit_visual   # fresh DB + .env.test + PostgREST + gateway + checks
node scripts/seed-visual-check.mjs              # synthetic Hebrew data (reads ./.env.test)
tools/localstack/dev.sh "$PWD"                  # npm run dev -- -p 3100 with .env.test
VISUAL_OUT_DIR=/Users/idantal/Gestelit-wp/visual-baseline npx playwright test tests/visual/smoke.spec.ts
# stop:  Ctrl-C the dev server, then
tools/localstack/down.sh                        # leaves gestelit-migcheck-db running
```

`npx playwright test` also starts the dev server itself (`webServer` in `playwright.config.ts`)
when nothing is listening on 3100.

Use your own database name per worktree (lowercase, digits, `_`). The ports are fixed, so only
one stack runs at a time.

## What each script does

| File | Purpose |
|---|---|
| `up.sh <worktree> <db>` | 1) `gen-env.mjs` writes `<worktree>/.env.test`. 2) `/Users/idantal/Gestelit-wp/tools/migcheck.sh` builds a **fresh** `<db>` (21 Jan dump + every migration in the worktree). `SKIP_MIGCHECK=1` keeps the existing database and seed. 3) Sets the `authenticator` login password (`localstack`) and applies `grants.sql`. 4) Creates the docker network `gestelit-localstack` and attaches the DB container to it. 5) `docker --context colima compose up`. 6) Health check, then `check-supabase.mjs`. |
| `down.sh` | Compose down, detaches the DB container from the network, removes the network. The DB container and its databases stay. |
| `dev.sh <worktree> [port]` | Exports `.env.test` and runs `npm run dev -- -p 3100 -H 127.0.0.1`. Refuses if `.env.test` is not the local stack, mentions the production ref, or the worktree has a `.env.local`. |
| `gen-env.mjs <worktree> <db>` | Generates a local JWT secret and HS256 `anon` / `service_role` keys (valid until 2036), local session secrets and `BINA_SYNC_KEY`. `OPENAI_API_KEY` is empty (no paid calls). Rerunning keeps existing secrets. |
| `check-supabase.mjs [--env file]` | Real supabase-js calls with the generated keys: table, view, mart view, RPC, insert + delete, anon denied, storage 503. |
| `grants.sql` | See "Roles and grants". |
| `guard.mjs` | Shared guard: refuses the production ref `nuhbytocovtywdrgwgzk` always, and any non-local host unless `--allow-remote`. |
| `../../scripts/seed-visual-check.mjs` | The synthetic seed (below). |

## Roles and grants

- The DB image already has `authenticator` (member of `anon`, `authenticated`, `service_role`), but with no password. Over the docker network the DB needs scram, so `up.sh` sets the password `localstack`. That is a cluster-wide change on the throwaway local container only.
- `migcheck.sh` applies the dump and migrations as `supabase_admin`. The hosted project's default privileges belong to role `postgres`, so they never fire here, and `service_role` ends up without grants on most tables. `grants.sql` grants `service_role` everything in `public`, which is what the hosted project has (no migration revokes from `service_role`).
- `anon` and `authenticated` keep only what the migrations grant. That is stricter than hosted, which is the safe direction: the app reads data only with the service key.
- `PGRST_DB_MAX_ROWS=1000`, the same row cap as the hosted API.

## Seed (`scripts/seed-visual-check.mjs`)

All names, customers, suppliers and numbers are invented. Nothing comes from production.

| Data | Rows |
|---|---|
| Portal users (password `Visual-Check-2026`) | `admin@visual.test` (admin), `manager@visual.test` (sales + `sales_manager`), `purchasing@visual.test`, `rep.a@` … `rep.e@visual.test` (5 reps) |
| Workers | 10, codes `9001`–`9010`. W1 `9001` at כריכה, W2 `9002` at אופסט |
| Stations / presets | 8 stations incl. כריכה; 4 route presets; machine-to-station mappings |
| Status definitions | ייצור, תקלה, עצירה, אחר (protected), הכנה, המתנה לחומר |
| Customers | 24 in the BINA client index; 22 with an account manager, 2 without; plus 6 out of touch for לחידוש קשר (3–6 months, 6+ months, never; reps A, B, C) |
| BINA work orders (`bina_dfhazmrashi`) | 40, PKA `91001`–`91040`, mixed `status_text` incl. `16 . נשלח` (8), `17 . מבוטלת` (2), `12 . כריכה` (5); 4 open ones due today, 4 late |
| BINA production control (`bina_dfshelita`) | 92 route rows for orders on the floor |
| Deliveries / customer invoices | 8 / 34 |
| Gestelit jobs | 16 linked to BINA orders, with items, steps and progress |
| Sessions | 60 over the last 7 days, 8 active now, 150 status events |
| Procurement | 12 supplier invoices, 30 lines (matte and glossy laminate, paper, board with a missing unit) from `נוי למינציה (דמה)`, `גטר נייר (דמה)`, `פרש ציפויים (דמה)`, `אחים שחר חומרי דפוס (דמה)`, Jan 2025 to now |
| Sales activity | 45 logs across the 5 reps, some follow-ups overdue |
| Sync health | 1 successful sync run, 6 table runs |

It is idempotent: deterministic ids and upserts, so a rerun keeps the same row counts. Dates are
relative to now, so rerun it right before a capture (active sessions get a fresh heartbeat).

## Playwright

- `playwright.config.ts`: baseURL `http://127.0.0.1:3100`, `he-IL`, `Asia/Jerusalem`. Projects: `desktop` 1440×900, `phone` 390×844, `client-laptop` 1093×614 at `deviceScaleFactor` 1.25 (1366×768 at 125 % zoom until Q20). Loads `.env.test` only and refuses the production ref.
- `tests/visual/helpers.ts`:
  - `loginAs(page, role)` through `/api/auth/login`, and `loginViaForm(page, role)` through `/sign-in`.
  - `findTechnicalNames`: visible-text regex for `mart_|bina_|stg_|rpc_|get_…|undefined|NaN`.
  - `findPurpleOutsideLogo`: computed colours (text, background, border, SVG fill and stroke) equal to `--primary`, or any clearly purple hue, outside `[data-brand-logo]`.
  - `measureHorizontalOverflow`: `scrollWidth <= innerWidth`.
  - `collectConsoleErrors`: console errors and page errors. Realtime and storage noise from the stubbed gateway is listed separately.
  - `captureScreen`: screenshot plus all checks, saved as `<screen>-<role>-<viewport>.png/.json`. With `VISUAL_ENFORCE=1` the checks become soft assertions. The baseline run only records them.
  - `screenshotWholePage`: grows the viewport to the full content height, so the admin shell (inner scroll) is captured whole and fixed bars stay in place.
- `tests/visual/**` is excluded from every vitest config. Unit tests for the guard, `gen-env.mjs` and the technical-name pattern: `tests/unit/visual-harness.test.ts` (part of `npm run test:release`).

## Known limits

- Realtime, storage, auth and edge functions are not part of the stack (the gateway answers 503). Live updates and image uploads do not work.
- AI answers need a model key. `OPENAI_API_KEY` is empty, so AI rows (V0.12, V1.6, …) are blocked here.
- The dev server shows the Next.js dev badge. `captureScreen` hides it before each screenshot.

## Baseline of 460f820 (9 Dec 2026)

`/Users/idantal/Gestelit-wp/visual-baseline/`: `/admin`, `/admin/bina` (admin) and `/sales/dashboard`
(rep A) at all three viewports, with a JSON file of check results next to each PNG. On 460f820 no
technical names, no horizontal scroll at 390 and no console errors were found. The purple scan
flags the nav highlight, primary buttons and icons, and the logo, which has no `data-brand-logo`
marker yet.
