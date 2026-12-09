import type { BinaClientIndexRow, SalesClientProfile } from "@/lib/data/sales-log";
import { salesFetch, withQuery } from "@/lib/sales/fetcher";
import { toActivityView, type ActivityView } from "@/lib/sales/data/activity";
import type { DormancyBucket } from "@/lib/sales/labels";

/**
 * Customers adapter (contract §3.2, §3.3, §5.3, §5.4). Not in the spec's §3.2 list; added by P0 so P4/P5 read
 * customers through one place. The backend is adding client-index columns (last_contact_at, open_jobs,
 * invoiced_12m, owner filter) and a manager `owner=` on dormant; each is used when the response carries it,
 * and `capabilities` tells the view what to render ("—" columns, hidden dormant-by-rep row).
 */

export type ClientListRow = {
  client_ref: string;
  name: string;
  code: number | null;
  local_client_id: string | null;
  group: string | null;
  area: string | null;
  owner_id: string | null;
  owner_name: string | null;
  /** null when the endpoint does not say (client-index for reps is own-only, so true there). */
  is_mine: boolean | null;
  last_contact_at: string | null;
  last_touch_label: string | null;
  next_action_date: string | null;
  next_action: string | null;
  open_jobs: number | null;
  late_jobs: number | null;
  invoiced_12m: number | null;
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
const bucket = (value: unknown): DormancyBucket | null =>
  value === "attention" || value === "dormant" || value === "unknown" || value === "active" ? value : null;

function toClientRow(row: Raw, mineDefault: boolean | null): ClientListRow {
  const code = num(row.customer_code);
  const local = str(row.local_client_id);
  const isOwn = typeof row.is_own === "boolean" ? row.is_own : typeof row.is_mine === "boolean" ? row.is_mine : mineDefault;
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
    last_contact_at: str(row.last_contact_at) ?? str(row.last_human_contact_at),
    last_touch_label: str(row.last_touch_label),
    next_action_date: str(row.next_action_date),
    next_action: str(row.next_action) ?? str(row.ai_next_action),
    open_jobs: num(row.open_jobs) ?? num(row.open_jobs_count),
    late_jobs: num(row.late_jobs) ?? num(row.late_jobs_count),
    invoiced_12m: num(row.invoiced_12m),
    dormancy_bucket: bucket(row.dormancy_bucket),
    days_since_contact: num(row.days_since_last_human_contact),
  };
}

const hasKey = (rows: Raw[], keys: string[]) => rows.some((row) => keys.some((key) => key in row));

export type ClientList = {
  rows: ClientListRow[];
  total: number;
  capabilities: { lastContact: boolean; openJobs: boolean; invoiced12m: boolean; ownerFilter: boolean };
};

/** GET /api/sales/client-index. `mine: false` lists everyone for managers (reps are always own-only). */
export async function listClientIndex(
  params: { search?: string | null; mine?: boolean; owner?: string | null; limit?: number; offset?: number; isManager?: boolean } = {},
  signal?: AbortSignal,
): Promise<ClientList> {
  const json = await salesFetch<{ rows?: Raw[]; count?: number; owner?: unknown; filters?: Raw }>(withQuery("/api/sales/client-index", {
    search: params.search?.trim() || undefined,
    mine: params.mine === false ? "false" : undefined,
    owner: params.owner || undefined,
    limit: params.limit ?? 30,
    offset: params.offset || undefined,
  }), { signal });
  const raw = json.rows ?? [];
  // Reps only ever get their own rows; managers listing everyone need the backend's is_own to know.
  const mineDefault = params.isManager ? (params.mine === false ? null : true) : true;
  return {
    rows: raw.map((row) => toClientRow(row, mineDefault)),
    total: num(json.count) ?? raw.length,
    capabilities: {
      lastContact: hasKey(raw, ["last_contact_at", "last_human_contact_at"]),
      openJobs: hasKey(raw, ["open_jobs", "open_jobs_count"]),
      invoiced12m: hasKey(raw, ["invoiced_12m"]),
      ownerFilter: Boolean(params.owner) && (json.owner !== undefined || Boolean(json.filters && "owner" in json.filters)),
    },
  };
}

export type DormantList = {
  rows: ClientListRow[];
  total: number;
  /** Per-bucket counts when the response carries them (else the bucket chips hide their counts). */
  counts: Partial<Record<"attention" | "dormant" | "unknown", number>> | null;
  /** The server applied `owner=` (managers); else the dormant-by-rep row is not rendered. */
  ownerFilter: boolean;
};

/** GET /api/sales/dormant (+ `owner=` for managers once the backend supports it). */
export async function listDormant(
  params: { bucket?: "attention" | "dormant" | "unknown" | null; owner?: string | null; limit?: number; offset?: number } = {},
  signal?: AbortSignal,
): Promise<DormantList> {
  const json = await salesFetch<{ rows?: Raw[]; count?: number; counts?: Raw; bucketCounts?: Raw; owner?: unknown; filters?: Raw }>(
    withQuery("/api/sales/dormant", { bucket: params.bucket || undefined, owner: params.owner || undefined, limit: params.limit ?? 100, offset: params.offset || undefined }),
    { signal },
  );
  const rawCounts = json.counts ?? json.bucketCounts;
  const counts = rawCounts && typeof rawCounts === "object"
    ? { attention: num(rawCounts.attention) ?? undefined, dormant: num(rawCounts.dormant) ?? undefined, unknown: num(rawCounts.unknown) ?? undefined }
    : null;
  return {
    rows: (json.rows ?? []).map((row) => toClientRow(row, params.owner ? null : true)),
    total: num(json.count) ?? (json.rows ?? []).length,
    counts,
    ownerFilter: Boolean(params.owner) && (json.owner !== undefined || Boolean(json.filters && "owner" in json.filters)),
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
