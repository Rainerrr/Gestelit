import { createServiceSupabase } from "@/lib/supabase/client";
import { buildHeSearchTerms, heTieredSearch } from "@/lib/search/hebrew";
import { normalizeSalesInteger, normalizeSalesText, type SalesEventType } from "@/lib/data/sales-log-utils";
import { fetchBinaClientIndex, fetchSalesTouchLabels, type BinaClientIndexRow } from "@/lib/data/sales-log";

/**
 * Customer list of the sales app (spec §4.6): one endpoint for "הלקוחות שלי", "לחידוש קשר" and "כל הלקוחות".
 * Source: mart_sales_client_index (directory + owner + last contact + 12-month invoices).
 *
 * Money gate (H13): a rep sees contact details, open jobs and invoices only on customers they own; on every
 * other row those fields are null and `access` is "limited". Managers (sales_team_view) see everything.
 */
export const SALES_CLIENT_INDEX_VIEWS = ["mine", "dormant", "all"] as const;
export type SalesClientIndexView = (typeof SALES_CLIENT_INDEX_VIEWS)[number];

/** Dormancy sub-chips; "month" = no human contact in the current Israel calendar month. */
export const SALES_CLIENT_INDEX_BUCKETS = ["attention", "dormant", "unknown", "month"] as const;
export type SalesClientIndexBucket = (typeof SALES_CLIENT_INDEX_BUCKETS)[number];

export const SALES_CLIENT_INDEX_SORTS = ["name", "last_contact", "invoiced"] as const;
export type SalesClientIndexSort = (typeof SALES_CLIENT_INDEX_SORTS)[number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_LIMIT = 200;
const NEEDS_CONTACT_BUCKETS = ["attention", "dormant", "unknown"] as const;
/** Contact fields a rep never sees on a customer they do not own. */
const LIMITED_FIELDS = ["bookkeeping_no", "tax_id", "contact_person", "phone", "mobile", "email"] as const;

export type SalesInvoicedCurrency = { currency: string; total_amount: number | null; invoice_count: number };

export type SalesClientIndexListRow = BinaClientIndexRow & {
  account_manager: string | null;
  account_manager_sales_user_id: string | null;
  /** The viewer is the customer's account manager. */
  is_own: boolean;
  /** "limited": a rep on someone else's customer; contact fields, jobs and money are null. */
  access: "full" | "limited";
  /** Last human contact logged in Gestelit (call, meeting, sale, follow-up or contact_occurred=true). */
  last_contact_at: string | null;
  days_since_contact: number | null;
  dormancy_bucket: "active" | "attention" | "dormant" | "unknown";
  contacted_this_month: boolean;
  last_contact_type: SalesEventType | null;
  /** "שיחה 3": touch label of the last contact. */
  last_contact_touch_label: string | null;
  last_activity_at: string | null;
  activity_count: number;
  /** Earliest open callback date (new/open/follow_up) and its next step. */
  next_action_date: string | null;
  next_action: string | null;
  /** Open BINA production orders, and how many of them are late. null = hidden (limited) or unavailable. */
  open_jobs: number | null;
  late_jobs: number | null;
  /** BINA invoices of the last 12 months per currency (ILS first). null = hidden (limited) or unavailable. */
  invoiced_12m: SalesInvoicedCurrency[] | null;
};

export type SalesOwnerContactCounts = {
  sales_user_id: string;
  owner_name: string | null;
  customers: number;
  active: number;
  attention: number;
  dormant: number;
  unknown: number;
  not_contacted_this_month: number;
};

export type SalesClientIndexCounts = {
  /** Customers the viewer owns. */
  mine: number;
  /** Every customer (or the chosen owner's customers, managers with owner=). */
  all: number | null;
  /** attention + dormant + unknown in the "לחידוש קשר" scope. */
  needs_contact: number;
  buckets: { attention: number; dormant: number; unknown: number; month: number };
};

export function isSalesClientIndexView(value: unknown): value is SalesClientIndexView {
  return typeof value === "string" && (SALES_CLIENT_INDEX_VIEWS as readonly string[]).includes(value);
}

export function isSalesClientIndexBucket(value: unknown): value is SalesClientIndexBucket {
  return typeof value === "string" && (SALES_CLIENT_INDEX_BUCKETS as readonly string[]).includes(value);
}

function likePattern(value?: string | null) {
  const text = normalizeSalesText(value, 120).replace(/[(),]/g, " ").replaceAll("%", "\\%").replaceAll("_", "\\_");
  return text ? `%${text}%` : null;
}

function searchTerms(value?: string | null) {
  return likePattern(value) ? buildHeSearchTerms(normalizeSalesText(value, 120).replace(/[(),]/g, " ")) : null;
}

/**
 * Customers per owner by dormancy bucket (get_sales_owner_contact_counts). A manager gets every owner, anyone
 * else only their own row. Returns null when the counts are unavailable (the UI then hides the chips/row).
 */
export async function fetchSalesOwnerContactCounts(viewerId: string): Promise<SalesOwnerContactCounts[] | null> {
  try {
    const { data, error } = await createServiceSupabase().rpc("get_sales_owner_contact_counts", { viewer_id: viewerId });
    if (error) {
      console.error("SALES_OWNER_CONTACT_COUNTS_FAILED", error.message);
      return null;
    }
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      sales_user_id: String(row.sales_user_id),
      owner_name: (row.owner_name as string | null) ?? null,
      customers: Number(row.customers ?? 0),
      active: Number(row.active ?? 0),
      attention: Number(row.attention ?? 0),
      dormant: Number(row.dormant ?? 0),
      unknown: Number(row.unknown ?? 0),
      not_contacted_this_month: Number(row.not_contacted_this_month ?? 0),
    })).sort((a, b) => (a.owner_name ?? "").localeCompare(b.owner_name ?? "", "he"));
  } catch (error) {
    console.error("SALES_OWNER_CONTACT_COUNTS_FAILED", error);
    return null;
  }
}

