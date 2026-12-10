# Sales API contract (after the 9 Dec 2026 meeting changes)

The new sales UI builds against this document. Branch `m9/sales-visibility`, on top of fb03e65; the spec §9 "extra asks"
(marked **NEW (§9)**) come from branch `m9/sales-api2`.
Every endpoint below lives under `/api/sales/`. Anything not listed here is not part of the contract.
The sales AI chat (`/api/sales/ai/**`) belongs to another workstream and is not covered here.

## 0. Conventions

**Auth.** Every endpoint except `auth/login` and `calendar/feed/{token}` reads the portal session cookie
(`sales_session`, httpOnly, 12 h). Send `credentials: "include"`. There is no bearer token.

**Scopes** (from the user's roles; `GET auth/session` returns them in `user.scopes`):

| Scope | Who has it | What it unlocks here |
|---|---|---|
| `sales_personal_view` | every sales user | all reads |
| `sales_activity_write` | reps, managers | create/edit activities, quotes, transcription |
| `sales_team_view` | managers, admins | team scopes, full profile of any customer, team routes |
| `sales_export` | most users | Excel downloads |
| `sales_ai_query` | most users | `summarize` |
| `sales_client_manage` | most users | create a customer, customer-group list |

`user.is_admin` is `true` exactly when the user has `sales_team_view`. In this document "manager" means a
user with `sales_team_view`, and "rep" means anyone else.

**Errors.** The body is always `{ "error": "<CODE>" }`, sometimes with extra fields as noted. Shared codes:

| HTTP | Code | Meaning |
|---|---|---|
| 401 | `SALES_UNAUTHORIZED` | No session or it expired. Send the user to login. |
| 403 | `SALES_FORBIDDEN` | Signed in, but lacks the scope, or is a purchasing user. |
| 404 | `*_NOT_FOUND` | Unknown id or customer. |
| 400 | `SALES_*_INVALID`, `SALES_*_REQUIRED` | Bad input. |
| 429 | `RATE_LIMITED` | Also returns `resetAt` (ISO). |
| 500/503 | `<ROUTE>_FAILED` | Server or database problem. Show a retry. Never log the user out on these. |

**Dates.** Calendar days are Israel days (`Asia/Jerusalem`), written `YYYY-MM-DD`. Instants are ISO 8601 UTC.

**Customer identity.** `client_ref` is the stable key: `bina:<customer_code>` for BINA customers,
`local:<uuid>` for customers created in the app and not yet in BINA. A few legacy activities use `name:<lowercased name>`.
To log an activity you send `customer_code` **or** `local_client_id`, never both. Free text is never accepted as a customer.

**Owner vs logger.** The owner (מנהל לקוח, `account_manager`) is the customer's BINA account manager. Logging an
activity never changes it. The logger (רושם) is whoever saved the entry (`salesperson` / `sales_user_id` on the
raw row; `logger_name` / `logger_sales_user_id` on decorated rows).

## 1. Visibility rules (A1)

| Data | Rep, own customer | Rep, someone else's customer | Manager |
|---|---|---|---|
| Find the customer in search | yes | yes (slim: name, code, group, owner) | yes |
| Log an activity on it | yes | **yes** (owner unchanged) | yes |
| Profile | full | **limited** (see §3.3) | full |
| Activity history on the customer | every entry, with logger | every entry, with logger, no amounts | every entry |
| Invoices, deliveries, portfolio, business, jobs, KPI | yes | **no** | yes |
| Quotes | own quotes | no (create returns 403) | all quotes on the customer |
| Edit an activity | only entries they logged | only entries they logged | only entries they logged |

## 2. Session

### `POST auth/login`
Body `{ "email": string, "password": string }`. Same-origin only.
- 200 `{ user: PortalUser, redirectTo: string }` and sets the session cookie.
- 400 `EMAIL_PASSWORD_REQUIRED`, 401 `INVALID_EMAIL_OR_PASSWORD`, 403 `FORBIDDEN` (cross-origin),
  429 `SALES_LOGIN_RATE_LIMITED` (header `Retry-After`), 503 `AUTHORIZATION_UNAVAILABLE`.

### `POST auth/logout`
200 `{ ok: true }`. Clears the cookies.

### `GET auth/session`
- 200 `{ user: SalesUser }` where
  `SalesUser = { id, email, full_name, phone: string|null, is_active, is_admin: boolean, roles: ("sales_rep"|"sales_manager"|"sales_admin")[], scopes: SalesScope[], session_version?, portal_role? }`.
- 401 `{ user: null, error: "SALES_UNAUTHORIZED" }`, 403 `SALES_FORBIDDEN`, 503 `SALES_AUTHORIZATION_UNAVAILABLE`.

## 3. Customers

### 3.1 `GET clients` — find any customer (A1, A2)
Scope `sales_personal_view`. Query: `search` (name, group, owner name or code; Hebrew-tolerant: apostrophes,
geresh, missing yod/vav and the wrong keyboard layout all match), `limit` (default 12, max 200).

The result holds every customer: the viewer's own first (alphabetical), then everyone else's (alphabetical).
An empty `search` lists customers in the same order.

```ts
200 {
  clients: SalesCustomerSearchRow[];
  ownCount: number;    // matches among the viewer's customers (total, not just this page)
  otherCount: number;  // matches among all other customers
  ownClients: SalesCustomerSearchRow[]; // DEPRECATED alias of clients (old portal); do not use
  suggestedClients: [];                 // DEPRECATED, always empty
}
type SalesCustomerSearchRow = {
  client_ref: string;
  customer_code: number | null;
  local_client_id: string | null;
  customer_name: string;
  customer_group: string | null;
  account_manager: string | null;               // owner name, show as "מנהל לקוח"
  account_manager_sales_user_id: string | null;
  is_own: boolean;                              // viewer is the owner
  contact_person: string | null;                // only for is_own rows; null otherwise
  owner_name: string | null;                    // DEPRECATED alias of account_manager
}
```
Never returned: phone, mobile, email, tax id, bookkeeping number.
UI note: when `is_own` is false, show the existing notice "מנהל/ת הלקוח הקבוע/ה הוא {account_manager}. הדיווח יישמר על שמך".
Errors: 401, 403, 500 `SALES_CLIENTS_FAILED`.

### 3.2 `GET client-index` — the customer list (spec §4.6) — **NEW (§9)**
Scope `sales_personal_view`. One endpoint for "הלקוחות שלי", "לחידוש קשר" and "כל הלקוחות".

| Param | Values | Default |
|---|---|---|
| `view` | `mine` (customers I own) · `dormant` (needs contact) · `all` (every customer) | see below |
| `bucket` | `attention` (90–180 days) · `dormant` (180+) · `unknown` (never contacted in the app) · `month` (no contact this Israel calendar month). Works with any view. With `view=dormant` and no bucket: attention + dormant + unknown. | – |
| `owner` (alias `ownerId`) | sales user uuid. **Managers only**; ignored for reps. With `view=all` or `view=dormant`. | – |
| `search` | name, group, owner name or code (Hebrew-tolerant) | – |
| `sort` | `name` · `last_contact` (oldest contact first, never-contacted last) · `invoiced` (12-month invoices, highest first) | `mine`/`dormant` → `last_contact`, `all` → `name` |
| `limit`, `offset` | page size 1–200 | 30, 0 |
| `counts` | `0` skips the chip counts | counts on |

Without `view`, the legacy `mine` flag decides: reps always get `mine`; `mine=false` gives a manager `all`.
`view=dormant`: a rep gets own customers; a manager gets `owner`'s customers, or every customer **that has an owner** in the app.
`sort=invoiced` with `view=all` is **403 `SALES_FORBIDDEN` for reps** (the order alone would reveal other reps' money).

```ts
200 {
  rows: SalesClientIndexListRow[];
  count: number;                       // rows matching the filters (all pages)
  view: "mine" | "dormant" | "all";
  bucket: "attention" | "dormant" | "unknown" | "month" | null;
  owner: string | null;                // the owner filter actually applied (always null for reps)
  sort: "name" | "last_contact" | "invoiced";
  counts: null | {                     // chip counts; they ignore `search`. null = unavailable (hide the numbers)
    mine: number;                      // customers the viewer owns
    all: number | null;                // every customer (managers with owner=: that owner's customers)
    needs_contact: number;             // attention + dormant + unknown in the dormant scope (rep: own; manager: owner or all owners)
    buckets: { attention: number; dormant: number; unknown: number; month: number };
  };
}
type SalesClientIndexListRow = BinaClientIndexRow & {   // §3.3 client fields, salesperson = owner name
  account_manager: string | null;            // מנהל לקוח
  account_manager_sales_user_id: string | null;
  is_own: boolean;                           // the viewer owns it ("שלי")
  access: "full" | "limited";                // limited = a rep on someone else's customer
  last_contact_at: string | null;            // last human contact logged in the app (קשר אחרון)
  days_since_contact: number | null;
  dormancy_bucket: "active" | "attention" | "dormant" | "unknown";
  contacted_this_month: boolean;
  last_contact_type: "call" | "meeting" | "email" | "sale" | "lead" | "follow_up" | null;
  last_contact_touch_label: string | null;   // "שיחה 3"
  last_activity_at: string | null;
  activity_count: number;
  next_action_date: string | null;           // earliest open callback (הבא)
  next_action: string | null;                // its next step text
  open_jobs: number | null;                  // open BINA production orders (עבודות פתוחות)
  late_jobs: number | null;                  // of which late (red dot)
  invoiced_12m: Array<{ currency: string; total_amount: number | null; invoice_count: number }> | null; // ILS first; [] = none
}
```
**Money gate:** on `access: "limited"` rows, `phone`, `mobile`, `email`, `tax_id`, `bookkeeping_no`, `contact_person`,
`open_jobs`, `late_jobs` and `invoiced_12m` are `null` (render "— 🔒"). Managers always get `full`. `null` on a full row
means "not available" (e.g. the jobs lookup failed), render "—". Last contact, next callback and owner show on every row.
Errors: 400 `SALES_CLIENT_INDEX_FILTER_INVALID` (unknown view/bucket/sort, malformed owner), 401, 403, 500 `CLIENT_INDEX_FAILED`.
Before migration `20261211140000` is applied, `mine`/`all` still work (without the new columns: `invoiced_12m`, last
contact and buckets are empty, `counts` is `null`); `dormant` and `bucket` fail.

### 3.3 `GET clients/{clientRef}` — customer profile
Scope `sales_personal_view`. Query `limit` (activities, default 30, max 200), `offset`.

```ts
200 {
  access: "full" | "limited";
  client: BinaClientIndexRow;      // limited: bookkeeping_no, tax_id, contact_person, phone, mobile, email are null
  ownership: { accountManager: string | null; source: ClientOwnershipSource; confidence: "exact"|"inferred"|"missing_data" };
  touch: {
    lastHumanContactAt: string | null;
    dormancyBucket: "active" | "attention" | "dormant" | "unknown";
    daysSinceContact: number | null;
    wording: string;                 // ready-made Hebrew sentence
    confidence: "inferred" | "missing_data";
    contactedThisMonth: boolean;     // NEW: human contact this Israel calendar month
  };
  coverage: {
    gestelitActivities: "complete_for_visible_scope";
    binaClientMaster: "indexed" | "local_pending";
    binaCrmHistory: "not_connected";
    binaCommercialHistory: "partial_sync";
    visibleScope: "team" | "customer";  // "customer" = every entry on this customer (owner and limited views)
    invoicesFrom?: string | null;       // null in limited mode
    deliveriesFrom?: string | null;
  };
  activities: { rows: SalesProfileActivity[]; count: number; limit: number; offset: number };
  invoices: Array<{ bina_id; invoice_no; invoice_at; due_at; total_amount; salesperson; synced_at }>;   // [] when limited
  deliveries: Array<{ bina_id; delivery_no; delivery_at; sent_at; delivery_state; tracking_no; total_amount; synced_at }>; // [] when limited
}
type SalesProfileActivity = SalesActivityLog & {
  logger_sales_user_id: string | null;
  logger_name: string;            // "רושם"
  owner_sales_user_id: string | null;
  owner_name: string | null;      // "מנהל לקוח"
  touch_no: number | null;
  touch_label: string | null;     // "שיחה 3"
  logged_by_viewer: boolean;
  outcome: "talked"|"no_answer"|"meeting_set"|"quote_sent"|"won"|"lost" | null; // NEW (9.12): same rule as the §4.4 feed row
}
```
- `access: "full"` goes to the owner and to managers. `"limited"` goes to any other rep: show the name, the owner and
  the history, and hide the invoices, deliveries and money tabs.
- `activities.rows` holds **every** entry on the customer, whoever logged it, newest first. This changed: before,
  a rep saw only their own entries.
- In limited mode, rows the viewer did not log have `estimated_revenue`, `actual_revenue` and `linked_bina_*` set to `null`.
  Notes, next step and callback date stay.
- Errors: 401, 403, 404 `SALES_CLIENT_NOT_FOUND`, 500 `SALES_CLIENT_PROFILE_FAILED`. A rep no longer gets 403 for
  someone else's customer.

### 3.4 `POST client-index` — create a customer (A2)
Scope `sales_client_manage`. JSON body `PendingBinaClientInput`:
`{ customer_name (required, at least 2 characters), customer_group (required), legal_name?, area_code? ("02"|"03"|"04"|"08"), status?, customer_warehouse?, address_line?, neighborhood?, city?, po_box?, postal_code?, bookkeeping_no?, tax_id?, contact_person?, phone?, mobile?, email?, notes?, allow_similar_name?: boolean }`.
The creator becomes the owner.

- 201 `{ client: PendingBinaClient }` (has `id`, so its `client_ref` is `local:<id>`).
- **409** `{ error: "CLIENT_ALREADY_EXISTS", existingClient?: BinaClientMatch }`: the same name (ignoring case) or the
  same Hebrew-tolerant key (ignoring apostrophes and geresh, yod/vav spelling, spaces, punctuation and "בע״מ").
  **`allow_similar_name` does not override this.** UI: "הלקוח קיים, משויך ל-{existingClient.account_manager}" plus
  "בחר אותו", which selects `existingClient` (§3.1 row fields). `existingClient` is missing only in the rare
  race where the database unique index fires.
- **400** `{ error: "CLIENT_SIMILAR_EXISTS", existingClient?: BinaClientMatch, similarClients: BinaClientMatch[] }`: likely
  the same customer (up to 5 matches, each with its owner). Offer "בחר אותו" on each, or "זה לקוח אחר", which resends
  with `allow_similar_name: true`.
- 400 `CLIENT_NAME_REQUIRED` | `CLIENT_GROUP_REQUIRED` | `INVALID_CLIENT_AREA` | `INVALID_CLIENT_EMAIL` | `INVALID_CLIENT_TAX_ID` | `INVALID_PAYLOAD`.
- 401, 403, 500 `CLIENT_CREATE_FAILED`.

```ts
type BinaClientMatch = {
  client_ref: string; customer_code: number | null; local_client_id: string | null; customer_name: string;
  customer_group: string | null; account_manager: string | null; account_manager_sales_user_id: string | null;
  is_own: boolean; source: string | null; sync_status: string | null;
}
```

### 3.5 `GET client-options`
Scope `sales_client_manage`. 200 `{ groups: string[] }` (customer groups for the create form).

## 4. Activities

### 4.1 Types and enums
```ts
event_type: "call" | "meeting" | "email" | "sale" | "lead" | "follow_up"   // "email" is NEW
status:     "new" | "open" | "follow_up" | "won" | "lost" | "done"
source:     "manual" | "voice" | "ai_assisted"
```
Hebrew labels: `SALES_EVENT_TYPE_LABELS` in `lib/data/sales-log-utils.ts`
(call שיחה, meeting פגישה, email מייל, sale מכירה, lead ליד, follow_up פולואפ). The touch labels use the same words.
Status labels (existing UI): new חדש, open פתוח, follow_up צריך לחזור, won נסגר, lost לא נסגר, done בוצע.

`SalesActivityLog` (raw row) = `{ id, sales_user_id, event_type, event_at, salesperson, customer_name, customer_code,
local_client_id, contact_person, contact_occurred, contact_reason, raw_note, ai_summary, ai_next_action, next_action_date,
estimated_revenue, actual_revenue, currency, status, source, portal_submitted_at, linked_bina_invoice_no,
linked_bina_order_no, linked_bina_delivery_no, ai_confidence, metadata, created_at, updated_at, attachments? }`.
`contact_reason` (סיבה) is NEW: free text, at most 200 characters, `null` on older rows.

### 4.2 `POST activity` — log an activity (A1, B1, B2)
Scope `sales_activity_write`. `multipart/form-data`:

| Field | Notes |
|---|---|
| `customer_code` or `local_client_id` | Required, exactly one. **Any existing customer**, owned or not. |
| `customer_name` | Ignored for identity; the server stores the database name. |
| `quick_outcome` (alias `outcome`) | NEW, optional preset id (see below). **NEW (§9):** `outcome` is accepted as the same key. |
| `resolves_activity_id` | **NEW (§9)**, optional uuid: the follow-up this report answers ("דווח" on a follow-up task). See below. |
| `event_type` | Required unless `quick_outcome` is given. |
| `raw_note` | Required unless `quick_outcome` is given (the preset sentence is used when empty). Max 8000. |
| `status` | Default `open`, or the preset's status. |
| `contact_occurred` | `"true"` / `"false"` / empty. Empty on an `email` is stored as `true`. |
| `contact_reason` | NEW, max 200. |
| `event_at` | ISO; default now. |
| `contact_person`, `ai_summary`, `ai_next_action` (צעד הבא), `next_action_date` (`YYYY-MM-DD`, מועד חזרה) | optional |
| `estimated_revenue`, `actual_revenue`, `currency` (default ILS), `source` | optional |
| `metadata` (JSON object string), `portal_comment` | optional |
| `attachments` | up to 5 files, 25 MB in total |

**Quick outcomes** (`lib/sales/quick-outcomes.ts`; the client can import `SALES_QUICK_OUTCOMES` directly because it holds only data):

| id | label | event_type | status | contact_occurred | default note | suggested_callback_days |
|---|---|---|---|---|---|---|
| `talked` | דיברתי | call | open | true | שוחחתי עם הלקוח. | – |
| `no_answer` | לא ענה | call | follow_up | false | התקשרתי ללקוח ולא היה מענה. צריך לחזור אליו. | 1 |
| `meeting_set` | נקבעה פגישה | meeting | follow_up | true | נקבעה פגישה עם הלקוח. | – |
| `quote_sent` | שלחתי הצעה | email | follow_up | true | נשלחה הצעת מחיר ללקוח. צריך לבדוק תגובה. | 3 |
| `won` | סגרתי | sale | won | true | העסקה נסגרה. | – |
| `lost` | לא נסגר | sale | lost | true | העסקה לא נסגרה. | – |

The preset fills only the fields you leave empty, so explicit `event_type`, `status`, `contact_occurred` or `raw_note`
win. `suggested_callback_days` is a hint for a date chip; the server never sets a date by itself. The preset id is
stored in `metadata.quickOutcome`.

**`resolves_activity_id` (NEW, §9).** The report is saved and that follow-up is set to `done` **in one transaction**
(database function `create_sales_activity_resolving`). Same right as editing it: only the user who logged the follow-up
may resolve it. If the id is not theirs or does not exist, nothing is saved: 404 `SALES_RESOLVES_ACTIVITY_NOT_FOUND`
(the UI can resend without the field). A follow-up already `won`/`lost`/`done` keeps its status. Its bell
notification is cleared. The id is also stored in `metadata.resolvesActivityId`. The new report may be on any customer.

Responses:
- 201 `{ activity: SalesActivityLog & { attachments }, resolved?: { id } }` (`resolved` only when `resolves_activity_id` was sent).
- 400 `SALES_QUICK_OUTCOME_INVALID` | `SALES_CLIENT_SELECTION_REQUIRED` | `SALES_CLIENT_IDENTITY_INVALID` | `INVALID_EVENT_TYPE` |
  `NOTE_REQUIRED` | `CUSTOMER_REQUIRED` | `INVALID_EVENT_AT` | `INVALID_STATUS` | `INVALID_SOURCE` | `INVALID_CONTACT_REASON` |
  `CONTACT_REASON_TOO_LONG` | `INVALID_ESTIMATED_REVENUE` | `INVALID_ACTUAL_REVENUE` | `INVALID_FILE_TYPE` | `FILE_TOO_LARGE` |
  `TOO_MANY_ATTACHMENTS` | `ATTACHMENTS_TOTAL_TOO_LARGE` | `INVALID_PAYLOAD`.
- 400 `SALES_RESOLVES_ACTIVITY_INVALID` (not a uuid).
- 401, 403, **404 `SALES_CLIENT_NOT_FOUND`** (no such customer) | **`SALES_RESOLVES_ACTIVITY_NOT_FOUND`**, 500 `SALES_ACTIVITY_CREATE_FAILED` (database errors are no longer echoed).
- `SALES_CLIENT_FORBIDDEN` is no longer returned for activities.

### 4.3 `PATCH activity/{id}`
Scope `sales_activity_write`. JSON body: any subset of the §4.2 fields (`contact_reason` included; not `quick_outcome`).
Only the logger can edit (others get 404). Changing the customer accepts any existing customer.
200 `{ activity }`; 400 validation codes / `EMPTY_PATCH` / `INVALID_PAYLOAD`; 401; 403; 404 `SALES_ACTIVITY_NOT_FOUND` | `SALES_CLIENT_NOT_FOUND`.

### 4.4 `GET activities` — the activity report (A4) — NEW
Scope `sales_personal_view`. Query:

| Param | Values | Default |
|---|---|---|
| `scope` | `mine` (entries I logged, any customer) · `my_customers` (alias `my-customers`) (every entry on customers I own, any logger) · `team` (everything; managers only) | `mine` |
| `period` | `today` · `yesterday` · `week` (last 7 days incl. today) · `month` (last 30) · `90` · `year` (last 365) · `custom` | none (no date filter) |
| `dateFrom`, `dateTo` | with `period=custom`: `YYYY-MM-DD` (`dateTo` defaults to today). Without `period`: raw ISO bounds. | – |
| `clientRef` | exact customer (`bina:…`, `local:…`, `name:…`) | – |
| `client` | legacy free text (name contains, or code equals) | – |
| `status` | §4.1 status | – |
| `eventType` (alias `type`) | §4.1 type | – |
| `loggerId` (alias `logger`) | sales user uuid, or several comma-separated (**NEW (§9)**, max 50). Ignored for `mine`. | – |
| `ownerId` (alias `owner`) | sales user uuid. Only for `team`. | – |
| `outcome` | **NEW (§9)** `talked` · `no_answer` · `meeting_set` · `quote_sent` · `won` · `lost` (see "Outcome" below) | – |
| `due` | **NEW (§9)** `overdue` · `today` · `upcoming`: open follow-ups (`new`/`open`/`follow_up`) whose `next_action_date` is before / on / after today (Israel). Team link "באיחור" = `status=follow_up&due=overdue`. | – |
| `summary` | **NEW (§9)** `0` skips the summary | on |
| `search` | text in customer, logger, note, AI summary, next step | – |
| `sort` | `newest` · `oldest` · `callback` (next_action_date ascending, empty last) | `newest` |
| `limit`, `offset` | page size 1–200 | 50, 0 |

```ts
200 {
  rows: SalesActivityFeedRow[];
  count: number;                 // total matching rows
  limit: number; offset: number;
  scope: "mine" | "my_customers" | "team";
  sort: "newest" | "oldest" | "callback";
  period: null | { preset; fromDate: "YYYY-MM-DD"; toDate: "YYYY-MM-DD"; from: ISO; to: ISO };
  summary: SalesActivitySummary | null;   // NEW (§9); null with summary=0
}
// NEW (§9): KPI numbers for the WHOLE filtered set (every page). Counts only, never money.
type SalesActivitySummary = {
  total: number;
  byType: Record<"sale"|"meeting"|"call"|"lead"|"follow_up"|"email", number>;
  byStatus: Record<"new"|"open"|"follow_up"|"won"|"lost"|"done", number>;
  byOutcome: Record<"talked"|"no_answer"|"meeting_set"|"quote_sent"|"won"|"lost"|"none", number>;
  byLogger: Array<{ id: string | null; name: string; count: number; byType: Record<EventType, number> }>; // most entries first
  complete: boolean;  // false when the set has more than 20,000 rows (the summary then covers the newest 20,000)
};
type SalesActivityFeedRow = {
  id: string; event_at: string; event_type; status; client_ref: string;
  outcome: "talked"|"no_answer"|"meeting_set"|"quote_sent"|"won"|"lost" | null; // NEW (9.12), see "Outcome" below
  customer_code: number | null; local_client_id: string | null; customer_name: string; customer_group: string | null;
  contact_person: string | null; contact_occurred: boolean | null; contact_reason: string | null;
  raw_note: string;                 // full note, never truncated
  ai_summary: string | null;
  ai_next_action: string | null;    // צעד הבא
  next_action_date: string | null;  // מועד חזרה
  estimated_revenue: number | null; actual_revenue: number | null; currency: string; source;
  logger_sales_user_id: string | null; logger_name: string;          // רושם
  owner_sales_user_id: string | null; owner_name: string | null;     // מנהל לקוח
  touch_no: number | null; touch_label: string | null;               // "שיחה 3"
  logged_by_viewer: boolean; is_own_customer: boolean;
  can_edit: boolean;                // = logged_by_viewer; PATCH is allowed only then
  created_at: string; updated_at: string;
  attachments: SalesActivityAttachment[];
}
```
Errors: 400 `SALES_ACTIVITY_FILTER_INVALID` (bad scope, sort, uuid or clientRef) or `SALES_PERIOD_INVALID`;
401; 403 `SALES_FORBIDDEN` (`scope=team` without `sales_team_view`); 500 `SALES_ACTIVITIES_FAILED`.

Recipes: yesterday's entries `?period=yesterday`; last week `?period=week`; one customer over the last year
`?scope=my_customers&clientRef=bina:50200&period=year` (or `scope=team` for managers); the manager's team table with
a rep filter `?scope=team&loggerId=<uuid>`.

**Outcome (NEW, §9).** A row counts as `won` / `lost` when its status is `won` / `lost` (older rows without a preset count
too); otherwise as the preset stored in `metadata.quickOutcome` (`talked`, `no_answer`, `meeting_set`, `quote_sent`);
otherwise `none`. So the `outcome=won` filter is the same as `status=won`, and `outcome=quote_sent` matches rows logged with
that preset whose status is not won/lost. KPI tiles: נסגרו = `outcome=won`, הצעות שנשלחו = `outcome=quote_sent`,
פגישות שנקבעו = `outcome=meeting_set`; each tile's number is `summary.byOutcome[...]` (or `summary.byType` for types).

**`outcome` on each row (NEW, 9.12).** Every feed row, and every §3.3 profile row, carries `outcome` by the same rule
(`salesActivityOutcome` in `lib/sales/quick-outcomes.ts`), `null` for `none`. Only the preset id is read from `metadata`;
the rest of `metadata` is not in the feed. The UI shows the outcome pill (e.g. "לא ענה") when `outcome` is set and the
status pill only when it is `null`, so one entry shows the same pill whatever the filter or screen. The value is not
money or contact data, so limited-mode rows carry it too.

Touch numbers count every Gestelit entry on the customer of that type, oldest first (key: BINA code, else local id).
BINA's own CRM history is not synced yet, so a customer's first Gestelit call is "שיחה 1".

### 4.5 `GET activity` — DEPRECATED (old portal)
The viewer's own entries as raw `SalesActivityLog` rows with legacy filters, plus a week summary:
`{ user, rows, count, summary }`. New screens use §4.4.

### 4.6 `GET export` — Excel of the activity report
Scope `sales_export`. Same `scope`, `period`, `dateFrom`, `dateTo`, `clientRef`, `status`, `eventType`, `client`
as §4.4 (`team` needs `sales_team_view`; `search`, `loggerId`, `ownerId`, `sort` and paging are not supported). With no
period and no dates the export covers the last 90 days. Returns an
`.xlsx` attachment (`gestelit-my-sales|my-customers|team-<date>.xlsx`).
The workbook opens on **"פעילויות"**. Its columns: תאריך ושעה, לקוח, קוד לקוח, מהות (touch label), סיבה, מצב, הערות
(full, wrapped), צעד הבא, מועד חזרה, **רושם**, **מנהל לקוח**, איש קשר, קשר בפועל, סיכום AI, מטבע, פייפליין,
הכנסה בפועל, קבוצה, אזור. Row heights fit the text. The other sheets are סיכום, הביצועים שלי / ביצועי צוות and פרטי הדוח.
Errors: 400 `SALES_ACTIVITY_FILTER_INVALID` | `SALES_PERIOD_INVALID`, 401, 403, 500 `SALES_EXPORT_FAILED`.
(`GET team/export` still exists for managers, with the legacy filters only.)

### 4.7 `POST transcribe` — voice note to text (B1) — NEW
Scope `sales_activity_write`. `multipart/form-data` with one file field **`audio`**: a MediaRecorder blob
(`audio/webm`, `audio/webm;codecs=opus`, `audio/mp4`, `video/mp4`, `audio/x-m4a`, `audio/aac`, `audio/mpeg`, `audio/ogg`, `audio/wav`),
at most **10 MB**. Rate limit: 20 per minute per user.
- 200 `{ text: string }`: Hebrew text, which may be `""` for silence.
- 200 `{ unavailable: true, reason: "not_configured" | "failed" }`: no OpenAI key, or the provider failed. Fall back to browser speech.
- 400 `SALES_AUDIO_REQUIRED`, 413 `SALES_AUDIO_TOO_LARGE`, 415 `SALES_AUDIO_TYPE_INVALID`, 429 `RATE_LIMITED`, 401, 403.
Server config: `OPENAI_API_KEY` (and optionally `OPENAI_BASE_URL`). `OPENAI_TRANSCRIBE_MODEL` defaults to `gpt-4o-mini-transcribe`.
For "AI fills the fields", send the text to `summarize` (§4.8), then let the rep confirm.

### 4.8 `POST summarize` — AI field suggestions
Scope `sales_ai_query`. JSON `{ rawNote: string, eventType?: string, customerName?: string }`. 12 per minute per user.
200 `{ summary, customerIntent, revenueSignal: number|null, nextAction: string|null, nextActionDate: "YYYY-MM-DD"|null, riskOrObjection: string|null, productsDiscussed: string[], suggestedStatus: "new"|"open"|"follow_up"|"won"|"lost", confidence: "low"|"medium"|"high" }`.
400 `NOTE_REQUIRED`, 401, 429 `RATE_LIMITED`, 500 (e.g. `OPENAI_API_KEY_MISSING`).

### 4.9 `GET attachments/{id}`
Redirects (307) to a 60-second signed URL. Only the uploader, managers or an admin session can open it; others get 403
`SALES_ATTACHMENT_FORBIDDEN`. Other errors: 401, 404 `SALES_ATTACHMENT_NOT_FOUND`, 500.
(The activity URL is in `attachments[].public_url`.)

## 5. Dashboards

### 5.1 `GET dashboard` — "הפעילות שלי"
Scope `sales_personal_view`. Query: `scope` (`team` | `personal`), `dateFrom`, `dateTo`, `client`, `eventType`, `status`
(legacy names; `client` also filters the portfolio).
**Fixed:** `scope` now reaches the server. A manager gets `team` by default and `personal` with `scope=personal`. A rep
is always `personal`.
200 `{ user, scope: "team"|"personal", canViewTeam: boolean, summary: SalesSummary, followUps: OpenFollowUp[], followUpCounts: { total, overdue, dueToday, today }, recent: SalesActivityLog[] (20), portfolio: SalesPortfolioClient[] (12, always the viewer's own customers), portfolioCount, portfolioCoverage: "gestelit_only" }`.
For the table of individual entries use §4.4, not `recent`.
Errors: 401, 403, 500 `SALES_DASHBOARD_FAILED`.

### 5.2 `GET portfolio` — my customers
Query `search`, `limit` (50), `offset`. 200 `{ rows: SalesPortfolioClient[], count, coverage: "gestelit_only" }`, where
each row is a §5.3 row plus `last_commercial_activity_at, last_invoice_at, current_invoice_row_count, activity_count, contact_confidence, coverage_note`
and the NEW **`contacted_this_month: boolean`**. Owner only.

### 5.3 `GET dormant`
Query `bucket` (`attention`|`dormant`|`unknown`), `limit` (100), `offset`, **NEW (§9)** `owner` (managers only: a sales
user uuid, or `all` = every customer that has an owner; reps always get their own customers and the param is ignored).
200 `{ rows: Array<{ client_ref, local_client_id, customer_code, customer_name, customer_group, area, account_manager, account_manager_sales_user_id, last_human_contact_at, days_since_last_human_contact, dormancy_bucket, dormancy_label, next_action_date, contact_coverage_scope, data_freshness_at }>, count, coverage, wording,
owner, buckets, owners? }` where (NEW, §9):
- `owner`: the owner scope applied (the viewer's id, another owner's id, or `"all"`).
- `buckets`: `{ attention, dormant, unknown, not_contacted_this_month } | null` for that owner scope (ignores `bucket`); `null` = unavailable.
- `owners` (managers only): `Array<{ sales_user_id, owner_name, customers, active, attention, dormant, unknown, not_contacted_this_month }> | null`,
  one row per owner, sorted by name. The team row "לקוחות בלי קשר החודש: רוני 4 ›" uses `not_contacted_this_month` and
  links to `client-index?view=dormant&bucket=month&owner=<id>` (same count) or `?view=dormant&owner=<id>` (90+ days).
Errors: 400 `SALES_DORMANT_FILTER_INVALID` (manager with a malformed owner), 401, 403, 500 `SALES_DORMANT_FAILED`.

### 5.4 `GET monthly-contact` — NEW (B2)
Query `scope` (`personal` | `team`; same rule as §5.1), `missing=1` (only customers without a contact this month), `limit` (100, max 200), `offset`.
"Contact" means a human touch: `contact_occurred = true`, or, when that is empty, a call, meeting, sale or follow-up
(emails are stored with `contact_occurred = true`). The month is the Israel calendar month.
200 `{ month: "YYYY-MM-01" | null, total, contacted, missing, rows: SalesMonthlyContactRow[], limit, offset, coverage: "gestelit_only", scope }`.
Customers with no contact this month come first, longest silence first.
`SalesMonthlyContactRow = { client_ref, local_client_id, customer_code, customer_name, customer_group, account_manager, account_manager_sales_user_id, last_human_contact_at, days_since_last_human_contact, dormancy_bucket, month_start, contacted_this_month }`.
`team` covers every customer whose owner has an app account. Errors: 401, 403, 500 `SALES_MONTHLY_CONTACT_FAILED`.

### 5.5 `GET kpi` — "חשבוניות החודש"
Query `month=YYYY-MM` (default this month), `scope`. 200 `{ month, basis: "invoice_date", scope, rows: [{ currency, total_amount, invoice_count }], missing_amount_count, coverage_from, latest_sync, profitability: "unavailable" }`. 400 `SALES_KPI_MONTH_INVALID`.

### 5.6 `GET jobs` — "איפה העבודה?"
Query `q` (customer name or פק״ע number), `customerCode`, `open=0` (include closed), `scope`, `limit` (50).
200 `{ rows: SalesJobRow[], limit, truncated, search: "none"|"order"|"name", scope, canViewTeam }`. Reps see only their own customers' jobs.

### 5.7 `GET business`
Query `kind` (`orders`|`invoices`|`ranking`), `from`, `to` (`YYYY-MM-DD`, default the last 90 days), `search`, `area`,
`group`, `open=1`, `scope`, `export=xlsx` (needs `sales_export`).
200 `{ rows, columns: [key, hebrewLabel][], coverage: { from, to, scope, quotesAvailable: false, note }, scope, canViewTeam, sourceTruncated, outputTruncated, ... }`. 400 `INVALID_DATE_RANGE`. Reps see only their own customers.

### 5.8 Team routes (managers only, `sales_team_view`)
- `GET team/dashboard`: legacy list filters (`dateFrom, dateTo, salesperson, client, eventType, status, accountManager, customerGroup, area, dormancyBucket, coverage`) → `{ user, summary, followUps, filterOptions: { salespeople, accountManagers, customerGroups, areas, gestelitCoverageStartAt } }`.
- `GET team/activities`: DEPRECATED. Use `activities?scope=team`.
- `GET team/export`: Excel, legacy filters.

### 5.9 `GET team/summary` — per-rep aggregates for צוות — **NEW (§9)**
Scope `sales_team_view` (reps: 403). Query `period` (§4.4 presets; default `week`), `dateFrom`, `dateTo` (with `custom`).
```ts
200 {
  period: { preset; fromDate; toDate; from; to };
  today: "YYYY-MM-DD";
  reps: SalesTeamRepSummary[];        // most activities first; active reps/managers are listed even with zeros
  totals: SalesTeamRepSummary;        // sales_user_id null, name "סה״כ"; quotes.win_rate recomputed from the sums
  complete: boolean;                  // false if a source had more than 20,000 rows
  quotesWindowDays: number | null;    // 180
  coverage: { activities: "gestelit_only"; invoices: "bina_invoice_date" | "unavailable"; profitability: "unavailable" };
}
type SalesTeamRepSummary = {
  sales_user_id: string | null; name: string; is_active: boolean;
  activities: number;                                    // logged by this rep in the period
  by_type: Record<EventType, number>;                    // in the period
  by_outcome: Record<"talked"|"no_answer"|"meeting_set"|"quote_sent"|"won"|"lost", number>; // §4.4 outcome rule
  overdue_follow_ups: number;                            // now: open follow-ups past their date, logged by the rep
  quotes: { open; stale; won; lost; win_rate: number | null } | null;  // the rep's quotes, last 180 days (not the period)
  contact: { customers; active; attention; dormant; unknown; not_contacted_this_month } | null;  // customers the rep owns, now
  invoiced: Array<{ currency; total_amount: number | null; invoice_count }> | null;  // BINA invoices in the period, by owner
}
```
`null` in `quotes` / `contact` / `invoiced` = that source is unavailable (hide the column). Cell links in spec §4.8 map
to `activities?scope=team&logger=<id>&period=…` plus `type=` / `outcome=` / `status=follow_up&due=overdue`.
Errors: 400 `SALES_PERIOD_INVALID`, 401, 403, 500 `SALES_TEAM_SUMMARY_FAILED`.

## 6. Quotes
- `GET quotes?clientRef=` → `{ today, stale: SalesQuoteView[], waiting, decided }`. A rep gets their own quotes; a manager with `clientRef` gets every rep's quotes on that customer (`is_mine` per row).
- `POST quotes` JSON `{ customer_code | local_client_id, quote_no?, description?, amount?, currency? (ILS), sent_on? (YYYY-MM-DD, within the last 365 days), note? }` → 201 `{ quote }`.
  **The customer must be the rep's own** (403 `SALES_FORBIDDEN` otherwise). 400 `SALES_QUOTE_DATE_INVALID` | `SALES_QUOTE_AMOUNT_INVALID` | `SALES_QUOTE_CURRENCY_INVALID`.
- `PATCH quotes/{id}` JSON `{ action: "won" | "lost" | "snooze" | "reopen", reason? }` → `{ quote }` (`quote.is_mine` NEW). 400 `SALES_QUOTE_ACTION_INVALID`, 404 `SALES_QUOTE_NOT_FOUND`.
  **NEW (§9):** the quote's own rep, **or any manager** (`sales_team_view`, any rep's quote). Other reps get 404.
- `GET quotes/team` (managers) → `{ today, windowDays: 180, stale, reps: [{ sales_user_id, rep_name, open, stale, won, lost, win_rate }] }`; `?export=xlsx` needs `sales_export`.

## 7. Notifications and calendar
- `GET notifications` → `{ rows: [{ id, type, ref_type: "activity"|"quote", ref_id, title, body, link, due_at, read_at, created_at }], unread }`.
- `PATCH notifications` JSON `{ ids?: string[] }` (empty means all) → `{ ok: true }`.
- **NEW (§9)** `GET calendar` → `{ linked: boolean, created_at: string | null }` for the signed-in user. The link itself
  cannot be shown again (only its hash is stored): "העתקת קישור" works only right after `POST`; otherwise offer a new link.
- `POST calendar` → `{ path: "/api/sales/calendar/feed/<token>" }` (a new token each time; the old one stops working). `DELETE calendar` → `{ revoked: true }`.
- `GET calendar/feed/{token}`: iCalendar of the user's follow-ups. No session needed (the token is the secret).

## 8. Deployment order
**NEW (§9):** `20261211140000_sales_api_extras.sql` (function `create_sales_activity_resolving`, view
`mart_sales_client_index`, function `get_sales_owner_contact_counts`) should run before the §9 code. Without it:
`resolves_activity_id` falls back to check → insert → close (not one transaction); client-index `mine`/`all` work without
the new columns and `dormant`/`bucket` fail; chip/owner counts and `team/summary.contact` are `null`.

The migration `20261211100000_sales_touch_sequence_email.sql` must run **before** this code. Without it,
activity inserts fail (unknown column `contact_reason`), and the profile, `activities`, `monthly-contact` and the
Excel export fail (missing views).
