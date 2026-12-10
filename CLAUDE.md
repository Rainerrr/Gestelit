# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Gestelit Work Monitor - A manufacturing/production floor real-time worker session tracking and admin management system built with Next.js 16, React 19, TypeScript, and Supabase.

## Commands

```bash
npm run dev      # Start development server (localhost:3000)
npm run build    # Build for production
npm run lint     # Run ESLint
npm run test     # Run tests in watch mode
npm run test:run # Run tests once
```

### Testing
Integration tests use Vitest and run against the live Supabase database. Tests are in `tests/integration/`:
- `session-lifecycle.test.ts` - Session creation, status mirroring, concurrent updates
- `status-definitions.test.ts` - Protected status rules, deletion reassignment, scoping
- `malfunctions.test.ts` - State machine transitions (open/known/solved)
- `quantity-reporting.test.ts` - WIP updates and quantity tracking
- `worker-flow-job-selection.test.ts` - Job item binding and pipeline flow
- `first-product-qa.test.ts` - First product QA gate workflow

Run a single test file:
```bash
npm run test -- tests/integration/session-lifecycle.test.ts
```

Test setup (`tests/setup.ts`) and `tests/global-teardown.ts` load `.env.test` (see `.env.test.example`), never `.env.local`, and refuse to run when the Supabase URL is the production project. Until a test database exists, run only `npm run test:release`.

### Supabase Migrations

```bash
npx supabase migration new <migration_name>  # Create new migration
npx supabase db push                         # Apply migrations to remote
```

Migrations are in `supabase/migrations/` with timestamp prefixes (YYYYMMDDHHMMSS).

> **Production Database:** Main project is `nuhbytocovtywdrgwgzk`. Use branches for experimental changes.

## Architecture

### Tech Stack
- **Framework**: Next.js 16 (App Router) with React 19
- **Database**: Supabase (PostgreSQL) with Row Level Security
- **Styling**: TailwindCSS + shadcn/ui components
- **Language Direction**: RTL-first (Hebrew primary, Russian secondary)
- **Path Alias**: `@/` resolves to project root

### Key Directories
- `app/(worker)/` - Worker-facing flow (login → station → job → checklist → work)
- `app/admin/` - Admin dashboard, history, management pages
- `app/api/` - Backend API routes (all use service role Supabase client)
- `lib/data/` - Server-side Supabase query functions (reusable across routes)
- `lib/api/` - Client-side API wrappers (auto-add auth headers)
- `lib/hooks/` - Real-time subscription hooks (`useRealtimeSession`, `useRealtimeReports`, `useRealtimeJobProgress`, `useLiveDuration`, `useJobItemTimer`)
- `lib/constants.ts` - Session timeouts, heartbeat intervals, grace periods
- `lib/types.ts` - All TypeScript types for domain entities
- `hooks/` - Page-level hooks (`useTranslation`, `useSessionHeartbeat`, `useIdleSessionCleanup`, `useAdminGuard`, `useSessionBroadcast`)
- `contexts/` - React contexts (`WorkerSessionContext`, `LanguageContext`, `PipelineContext`, `JobProgressContext`, `AdminSessionsContext`, `NotificationContext`)
- `components/work/` - Worker session UI components (progress panel, dialogs, pipeline display)
- `components/worker/` - Worker flow components (job cards, station selection)
- `components/dialogs/` - Shared dialog components used across worker/admin
- `components/layout/` - Layout components (page-header)
- `components/forms/` - Form components (form-section, creatable-combobox)
- `supabase/migrations/` - Database migrations (run via Supabase CLI)
- `docs/` - Comprehensive documentation (see `docs/README.md` for index)

### Authentication Pattern
- **Workers**: `X-Worker-Code` header validated server-side via `lib/auth/permissions.ts`
- **Admin**: Session cookie (`admin_session`, 60-min TTL) or `X-Admin-Password` header
- **Supabase**: API routes use `createServiceSupabase()` (service role bypasses RLS)

### Session Lifecycle
1. Login (worker code) → Station selection → Job item selection → Start checklist → Active work → End checklist → Complete session
2. Job items bound to sessions via `job_item_step_id` (pipeline position)
3. Worker can resume within 5-minute grace period if session still active
4. Heartbeat pings every 15 seconds; idle sessions auto-closed after 5 minutes
5. Quantity reporting triggers WIP updates via `update_session_quantities_v6()`

### Status Event System
- `status_definitions` table (configurable, not hardcoded enum)
- Two scopes: `global` (all stations) or `station` (station-scoped)
- Three machine states: `production`, `setup`, `stoppage`
- `sessions.current_status_id` mirrors latest status for efficient dashboard queries
- Status colors constrained to 15 allowed hex palette values
- Protected statuses (production, malfunction, other) marked with `is_protected` column

