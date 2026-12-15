import type { BinaClientIndexRow, SalesClientProfile } from "@/lib/data/sales-log";
import { salesFetch, withQuery } from "@/lib/sales/fetcher";
import { toActivityView, type ActivityView } from "@/lib/sales/data/activity";
import { touchLabelText, type ClientView, type DormancyBucket } from "@/lib/sales/labels";

/**
 * Customers adapter (contract §3.2, §3.3, §5.3, §5.4). Not in the spec's §3.2 list; added by P0 so P4/P5 read
 * customers through one place. Uses the §9 client-index (`view`/`bucket`/`owner`/`sort`, `counts`, per-row
 * `access`, last contact, open jobs, invoices 12m) and the manager `owner=` on dormant with `buckets`/`owners`.
 * Before migration 20261211140000 the new columns are missing and `counts` is null; `capabilities` says so
 * and the view renders "—" / hides the numbers.
 */

export type ClientBucket = "attention" | "dormant" | "unknown" | "month";
export type ClientSort = "name" | "last_contact" | "invoiced";
/** One currency's 12-month invoice total (ILS first; amounts are never converted). */
export type CurrencyTotal = { currency: string; amount: number | null; count: number };

export type ClientListRow = {
  client_ref: string;
  name: string;
  code: number | null;
  local_client_id: string | null;
  group: string | null;
  area: string | null;
  owner_id: string | null;
  owner_name: string | null;
  /** The viewer owns it ("שלי"). null when the endpoint does not say. */
  is_mine: boolean | null;
  /** "limited" = a rep on someone else's customer: jobs, money and contact details are null (render "— 🔒"). */
  access: "full" | "limited" | null;
  last_contact_at: string | null;
  /** "שיחה 3" of the last contact. */
  last_touch_label: string | null;
  last_contact_type: string | null;
  contacted_this_month: boolean | null;
  next_action_date: string | null;
  next_action: string | null;
  open_jobs: number | null;
  late_jobs: number | null;
  /** null = locked (access limited) or unavailable; [] = no invoices. */
  invoiced_12m: CurrencyTotal[] | null;
  /** The first (ILS-first) currency total, for a single MoneyCell; null when locked/unavailable/none. */
  invoiced_12m_primary: CurrencyTotal | null;
  dormancy_bucket: DormancyBucket | null;
  days_since_contact: number | null;
};

type Raw = Record<string, unknown>;
const str = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);
const num = (value: unknown) => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
const bool = (value: unknown) => (typeof value === "boolean" ? value : null);
const bucket = (value: unknown): DormancyBucket | null =>
  value === "attention" || value === "dormant" || value === "unknown" || value === "active" ? value : null;

function currencies(value: unknown): CurrencyTotal[] | null {
  if (!Array.isArray(value)) return null;
  return (value as Raw[]).map((item) => ({ currency: str(item.currency) ?? "ILS", amount: num(item.total_amount), count: num(item.invoice_count) ?? 0 }));
}

export function toClientRow(row: Raw, mineDefault: boolean | null = null): ClientListRow {
  const code = num(row.customer_code);
  const local = str(row.local_client_id);
  const isOwn = bool(row.is_own) ?? bool(row.is_mine) ?? mineDefault;
  const invoiced = currencies(row.invoiced_12m);
  return {
    client_ref: str(row.client_ref) ?? (code !== null ? `bina:${code}` : local ? `local:${local}` : ""),
    name: str(row.customer_name) ?? "—",
    code,
    local_client_id: local,
    group: str(row.customer_group),
    area: str(row.area),
    owner_id: str(row.account_manager_sales_user_id) ?? str(row.owner_sales_user_id),
    owner_name: str(row.account_manager) ?? str(row.owner_name) ?? str(row.salesperson),
    is_mine: isOwn,
    access: row.access === "full" || row.access === "limited" ? row.access : null,
    last_contact_at: str(row.last_contact_at) ?? str(row.last_human_contact_at),
    last_touch_label: touchLabelText(str(row.last_contact_touch_label)),
    last_contact_type: str(row.last_contact_type),
    contacted_this_month: bool(row.contacted_this_month),
    next_action_date: str(row.next_action_date),
    next_action: str(row.next_action),
    open_jobs: num(row.open_jobs),
    late_jobs: num(row.late_jobs),
    invoiced_12m: invoiced,
    invoiced_12m_primary: invoiced?.[0] ?? null,
    dormancy_bucket: bucket(row.dormancy_bucket),
    days_since_contact: num(row.days_since_contact) ?? num(row.days_since_last_human_contact),
  };
}

