import { salesFetch, SalesApiError, withQuery, invalidateSales } from "@/lib/sales/fetcher";
import { israelDate, addDays } from "@/lib/sales/dates";
import {
  isOutcomeKey,
  type ActivityScope,
  type OutcomeKey,
  type Period,
  type StatusKey,
} from "@/lib/sales/labels";

/**
 * Activity adapter (spec §3.2, contract §4). Lists through GET /api/sales/activities, creates through
 * POST /api/sales/activity (multipart), edits through PATCH /api/sales/activity/{id}.
 * Fields the parallel backend work adds (summary, outcome filter, resolves_activity_id) are used when the
 * response carries them and fall back otherwise (feature detection on the response, no flags).
 */

/* ---------- View model ---------- */

export type ActivityAttachment = { id: string; file_name: string; file_type: string; file_size: number; public_url: string };

export type ActivityView = {
  id: string;
  /** ISO instant of the activity. */
  at: string;
  type: string;
  status: StatusKey | string;
  outcome: OutcomeKey | null;
  clientRef: string | null;
  customerName: string;
  customerCode: number | null;
  localClientId: string | null;
  customerGroup: string | null;
  note: string;
  aiSummary: string | null;
  /** הצעד הבא */
  nextStep: string | null;
  /** מועד חזרה (YYYY-MM-DD) */
  callbackDate: string | null;
  contactPerson: string | null;
  contactReason: string | null;
  contactOccurred: boolean | null;
  loggerId: string | null;
  loggerName: string;
  ownerId: string | null;
  ownerName: string | null;
  touchNo: number | null;
  touchLabel: string | null;
  loggedByViewer: boolean;
  isOwnCustomer: boolean | null;
  canEdit: boolean;
  estimatedRevenue: number | null;
  actualRevenue: number | null;
  currency: string;
  attachments: ActivityAttachment[];
};

type RawRow = Record<string, unknown>;

const str = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);
const num = (value: unknown) => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
const bool = (value: unknown) => (typeof value === "boolean" ? value : null);

/** client_ref from a row that may only have code/local id. */
export function clientRefOf(row: { client_ref?: unknown; customer_code?: unknown; local_client_id?: unknown }): string | null {
  const ref = str(row.client_ref);
  if (ref) return ref;
  const code = num(row.customer_code);
  if (code !== null) return `bina:${code}`;
  const local = str(row.local_client_id);
  return local ? `local:${local}` : null;
}

function outcomeOf(row: RawRow): OutcomeKey | null {
  const metadata = (row.metadata && typeof row.metadata === "object" ? row.metadata : {}) as Record<string, unknown>;
  const candidate = row.outcome ?? row.quick_outcome ?? metadata.quickOutcome ?? metadata.outcome;
  return isOutcomeKey(candidate) ? candidate : null;
}

/**
 * Normalises any activity row the API returns: activity feed rows (§4.4), customer profile rows (§3.3)
 * and raw SalesActivityLog rows (dashboard `recent`, legacy list).
 */
export function toActivityView(row: RawRow): ActivityView {
  const loggedByViewer = bool(row.logged_by_viewer) ?? false;
  return {
    id: String(row.id ?? ""),
    at: str(row.event_at) ?? str(row.created_at) ?? "",
    type: str(row.event_type) ?? "call",
    status: str(row.status) ?? "open",
    outcome: outcomeOf(row),
    clientRef: clientRefOf(row),
    customerName: str(row.customer_name) ?? "—",
    customerCode: num(row.customer_code),
    localClientId: str(row.local_client_id),
    customerGroup: str(row.customer_group),
    note: str(row.raw_note) ?? "",
    aiSummary: str(row.ai_summary),
    nextStep: str(row.ai_next_action),
    callbackDate: str(row.next_action_date),
    contactPerson: str(row.contact_person),
    contactReason: str(row.contact_reason),
    contactOccurred: bool(row.contact_occurred),
    loggerId: str(row.logger_sales_user_id) ?? str(row.sales_user_id),
    loggerName: str(row.logger_name) ?? str(row.salesperson) ?? "—",
    ownerId: str(row.owner_sales_user_id),
    ownerName: str(row.owner_name),
    touchNo: num(row.touch_no),
    touchLabel: str(row.touch_label),
    loggedByViewer,
    isOwnCustomer: bool(row.is_own_customer),
    canEdit: bool(row.can_edit) ?? loggedByViewer,
    estimatedRevenue: num(row.estimated_revenue),
    actualRevenue: num(row.actual_revenue),
    currency: str(row.currency) ?? "ILS",
    attachments: Array.isArray(row.attachments)
      ? (row.attachments as RawRow[]).map((file) => ({
        id: String(file.id ?? ""), file_name: String(file.file_name ?? ""), file_type: String(file.file_type ?? ""),
        file_size: Number(file.file_size ?? 0), public_url: String(file.public_url ?? ""),
      }))
      : [],
  };
}