### Data Layer Pattern
- All Supabase queries centralized in `lib/data/` for reuse across API routes
- Service role required for all data functions
- API routes in `app/api/` call functions from `lib/data/`
- Client-side code uses wrappers from `lib/api/client.ts` (auto-adds auth headers)

**PostgreSQL RPC Functions:**
- `create_status_event_atomic()` - Atomically closes previous event, inserts new event, mirrors to sessions
- `create_session_atomic()` - Creates session with job item binding in single transaction
- `update_session_quantities_v6()` - Independent station reporting: increments good_reported/scrap_reported
- `end_production_status_atomic_v2()` - Ends production status with quantity reporting (calls v6)
- `get_jobs_with_stats()` - Aggregates job data with session totals (good/scrap counts, scrap toward completion)
- `setup_job_item_pipeline()` - Creates job_item_steps from station array

**Key Data Modules:**
- `lib/data/sessions.ts` - Session lifecycle operations
- `lib/data/jobs.ts` - Job CRUD, aggregation for admin
- `lib/data/job-items.ts` - Job item queries, available jobs for station, WIP balances
- `lib/data/pipeline-presets.ts` - Pipeline preset CRUD, step management
- `lib/data/reports.ts` - Unified report system (malfunction/general/scrap), station grouping, view transformations
- `lib/data/status-definitions.ts` - Status configuration (global/station scoped)
- `lib/data/first-product-qa.ts` - First product QA gate operations
- `lib/data/admin-dashboard.ts` - Dashboard queries, session aggregations
- `lib/data/workers.ts` - Worker CRUD operations
- `lib/data/stations.ts` - Station configuration and queries
- `lib/data/checklists.ts` - Start/end checklist management
- `lib/data/maintenance.ts` - Station maintenance tracking and interval checks
- `lib/data/notifications.ts` - Admin notification management and due job scanning
- `lib/data/report-reasons.ts` - Report reason label CRUD
- `lib/data/station-reasons.ts` - Station-scoped malfunction reason queries

## Cursor Rules (Important Conventions)

### Hebrew Text Handling
- UTF-8 encoded, no BOM
- Output Hebrew literally (א–ת), no nikud (vowels)
- No HTML entities or Unicode escapes (\u05E9)

### Styling Rules
- RTL-first: Root layout `dir="rtl"`, labels on right
- shadcn/ui foundation only (no custom CSS frameworks)
- Modern, clean design: no gradients, blobs, glowing effects
- Neutral backgrounds, 1–2 accent colors

### React/Frontend Rules
- Early returns for readability
- Tailwind classes only (no custom CSS)
- `handle` prefix for event handlers (handleClick, handleSubmit)
- Const arrow functions over function declarations

## Pipeline System (Job System Architecture)

The system uses a pipeline-based architecture for production tracking. Each job contains job items, and each job item has a pipeline of stations (steps) defining its production flow.

### Core Concepts

**Pipeline Presets:**
- Reusable templates for common production flows
- Stored in `pipeline_presets` + `pipeline_preset_steps` tables
- Stations can participate in multiple presets (no exclusivity)
- Admin manages via `/admin/manage` → Pipeline Presets tab

**Job Items:**
- Master production units with custom `name` and `planned_quantity`
- Each item has a pipeline defined by `job_item_steps`
- Optional `pipeline_preset_id` records provenance (which preset was used)
- `is_pipeline_locked` becomes true after first production event (immutable)

**Job Item Steps:**
- Represents a station position in a job item's pipeline
- `position` (1-indexed) defines order
- `is_terminal` marks the final station (where completed products are counted)
- Sessions bind to specific steps via `job_item_step_id`

### Independent Station Reporting

Each station reports its own production quantities independently (no upstream/downstream consumption):
1. **All stations**: Report `good_reported` and `scrap_reported` independently
2. **Terminal station**: Totals feed `job_item_progress.completed_good` and `completed_scrap`
3. **Completion**: `completed_good + completed_scrap >= planned_quantity`
4. **Overproduction**: Allowed - no caps on reported quantities
5. **Job items**: Always selectable regardless of completion percentage

**Key Tables:**
- `wip_balances` - Per-step reported totals (`good_reported`, `scrap_reported`)
- `job_item_progress` - Aggregated completion stats per job item (`completed_good`, `completed_scrap`)

### Session Totals vs Job Progress
- **Session totals**: Per-session quantities tracked in context (`good`, `scrap`)
- **Job item progress**: Aggregated across all sessions for the job item
- Session totals reset when switching job items (totals are per-job-item, not per-session)