/** Sums owner rows into bucket counts (pure; exported for tests). */
export function sumOwnerCounts(rows: SalesOwnerContactCounts[]) {
  const total = { customers: 0, attention: 0, dormant: 0, unknown: 0, month: 0 };
  for (const row of rows) {
    total.customers += row.customers;
    total.attention += row.attention;
    total.dormant += row.dormant;
    total.unknown += row.unknown;
    total.month += row.not_contacted_this_month;
  }
  return total;
}

async function countAllCustomers() {
  try {
    const { count, error } = await createServiceSupabase()
      .from("sales_customer_directory")
      .select("client_ref", { count: "exact", head: true });
    return error ? null : count ?? null;
  } catch {
    return null;
  }
}

/** Chip counts for the list header. null when the owner counts are unavailable. */
export async function fetchSalesClientIndexCounts(
  viewer: { id: string; canViewTeam: boolean },
  ownerId: string | null,
): Promise<SalesClientIndexCounts | null> {
  const [owners, directoryCount] = await Promise.all([fetchSalesOwnerContactCounts(viewer.id), countAllCustomers()]);
  if (!owners) return null;
  const own = owners.find((row) => row.sales_user_id === viewer.id);
  const scoped = !viewer.canViewTeam
    ? (own ? [own] : [])
    : ownerId ? owners.filter((row) => row.sales_user_id === ownerId) : owners;
  const sum = sumOwnerCounts(scoped);
  return {
    mine: own?.customers ?? 0,
    all: viewer.canViewTeam && ownerId ? sum.customers : directoryCount,
    needs_contact: sum.attention + sum.dormant + sum.unknown,
    buckets: { attention: sum.attention, dormant: sum.dormant, unknown: sum.unknown, month: sum.month },
  };
}

export type SalesClientIndexParams = {
  view?: SalesClientIndexView | null;
  bucket?: SalesClientIndexBucket | null;
  /** Managers only: one owner's customers. Ignored for reps. */
  ownerId?: string | null;
  search?: string | null;
  sort?: SalesClientIndexSort | null;
  limit?: number | null;
  offset?: number | null;
};

function defaultSort(view: SalesClientIndexView): SalesClientIndexSort {
  return view === "all" ? "name" : "last_contact";
}

type IndexRow = Record<string, unknown>;

function isMissingView(message: string) {
  return message.includes("mart_sales_client_index");
}