/* ---------- Filters → API ---------- */

export type ActivityFilters = {
  period?: Period | null;
  /** YYYY-MM-DD, with period=custom. */
  from?: string | null;
  to?: string | null;
  scope?: ActivityScope | null;
  /** client_ref */
  client?: string | null;
  type?: string | null;
  status?: string | null;
  outcome?: OutcomeKey | null;
  /** Logger sales user id(s). The API takes one; with several the first is sent and the rest are filtered on the page. */
  logger?: string | string[] | null;
  /** Owner sales user id (team scope only). */
  owner?: string | null;
  /** Free text. */
  q?: string | null;
  sort?: "newest" | "oldest" | "callback" | null;
  /** 1-based page with pageSize, or raw limit/offset. */
  page?: number | null;
  pageSize?: number | null;
  limit?: number | null;
  offset?: number | null;
};

const API_SCOPE: Record<ActivityScope, string> = { team: "team", "my-customers": "my_customers", mine: "mine" };

/** First day of the current Israel calendar quarter. */
function quarterStart(today: string) {
  const [y, m] = today.split("-").map(Number);
  const first = Math.floor((m - 1) / 3) * 3 + 1;
  return `${y}-${String(first).padStart(2, "0")}-01`;
}

/** Period chip → API period params (contract §4.4). */
export function periodParams(period: Period | null | undefined, from?: string | null, to?: string | null) {
  if (!period) return {};
  if (period === "90d") return { period: "90" };
  if (period === "quarter") return { period: "custom", dateFrom: quarterStart(israelDate()), dateTo: israelDate() };
  if (period === "custom") {
    if (!from) return {};
    return { period: "custom", dateFrom: from, dateTo: to || undefined };
  }
  return { period };
}

/** Inclusive Israel-day bounds of a period (for client-side counting and labels). */
export function periodBounds(period: Period | null | undefined, from?: string | null, to?: string | null) {
  const today = israelDate();
  switch (period) {
    case "today": return { from: today, to: today };
    case "yesterday": { const y = addDays(today, -1); return { from: y, to: y }; }
    case "week": return { from: addDays(today, -6), to: today };
    case "month": return { from: addDays(today, -29), to: today };
    case "90d": return { from: addDays(today, -89), to: today };
    case "quarter": return { from: quarterStart(today), to: today };
    case "year": return { from: addDays(today, -364), to: today };
    case "custom": return from ? { from, to: to || today } : null;
    default: return null;
  }
}

/** What the server proved it supports, learned from responses (per tab). */
const learned = { outcomeFilter: null as boolean | null, summary: null as boolean | null };

function apiParams(filters: ActivityFilters) {
  const pageSize = filters.pageSize ?? filters.limit ?? 50;
  const offset = filters.offset ?? (filters.page && filters.page > 1 ? (filters.page - 1) * pageSize : 0);
  const loggers = Array.isArray(filters.logger) ? filters.logger : filters.logger ? [filters.logger] : [];
  let status = filters.status ?? null;
  // Until the server proves it filters by outcome, won/lost fall back to the matching status.
  if (filters.outcome && learned.outcomeFilter !== true && !status && (filters.outcome === "won" || filters.outcome === "lost"))
    status = filters.outcome;
  return {
    scope: filters.scope ? API_SCOPE[filters.scope] : undefined,
    ...periodParams(filters.period, filters.from, filters.to),
    clientRef: filters.client || undefined,
    eventType: filters.type || undefined,
    status: status || undefined,
    outcome: filters.outcome || undefined,
    loggerId: loggers[0],
    ownerId: filters.scope === "team" ? filters.owner || undefined : undefined,
    search: filters.q || undefined,
    sort: filters.sort || undefined,
    limit: Math.min(200, Math.max(1, pageSize)),
    offset: offset || undefined,
  };
}