export type ClientIndexCounts = {
  mine: number;
  /** null for reps' "all" when unavailable; managers with owner= get that owner's customers. */
  all: number | null;
  needs_contact: number;
  buckets: Record<ClientBucket, number>;
};

export type ClientList = {
  rows: ClientListRow[];
  total: number;
  /** What the server applied (it may differ from the request: reps' owner= is ignored). */
  view: ClientView;
  bucket: ClientBucket | null;
  owner: string | null;
  sort: ClientSort;
  /** Chip counts (ignore `search`); null = unavailable, hide the numbers. */
  counts: ClientIndexCounts | null;
  /** false before the §9 migration: those columns render "—". */
  capabilities: { lastContact: boolean; openJobs: boolean; invoiced12m: boolean; ownerFilter: boolean };
};

export type ClientIndexParams = {
  view?: ClientView | null;
  bucket?: ClientBucket | null;
  /** Managers only (ignored for reps): the owner's sales user id, with view all/dormant. */
  owner?: string | null;
  search?: string | null;
  /** Default: mine/dormant → last_contact, all → name. Reps get 403 for all + invoiced. */
  sort?: ClientSort | null;
  limit?: number;
  offset?: number;
  /** false skips the chip counts (cheaper for "load more"). */
  counts?: boolean;
};

const hasKey = (rows: Raw[], keys: string[]) => rows.some((row) => keys.some((key) => key in row));
const isView = (value: unknown): value is ClientView => value === "mine" || value === "dormant" || value === "all";
const isBucket = (value: unknown): value is ClientBucket => value === "attention" || value === "dormant" || value === "unknown" || value === "month";
const isSort = (value: unknown): value is ClientSort => value === "name" || value === "last_contact" || value === "invoiced";

type ClientIndexCountsData = NonNullable<ClientList["counts"]>;

function toClientIndexCounts(counts?: Raw | null): ClientIndexCountsData | null {
  if (!counts || typeof counts !== "object") return null;
  const buckets = (counts.buckets ?? {}) as Raw;
  return {
    mine: num(counts.mine) ?? 0,
    all: num(counts.all),
    needs_contact: num(counts.needs_contact) ?? 0,
    buckets: { attention: num(buckets.attention) ?? 0, dormant: num(buckets.dormant) ?? 0, unknown: num(buckets.unknown) ?? 0, month: num(buckets.month) ?? 0 },
  };
}

export async function getClientIndexCounts(signal?: AbortSignal) {
  const { counts } = await salesFetch<{ counts?: Raw | null }>("/api/sales/client-index?counts=only", { signal });
  return toClientIndexCounts(counts);
}

/** GET /api/sales/client-index (contract §3.2): הלקוחות שלי · לחידוש קשר · כל הלקוחות. */
export async function listClientIndex(params: ClientIndexParams = {}, signal?: AbortSignal): Promise<ClientList> {
  const json = await salesFetch<{ rows?: Raw[]; count?: number; view?: unknown; bucket?: unknown; owner?: unknown; sort?: unknown; counts?: Raw | null }>(
    withQuery("/api/sales/client-index", {
      view: params.view || undefined,
      bucket: params.bucket || undefined,
      owner: params.owner || undefined,
      search: params.search?.trim() || undefined,
      sort: params.sort || undefined,
      limit: params.limit ?? 30,
      offset: params.offset || undefined,
      counts: params.counts === false ? "0" : undefined,
    }),
    { signal },
  );
  const raw = json.rows ?? [];
  const view = isView(json.view) ? json.view : params.view ?? "mine";
  const counts = toClientIndexCounts(json.counts);
  const owner = str(json.owner);
  return {
    rows: raw.map((row) => toClientRow(row, view === "mine" ? true : null)),
    total: num(json.count) ?? raw.length,
    view,
    bucket: isBucket(json.bucket) ? json.bucket : null,
    owner,
    sort: isSort(json.sort) ? json.sort : view === "all" ? "name" : "last_contact",
    counts,
    capabilities: {
      // An empty page proves nothing; with no rows assume the columns exist when the counts do (same migration).
      lastContact: raw.length ? hasKey(raw, ["last_contact_at"]) : counts !== null,
      openJobs: raw.length ? hasKey(raw, ["open_jobs"]) : counts !== null,
      invoiced12m: raw.length ? raw.some((row) => Array.isArray(row.invoiced_12m) || row.access === "limited") : counts !== null,
      ownerFilter: Boolean(params.owner) && owner === params.owner,
    },
  };
}