/** Masks a raw row for the viewer (pure; exported for tests). */
export function toSalesClientIndexRow(
  row: IndexRow,
  viewer: { id: string; canViewTeam: boolean },
  extras: { jobs?: Map<number, { open: number; late: number }> | null; touches?: Map<string, { touch_label: string }> | null } = {},
): SalesClientIndexListRow {
  const ownerId = (row.account_manager_sales_user_id as string | null) ?? null;
  const isOwn = ownerId === viewer.id;
  const full = viewer.canViewTeam || isOwn;
  const code = (row.customer_code as number | null) ?? null;
  const jobs = full && code != null && extras.jobs ? extras.jobs.get(code) ?? { open: 0, late: 0 } : null;
  const contactId = (row.last_contact_activity_id as string | null) ?? null;
  const invoiced = Array.isArray(row.invoiced_12m)
    ? (row.invoiced_12m as Array<Record<string, unknown>>).map((item) => ({
      currency: String(item.currency ?? "UNKNOWN"),
      total_amount: item.total_amount == null ? null : Number(item.total_amount),
      invoice_count: Number(item.invoice_count ?? 0),
    }))
    : null;
  const result: SalesClientIndexListRow = {
    client_ref: String(row.client_ref),
    local_client_id: (row.local_client_id as string | null) ?? null,
    customer_code: code,
    customer_code_text: (row.customer_code_text as string | null) ?? (code != null ? String(code) : null),
    customer_name: String(row.customer_name ?? ""),
    customer_group: (row.customer_group as string | null) ?? null,
    status: (row.status as string | null) ?? null,
    area: (row.area as string | null) ?? null,
    bookkeeping_no: (row.bookkeeping_no as string | null) ?? null,
    tax_id: (row.tax_id as string | null) ?? null,
    contact_person: (row.contact_person as string | null) ?? null,
    phone: (row.phone as string | null) ?? null,
    mobile: (row.mobile as string | null) ?? null,
    email: (row.email as string | null) ?? null,
    salesperson: (row.account_manager as string | null) ?? (row.salesperson as string | null) ?? null,
    opened_at: (row.opened_at as string | null) ?? null,
    source_filename: String(row.source_filename ?? ""),
    source_updated_at: (row.source_updated_at as string | null) ?? null,
    imported_at: String(row.imported_at ?? ""),
    source: (row.source as BinaClientIndexRow["source"]) ?? "bina_index",
    sync_status: (row.sync_status as BinaClientIndexRow["sync_status"]) ?? "synced",
    account_manager: (row.account_manager as string | null) ?? null,
    account_manager_sales_user_id: ownerId,
    is_own: isOwn,
    access: full ? "full" : "limited",
    last_contact_at: (row.last_contact_at as string | null) ?? null,
    days_since_contact: row.days_since_contact == null ? null : Number(row.days_since_contact),
    dormancy_bucket: ((row.dormancy_bucket as SalesClientIndexListRow["dormancy_bucket"] | undefined) ?? "unknown"),
    contacted_this_month: row.contacted_this_month === true,
    last_contact_type: (row.last_contact_type as SalesEventType | null) ?? null,
    last_contact_touch_label: contactId ? extras.touches?.get(contactId)?.touch_label ?? null : null,
    last_activity_at: (row.last_activity_at as string | null) ?? null,
    activity_count: Number(row.activity_count ?? 0),
    next_action_date: (row.next_action_date as string | null) ?? null,
    next_action: (row.next_action as string | null) ?? null,
    open_jobs: jobs ? jobs.open : null,
    late_jobs: jobs ? jobs.late : null,
    invoiced_12m: full ? invoiced : null,
  };
  if (!full) for (const field of LIMITED_FIELDS) result[field] = null;
  return result;
}

/** Open / late production orders per customer code (best effort: null when the lookup fails). */
async function fetchOpenJobCounts(codes: number[], signal: AbortSignal) {
  const result = new Map<number, { open: number; late: number }>();
  if (codes.length === 0) return result;
  try {
    const { data, error } = await createServiceSupabase()
      .from("mart_sales_job_status")
      .select("customer_code,is_late")
      .in("customer_code", codes)
      .eq("is_open", true)
      .limit(10000)
      .abortSignal(signal);
    if (error) {
      console.error("SALES_CLIENT_INDEX_JOBS_FAILED", error.message);
      return null;
    }
    for (const row of (data ?? []) as Array<{ customer_code: number; is_late: boolean | null }>) {
      const entry = result.get(row.customer_code) ?? { open: 0, late: 0 };
      entry.open += 1;
      if (row.is_late) entry.late += 1;
      result.set(row.customer_code, entry);
    }
    return result;
  } catch (error) {
    console.error("SALES_CLIENT_INDEX_JOBS_FAILED", error);
    return null;
  }
}

/**
 * The customer list. Throws SALES_FORBIDDEN when a rep asks to sort every customer by invoices (the order
 * itself would reveal other reps' money) and SALES_CLIENT_INDEX_FILTER_INVALID for a malformed owner id.
 */