/* ---------- Summary ---------- */

export type ActivitySummary = {
  total: number;
  byType: Record<string, number>;
  byStatus: Record<string, number>;
  byOutcome: Record<string, number>;
  /** Keyed by logger sales user id. */
  byLogger: Record<string, { name: string; count: number }>;
  /** "server" = the API's summary for all matching rows; "rows" = counted from this page. */
  source: "server" | "rows";
  /** True when the numbers cover every matching row (server summary, or the page held them all). */
  exact: boolean;
};

const countBy = (rows: ActivityView[], pick: (row: ActivityView) => string | null) => {
  const out: Record<string, number> = {};
  for (const row of rows) {
    const key = pick(row);
    if (key) out[key] = (out[key] ?? 0) + 1;
  }
  return out;
};

export function summarizeRows(rows: ActivityView[], total: number): ActivitySummary {
  const byLogger: ActivitySummary["byLogger"] = {};
  for (const row of rows) {
    const key = row.loggerId ?? row.loggerName;
    byLogger[key] = { name: row.loggerName, count: (byLogger[key]?.count ?? 0) + 1 };
  }
  return {
    total,
    byType: countBy(rows, (row) => row.type),
    byStatus: countBy(rows, (row) => String(row.status)),
    byOutcome: countBy(rows, (row) => row.outcome),
    byLogger,
    source: "rows",
    exact: rows.length >= total,
  };
}

function readSummary(raw: unknown, total: number): ActivitySummary | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (!("byType" in value) && !("byStatus" in value) && !("total" in value)) return null;
  const record = (input: unknown) => (input && typeof input === "object" ? (input as Record<string, number>) : {});
  const byLoggerRaw = value.byLogger;
  const byLogger: ActivitySummary["byLogger"] = {};
  if (Array.isArray(byLoggerRaw)) {
    for (const item of byLoggerRaw as RawRow[]) {
      const id = str(item.logger_sales_user_id) ?? str(item.loggerId) ?? str(item.id) ?? str(item.name);
      if (id) byLogger[id] = { name: str(item.logger_name) ?? str(item.name) ?? "—", count: num(item.count) ?? num(item.total) ?? 0 };
    }
  } else if (byLoggerRaw && typeof byLoggerRaw === "object") {
    for (const [id, item] of Object.entries(byLoggerRaw as Record<string, unknown>)) {
      if (typeof item === "number") byLogger[id] = { name: id, count: item };
      else if (item && typeof item === "object") {
        const entry = item as RawRow;
        byLogger[id] = { name: str(entry.name) ?? str(entry.logger_name) ?? id, count: num(entry.count) ?? num(entry.total) ?? 0 };
      }
    }
  }
  return {
    total: num(value.total) ?? total,
    byType: record(value.byType),
    byStatus: record(value.byStatus),
    byOutcome: record(value.byOutcome),
    byLogger,
    source: "server",
    exact: true,
  };
}

/* ---------- List ---------- */

export type ActivityList = {
  rows: ActivityView[];
  total: number;
  summary: ActivitySummary;
  /** What the server could do for this request; views degrade when false. */
  capabilities: {
    /** Server filtered by `outcome` (else outcome tiles are non-interactive; won/lost used the status). */
    outcomeFilter: boolean;
    /** Summary came from the server for all matching rows. */
    serverSummary: boolean;
    /** Per-logger counts available (server or counted from a complete page). */
    byLogger: boolean;
  };
  period: { fromDate: string; toDate: string } | null;
};

type ActivitiesResponse = {
  rows?: RawRow[];
  count?: number;
  total?: number;
  summary?: unknown;
  outcome?: unknown;
  filters?: Record<string, unknown>;
  period?: { fromDate?: string; toDate?: string } | null;
};