### Database Schema (Pipeline)

```
pipeline_presets          job_items                  job_item_steps
├─ id                     ├─ id                      ├─ id
├─ name                   ├─ job_id                  ├─ job_item_id
├─ description            ├─ name (required)         ├─ station_id
├─ is_active              ├─ planned_quantity        ├─ position
└─ pipeline_preset_steps  ├─ pipeline_preset_id?     ├─ is_terminal
   ├─ station_id          ├─ is_pipeline_locked      └─ wip_balances
   └─ position            └─ is_active                  ├─ good_reported
                                                        └─ scrap_reported
```

## Key Patterns

### Status Mirroring (Atomic)
Status events are created via the `create_status_event_atomic()` PostgreSQL function, which atomically:
1. Closes any open status events for the session
2. Inserts the new status event
3. Updates `sessions.current_status_id` and `last_status_change_at`

This eliminates race conditions between concurrent status updates. Admin dashboards subscribe to `sessions` table only.

### Session Snapshots vs FK Joins
The sessions table has both foreign keys and snapshot columns:

**Use snapshots for:**
- Historical records and reports
- Completed sessions display
- Audit trails where original names matter

**Use FK joins for:**
- Active session displays
- Real-time updates
- Current worker/station information

Snapshot columns: `worker_full_name_snapshot`, `worker_code_snapshot`, `station_name_snapshot`, `station_code_snapshot`

### Station-Scoped Reasons
Each station has `station_reasons` JSON array. Default "תקלת כללית" reason is always included server-side.

### Unified Reports System
Reports are the generalized tracking system (replacing legacy malfunctions). Three report types with distinct workflows:

**Report Types:**
- `malfunction` - Equipment issues; status flow: `open` → `known` → `solved` (state machine enforced by trigger)
- `general` - Observations/notes; status flow: `new` → `approved`
- `scrap` - Scrap reporting; status flow: `new` → `approved`

**Key relationships:**
- Reports link to `status_events` via `status_event_id` (tracks which status triggered the report)
- `lib/data/reports.ts` - All report CRUD, grouping functions, and view transformations
- Status definitions have `report_type` field (`none` | `malfunction` | `general`) to trigger automatic report creation

### Real-Time System

The system uses multiple real-time mechanisms for live updates:

| Mechanism | Use Case | Direction |
|-----------|----------|-----------|
| SSE Streams | Admin dashboard updates | Server → Client |
| Heartbeat | Session keep-alive | Client → Server |
| Supabase Realtime | Database subscriptions | Server → Client |
| BroadcastChannel | Multi-tab coordination | Client ↔ Client |

**SSE Stream Endpoints:**
- `/api/admin/dashboard/active-sessions/stream` - Live session updates for admin dashboard
- `/api/admin/dashboard/job-progress/stream` - Job progress changes
- `/api/admin/dashboard/session/[id]/stream` - Single session detail updates
- `/api/admin/reports/stream` - Report changes (malfunction/general/scrap)
- `/api/admin/notifications/stream` - Admin notification feed
- `/api/sessions/pipeline/stream` - Pipeline WIP balance updates for workers

SSE streams use Supabase Realtime subscriptions server-side and emit typed events (`initial`, `update`, `insert`, `delete`) to the client via `EventSource`.

### Admin Notification System

Admin notifications alert when specific conditions are met (e.g., jobs nearing due date, long idle sessions):
- `/api/admin/notifications/check-due-jobs` - Scans for approaching deadlines
- `/api/admin/notifications/cleanup` - Removes expired notifications
- `NotificationContext` provides real-time notification state to admin UI

### Storage
Image uploads use service role client via `lib/utils/storage.ts`. Max 5MB, type-validated.

## Domain Types (lib/types.ts)

Key types to understand:
- `SessionStatus`: `"active" | "completed" | "aborted"`
- `MachineState`: `"production" | "setup" | "stoppage"`
- `StatusScope`: `"global" | "station"`
- `ChecklistKind`: `"start" | "end"`
- `ReportType`: `"malfunction" | "general" | "scrap"`
- `ReportStatus`: `"open" | "known" | "solved"` (malfunction) or `"new" | "approved"` (general/scrap)

**Pipeline Types:**
- `PipelinePreset` - Reusable pipeline template
- `PipelinePresetStep` - Step in a preset (station + position)
- `PipelinePresetWithSteps` - Preset with embedded steps
- `JobItem` - Production unit with `name`, `planned_quantity`, optional `pipeline_preset_id`
- `JobItemStep` - Station in a job item's pipeline (renamed from JobItemStation)
- `JobItemWithSteps` - Job item with embedded steps
- `WipBalance` - Reported totals at a job_item_step (`good_reported`, `scrap_reported`)
- `ActiveJobItemContext` - Worker context for bound job item (includes `jobItemStepId`)