export async function fetchSalesClientIndexList(viewer: { id: string; canViewTeam: boolean }, params: SalesClientIndexParams) {
  const view: SalesClientIndexView = params.view ?? "mine";
  const bucket = params.bucket ?? null;
  if (params.ownerId && !UUID.test(params.ownerId)) throw new Error("SALES_CLIENT_INDEX_FILTER_INVALID");
  const ownerId = viewer.canViewTeam ? params.ownerId || null : null;
  const sort = params.sort ?? defaultSort(view);
  // A rep's "mine" (and a rep's dormant list) holds only owned rows, so the invoice order reveals nothing.
  if (sort === "invoiced" && !viewer.canViewTeam && view === "all") throw new Error("SALES_FORBIDDEN");
  const limitNumber = Number(params.limit ?? 30);
  const limit = Number.isFinite(limitNumber) ? Math.min(MAX_LIMIT, Math.max(1, Math.floor(limitNumber))) : 30;
  const offsetNumber = Number(params.offset ?? 0);
  const offset = Number.isFinite(offsetNumber) ? Math.max(0, Math.floor(offsetNumber)) : 0;
  const supabase = createServiceSupabase();

  const build = () => {
    let query = supabase.from("mart_sales_client_index").select("*", { count: "exact" });
    if (view === "mine") query = query.eq("account_manager_sales_user_id", viewer.id);
    if (view === "all" && ownerId) query = query.eq("account_manager_sales_user_id", ownerId);
    if (view === "dormant") {
      if (!viewer.canViewTeam) query = query.eq("account_manager_sales_user_id", viewer.id);
      else if (ownerId) query = query.eq("account_manager_sales_user_id", ownerId);
      // A manager's team-wide list covers customers that have an owner in the app.
      else query = query.not("account_manager_sales_user_id", "is", null);
      if (!bucket) query = query.in("dormancy_bucket", [...NEEDS_CONTACT_BUCKETS]);
    }
    if (bucket === "month") query = query.eq("contacted_this_month", false);
    else if (bucket) query = query.eq("dormancy_bucket", bucket);
    // Oldest contact first, and never-contacted customers before all of them: they need contact most.
    if (sort === "last_contact") query = query.order("last_contact_at", { ascending: true, nullsFirst: true });
    if (sort === "invoiced") query = query.order("invoiced_12m_rank", { ascending: false, nullsFirst: false });
    return query.order("customer_name", { ascending: true }).order("client_ref", { ascending: true });
  };

  let rows: IndexRow[];
  let count: number;
  let extrasAvailable = true;
  try {
    ({ rows, count } = await heTieredSearch<IndexRow, ReturnType<typeof build>>({
      build,
      spec: {
        pattern: likePattern(params.search),
        eq: [["customer_code", normalizeSalesInteger(params.search) ?? -1]],
        ilike: ["customer_name", "customer_group", "account_manager"],
        keyed: ["customer_name", "customer_group", "account_manager"],
      },
      terms: searchTerms(params.search),
      offset,
      limit,
    }));
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    // Code deployed before 20261211140000: the plain directory list for mine/all, without the new columns.
    if (!isMissingView(message) || view === "dormant" || bucket) throw error;
    const legacy = await fetchBinaClientIndex({
      search: params.search,
      salesUserId: view === "mine" ? viewer.id : ownerId,
      limit,
      offset,
    });
    rows = legacy.rows as unknown as IndexRow[];
    count = legacy.count;
    extrasAvailable = false;
  }

  const fullCodes = rows
    .filter((row) => viewer.canViewTeam || row.account_manager_sales_user_id === viewer.id)
    .map((row) => row.customer_code)
    .filter((code): code is number => typeof code === "number");
  const contactIds = rows.map((row) => row.last_contact_activity_id).filter((id): id is string => typeof id === "string");
  // Slow secondary lookups should not hold up the primary customer list.
  const detailSignal = AbortSignal.timeout(2_000);
  const [jobs, touches] = await Promise.all([
    fetchOpenJobCounts([...new Set(fullCodes)], detailSignal),
    fetchSalesTouchLabels(contactIds, detailSignal).catch(() => null),
  ]);
  return {
    rows: rows.map((row) => {
      const mapped = toSalesClientIndexRow(row, viewer, { jobs, touches });
      return extrasAvailable ? mapped : { ...mapped, invoiced_12m: null };
    }),
    count,
    view,
    bucket,
    owner: ownerId,
    sort,
  };
}