export async function listActivities(filters: ActivityFilters = {}, signal?: AbortSignal): Promise<ActivityList> {
  const params = apiParams(filters);
  const json = await salesFetch<ActivitiesResponse>(withQuery("/api/sales/activities", params), { signal });
  let rows = (json.rows ?? []).map(toActivityView);
  const total = num(json.count) ?? num(json.total) ?? rows.length;
  const serverSummary = readSummary(json.summary, total);
  learned.summary = serverSummary !== null;

  const echoedOutcome = json.outcome !== undefined || (json.filters && "outcome" in json.filters);
  // The backend ships the outcome filter together with summary.byOutcome; either signal counts as support.
  const summaryHasOutcome = Boolean(json.summary && typeof json.summary === "object" && "byOutcome" in (json.summary as object));
  const outcomeSupported = summaryHasOutcome || Boolean(echoedOutcome);
  learned.outcomeFilter = outcomeSupported;

  // Without server support, narrow the page to the asked outcome when rows carry one (won/lost already used status).
  if (filters.outcome && !outcomeSupported && filters.outcome !== "won" && filters.outcome !== "lost")
    rows = rows.filter((row) => row.outcome === null || row.outcome === filters.outcome);
  // Several loggers: the API takes one; narrow the rest on the page.
  if (Array.isArray(filters.logger) && filters.logger.length > 1) {
    const wanted = new Set(filters.logger);
    rows = rows.filter((row) => row.loggerId !== null && wanted.has(row.loggerId));
  }

  const summary = serverSummary ?? summarizeRows(rows, total);
  return {
    rows,
    total,
    summary,
    capabilities: {
      outcomeFilter: outcomeSupported,
      serverSummary: serverSummary !== null,
      byLogger: Object.keys(summary.byLogger).length > 0 && summary.exact,
    },
    period: json.period?.fromDate && json.period.toDate ? { fromDate: json.period.fromDate, toDate: json.period.toDate } : null,
  };
}

/** A stable key for useSalesResource. */
export const activityKey = (filters: ActivityFilters) => `activities:${JSON.stringify(apiParams(filters))}`;

/** Excel export URL with the same filters (contract §4.6; search/logger/owner/sort/paging are not supported there). */
export function activityExportUrl(filters: ActivityFilters) {
  const params = apiParams(filters);
  return withQuery("/api/sales/export", {
    scope: params.scope,
    period: (params as { period?: string }).period,
    dateFrom: (params as { dateFrom?: string }).dateFrom,
    dateTo: (params as { dateTo?: string }).dateTo,
    clientRef: params.clientRef,
    status: params.status,
    eventType: params.eventType,
  });
}

/* ---------- Create / update ---------- */

export type CreateActivityInput = {
  /** client_ref of a picked customer ("bina:…" or "local:…"). Free text is never accepted. */
  clientRef: string;
  customerName?: string | null;
  type: string;
  outcome?: OutcomeKey | null;
  status?: string | null;
  contactOccurred?: boolean | null;
  note?: string | null;
  /** YYYY-MM-DD */
  followUpDate?: string | null;
  contactReason?: string | null;
  nextAction?: string | null;
  closedValue?: number | null;
  estimatedValue?: number | null;
  currency?: string | null;
  /** ISO instant; default now (server). */
  occurredAt?: string | null;
  contactPerson?: string | null;
  aiSummary?: string | null;
  source?: "manual" | "voice" | "ai_assisted" | null;
  metadata?: Record<string, unknown> | null;
  /** Follow-up this report resolves (closed after a successful POST). */
  resolvesActivityId?: string | null;
  attachments?: File[];
};

export type CreateActivityResult = {
  activity: ActivityView;
  /** How the resolved follow-up was closed: by the server, by the PATCH fallback, or not (failed / none asked). */
  resolved: "server" | "patched" | "failed" | null;
};

/** "bina:123" → { customer_code: 123 }, "local:<id>" → { local_client_id }. Throws for anything else. */
export function customerIdentity(clientRef: string): { customer_code?: string; local_client_id?: string } {
  if (clientRef.startsWith("bina:")) {
    const code = clientRef.slice(5);
    if (/^\d+$/.test(code)) return { customer_code: code };
  }
  if (clientRef.startsWith("local:") && clientRef.length > 6) return { local_client_id: clientRef.slice(6) };
  throw new SalesApiError(400, "SALES_CLIENT_SELECTION_REQUIRED", {}, "בחרו לקוח מהרשימה.");
}

const setIf = (form: FormData, key: string, value: unknown) => {
  if (value === null || value === undefined || value === "") return;
  form.set(key, typeof value === "boolean" ? String(value) : String(value));
};