## Environment Variables

Required:
- `NEXT_PUBLIC_SUPABASE_URL` - Supabase project URL
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` - Supabase anonymous key
- `SUPABASE_SERVICE_ROLE_KEY` - Service role key (server-side only)
- `ADMIN_PASSWORD` - Admin authentication password

## RLS Migration

Migration `20251215112227_enable_rls_policies.sql` enables Row Level Security on all tables. Must run in all environments. API routes use service role to bypass RLS.

## Contexts

**WorkerSessionContext (`contexts/WorkerSessionContext.tsx`):**
- Manages active session state (worker, station, job item, status)
- Provides `activeJobItem` with `jobItemStepId` for pipeline position
- Tracks `sessionTotals` (good/scrap) for current job item
- Exposes `updateTotals()` for quantity reporting
- Session totals reset when binding new job item

**PipelineContext (`contexts/PipelineContext.tsx`):**
- Provides pipeline data for current job item
- Includes steps, current position, upstream/downstream WIP balances
- Used by pipeline display components

**JobProgressContext (`contexts/JobProgressContext.tsx`):**
- Tracks job-level progress (reported vs remaining)
- Aggregates across all job items
- Used by progress panel components

**AdminSessionsContext (`contexts/AdminSessionsContext.tsx`):**
- Manages real-time session data for admin dashboard
- Connects to SSE stream for live session updates

**NotificationContext (`contexts/NotificationContext.tsx`):**
- Provides admin notification state and actions (mark read, dismiss, clear all)
- Connects to notification SSE stream

**ToastContext (`contexts/ToastContext.tsx`):**
- Provides toast notification feedback (success/error/warning/info)
- Auto-dismiss after 3.5 seconds
- Portal rendering for consistent overlay positioning

**LanguageContext (`contexts/LanguageContext.tsx`):**
- Manages UI language selection (Hebrew primary, Russian secondary)
- Persists language preference
- Used by useTranslation hook

## Key Worker Components

**Job Progress Panel (`components/work/job-progress-panel.tsx`):**
- Displays reported/remaining quantities
- Shows dual progress bar (completed vs target)
- Integrates pipeline position indicator for multi-station jobs

**Quantity Report Dialog (`components/work/quantity-report-dialog.tsx`):**
- Modal for reporting good/scrap quantities
- Supports total and additive modes
- Triggers WIP updates via API

**Job Selection Sheet (`components/work/job-selection-sheet.tsx`):**
- Lists available job items for current station
- Filters out current job item when switching
- Shows WIP status per item

**Pipeline Position Indicator (`components/work/pipeline-position-indicator.tsx`):**
- Visual display of pipeline flow with RTL direction
- Shows upstream WIP (products waiting to consume)
- Shows downstream WIP (products at next station)
- Highlights current station position

## File Naming Conventions

| Type | Pattern | Example |
|------|---------|---------|
| Components | kebab-case `.tsx` | `job-progress-panel.tsx` |
| Utilities | camelCase `.ts` | `formatTime.ts` |
| API routes | `route.ts` in directory | `app/api/sessions/route.ts` |
| Data layer | kebab-case `.ts` | `lib/data/job-items.ts` |
| Hooks | camelCase `.ts` | `useRealtimeSession.ts` |
| Migrations | `YYYYMMDDHHMMSS_name.sql` | `20260110123456_add_wip.sql` |

## Security Notes

- **HTTPS Required**: Authentication headers (`X-Worker-Code`, `X-Admin-Password`) transmitted in plaintext
- **Workers**: Identified by worker code (not secret), assumes trusted internal network
- **Admin**: Password-based with session cookies (60-min TTL, refreshed on activity)
- **Service Role**: API routes use service role key to bypass RLS - never expose to clients
- **Session heartbeat**: 15s intervals, 5-minute grace period for recovery

## Visual Development & Testing

### Playwright MCP Integration (Optional)

When Playwright MCP is available, use for visual testing:

```javascript
mcp__playwright__browser_navigate(url);      // Navigate to page
mcp__playwright__browser_take_screenshot();  // Capture visual evidence
mcp__playwright__browser_resize(w, h);       // Test responsiveness
mcp__playwright__browser_console_messages(); // Check for errors
```

For significant UI changes, the `/design-review` agent can test:
- Responsiveness (mobile 375px, tablet 768px, desktop 1440px)
- Accessibility (WCAG 2.1 AA compliance)
- Interactive states and user flows