export type OwnerContactCounts = {
  sales_user_id: string;
  owner_name: string | null;
  customers: number;
  active: number;
  attention: number;
  dormant: number;
  unknown: number;
  not_contacted_this_month: number;
};

export type DormantList = {
  rows: ClientListRow[];
  total: number;
  /** The owner scope applied: the viewer's id, another owner's id, or "all". */
  owner: string | null;
  /** Bucket counts for that owner scope (ignore `bucket`); null = unavailable (hide the counts). */
  counts: { attention: number; dormant: number; unknown: number; not_contacted_this_month: number } | null;
  /** Managers: one row per owner (sorted by name) for "לקוחות בלי קשר החודש"; null for reps or unavailable. */
  owners: OwnerContactCounts[] | null;
  /** The server applied the requested `owner=` (managers). */
  ownerFilter: boolean;
};

/** GET /api/sales/dormant (contract §5.3). `owner` = a sales user id or "all" (managers only; ignored for reps). */
export async function listDormant(
  params: { bucket?: "attention" | "dormant" | "unknown" | null; owner?: string | null; limit?: number; offset?: number } = {},
  signal?: AbortSignal,
): Promise<DormantList> {
  const json = await salesFetch<{ rows?: Raw[]; count?: number; owner?: unknown; buckets?: Raw | null; owners?: Raw[] | null }>(
    withQuery("/api/sales/dormant", { bucket: params.bucket || undefined, owner: params.owner || undefined, limit: params.limit ?? 100, offset: params.offset || undefined }),
    { signal },
  );
  const b = json.buckets && typeof json.buckets === "object" ? json.buckets : null;
  const owner = str(json.owner);
  return {
    rows: (json.rows ?? []).map((row) => toClientRow(row, params.owner ? null : true)),
    total: num(json.count) ?? (json.rows ?? []).length,
    owner,
    counts: b
      ? { attention: num(b.attention) ?? 0, dormant: num(b.dormant) ?? 0, unknown: num(b.unknown) ?? 0, not_contacted_this_month: num(b.not_contacted_this_month) ?? 0 }
      : null,
    owners: Array.isArray(json.owners)
      ? json.owners.map((item) => ({
        sales_user_id: String(item.sales_user_id ?? ""),
        owner_name: str(item.owner_name),
        customers: num(item.customers) ?? 0,
        active: num(item.active) ?? 0,
        attention: num(item.attention) ?? 0,
        dormant: num(item.dormant) ?? 0,
        unknown: num(item.unknown) ?? 0,
        not_contacted_this_month: num(item.not_contacted_this_month) ?? 0,
      }))
      : null,
    ownerFilter: Boolean(params.owner) && owner === params.owner,
  };
}

/** GET /api/sales/monthly-contact (B2): customers without a human contact this Israel month. */
export async function listMonthlyContact(
  params: { scope?: "personal" | "team"; missing?: boolean; limit?: number; offset?: number } = {},
  signal?: AbortSignal,
) {
  const json = await salesFetch<{ month: string | null; total: number; contacted: number; missing: number; rows?: Raw[] }>(
    withQuery("/api/sales/monthly-contact", { scope: params.scope, missing: params.missing ? 1 : undefined, limit: params.limit, offset: params.offset || undefined }),
    { signal },
  );
  return {
    month: json.month,
    total: json.total ?? 0,
    contacted: json.contacted ?? 0,
    missing: json.missing ?? 0,
    rows: (json.rows ?? []).map((row) => toClientRow(row, null)),
  };
}

export type ClientProfileView = Omit<SalesClientProfile, "activities"> & {
  activities: { rows: ActivityView[]; count: number; limit: number; offset: number };
};

/** GET /api/sales/clients/{clientRef}. `access: "limited"` = name, owner and history only (never call money/job endpoints then). */
export async function getClientProfile(clientRef: string, params: { limit?: number; offset?: number } = {}, signal?: AbortSignal): Promise<ClientProfileView> {
  const json = await salesFetch<SalesClientProfile>(
    withQuery(`/api/sales/clients/${encodeURIComponent(clientRef)}`, { limit: params.limit ?? 20, offset: params.offset || undefined }),
    { signal },
  );
  return {
    ...json,
    access: json.access === "full" ? "full" : "limited",
    activities: {
      ...json.activities,
      rows: (json.activities?.rows ?? []).map((row) => toActivityView(row as unknown as Raw)),
    },
  };
}

export type { BinaClientIndexRow };