export async function createActivity(input: CreateActivityInput): Promise<CreateActivityResult> {
  const form = new FormData();
  const identity = customerIdentity(input.clientRef);
  setIf(form, "customer_code", identity.customer_code);
  setIf(form, "local_client_id", identity.local_client_id);
  setIf(form, "customer_name", input.customerName);
  setIf(form, "event_type", input.type);
  // The contract names the preset "quick_outcome"; derived fields are sent too so either server behaviour works.
  setIf(form, "quick_outcome", input.outcome);
  setIf(form, "status", input.status);
  if (typeof input.contactOccurred === "boolean") form.set("contact_occurred", String(input.contactOccurred));
  setIf(form, "raw_note", input.note?.trim());
  setIf(form, "next_action_date", input.followUpDate);
  setIf(form, "contact_reason", input.contactReason?.trim());
  setIf(form, "ai_next_action", input.nextAction?.trim());
  setIf(form, "actual_revenue", input.closedValue);
  setIf(form, "estimated_revenue", input.estimatedValue);
  setIf(form, "currency", input.currency);
  setIf(form, "event_at", input.occurredAt);
  setIf(form, "contact_person", input.contactPerson?.trim());
  setIf(form, "ai_summary", input.aiSummary?.trim());
  setIf(form, "source", input.source);
  setIf(form, "resolves_activity_id", input.resolvesActivityId);
  const metadata = { ...(input.metadata ?? {}), ...(input.outcome ? { quickOutcome: input.outcome } : {}) };
  if (Object.keys(metadata).length) form.set("metadata", JSON.stringify(metadata));
  for (const file of input.attachments ?? []) form.append("attachments", file);

  const json = await salesFetch<{ activity: RawRow; resolved?: unknown; resolvedActivityId?: unknown; resolved_activity_id?: unknown }>(
    "/api/sales/activity", { method: "POST", body: form },
  );

  let resolved: CreateActivityResult["resolved"] = null;
  if (input.resolvesActivityId) {
    const serverResolved = json.resolved === true
      || json.resolvedActivityId === input.resolvesActivityId
      || json.resolved_activity_id === input.resolvesActivityId
      || json.activity?.resolves_activity_id === input.resolvesActivityId;
    if (serverResolved) resolved = "server";
    else {
      // Fallback (spec §5): close the follow-up ourselves. A 404 means it was logged by someone else.
      resolved = await salesFetch(`/api/sales/activity/${encodeURIComponent(input.resolvesActivityId)}`, {
        method: "PATCH", json: { status: "done" },
      }).then(() => "patched" as const, () => "failed" as const);
    }
  }
  invalidateSales();
  return { activity: toActivityView(json.activity ?? {}), resolved };
}

export type ActivityPatch = Partial<Omit<CreateActivityInput, "outcome" | "attachments" | "resolvesActivityId">>;

export async function updateActivity(id: string, patch: ActivityPatch): Promise<ActivityView> {
  const body: Record<string, unknown> = {};
  const map: [keyof ActivityPatch, string][] = [
    ["type", "event_type"], ["status", "status"], ["contactOccurred", "contact_occurred"], ["note", "raw_note"],
    ["followUpDate", "next_action_date"], ["contactReason", "contact_reason"], ["nextAction", "ai_next_action"],
    ["closedValue", "actual_revenue"], ["estimatedValue", "estimated_revenue"], ["currency", "currency"],
    ["occurredAt", "event_at"], ["contactPerson", "contact_person"], ["aiSummary", "ai_summary"], ["source", "source"],
    ["metadata", "metadata"],
  ];
  for (const [from, to] of map) if (from in patch) body[to] = patch[from] ?? null;
  if (patch.clientRef) Object.assign(body, customerIdentity(patch.clientRef));
  const json = await salesFetch<{ activity: RawRow }>(`/api/sales/activity/${encodeURIComponent(id)}`, { method: "PATCH", json: body });
  invalidateSales();
  return toActivityView(json.activity ?? {});
}

/** One activity for the edit sheet: the feed has no single-row endpoint, so read the viewer's recent entries. */
export async function getOwnActivity(id: string, signal?: AbortSignal): Promise<ActivityView | null> {
  const list = await listActivities({ scope: "mine", pageSize: 200 }, signal);
  return list.rows.find((row) => row.id === id) ?? null;
}
