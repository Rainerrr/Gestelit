import { salesFetch, withQuery } from "@/lib/sales/fetcher";
import { normalizeQuery } from "@/lib/sales/format";
import { listJobs, type JobView } from "@/lib/sales/data/jobs";
import { listClientIndex } from "@/lib/sales/data/clients";

/**
 * Customer search over every customer (contract §3.1, GET /api/sales/clients). Own customers first.
 * Rows never carry phone, email or tax id.
 */

export type Hit = {
  client_ref: string;
  name: string;
  /** BINA customer code, or null for a customer created in the app. */
  code: number | null;
  local_client_id: string | null;
  group: string | null;
  owner_id: string | null;
  owner_name: string | null;
  is_mine: boolean;
  last_contact_at?: string | null;
};

type SearchRow = {
  client_ref: string;
  customer_code: number | null;
  local_client_id: string | null;
  customer_name: string;
  customer_group: string | null;
  account_manager?: string | null;
  account_manager_sales_user_id?: string | null;
  owner_name?: string | null;
  is_own?: boolean;
  is_mine?: boolean;
  last_contact_at?: string | null;
  last_human_contact_at?: string | null;
};

export function toHit(row: SearchRow): Hit {
  return {
    client_ref: row.client_ref,
    name: row.customer_name,
    code: row.customer_code ?? null,
    local_client_id: row.local_client_id ?? null,
    group: row.customer_group ?? null,
    owner_id: row.account_manager_sales_user_id ?? null,
    owner_name: row.account_manager ?? row.owner_name ?? null,
    is_mine: Boolean(row.is_own ?? row.is_mine),
    last_contact_at: row.last_contact_at ?? row.last_human_contact_at ?? null,
  };
}

export type CustomerSearchResult = { mine: Hit[]; others: Hit[]; ownCount: number; otherCount: number };

/**
 * `lastContact`: also read the viewer's own customers from the client index (same search) to fill
 * "קשר אחרון" on "הלקוחות שלי" rows (spec §4.1); the directory search does not carry it. Best effort.
 */
export async function searchCustomers(q: string, options: { limit?: number; signal?: AbortSignal; lastContact?: boolean } = {}): Promise<CustomerSearchResult> {
  const search = normalizeQuery(q);
  const contacts = options.lastContact
    ? listClientIndex({ view: "mine", search, limit: 50, counts: false }, options.signal)
      .then((list) => new Map(list.rows.map((row) => [row.client_ref, row.last_contact_at] as const)))
      .catch(() => null)
    : Promise.resolve(null);
  const [json, lastContactByRef] = await Promise.all([
    salesFetch<{ clients?: SearchRow[]; ownCount?: number; otherCount?: number }>(
      withQuery("/api/sales/clients", { search, limit: options.limit ?? 40 }),
      { signal: options.signal },
    ),
    contacts,
  ]);
  const hits = (json.clients ?? []).map(toHit).map((hit) =>
    hit.is_mine && !hit.last_contact_at && lastContactByRef?.get(hit.client_ref) ? { ...hit, last_contact_at: lastContactByRef.get(hit.client_ref) ?? null } : hit,
  );
  const mine = hits.filter((hit) => hit.is_mine);
  const others = hits.filter((hit) => !hit.is_mine);
  return { mine, others, ownCount: json.ownCount ?? mine.length, otherCount: json.otherCount ?? others.length };
}

const foldQuery = (text: string) => normalizeQuery(text).replace(/['"]/g, "").toLowerCase();

/**
 * Hits whose name or customer code contain the query, first; the server also matches group and account manager,
 * which reads as noise in a picker ("ת" listing every customer of a rep named ת…). Falls back to all hits when
 * none match by name/code, so a group or owner search still finds something.
 */
export function nameMatches(hits: Hit[], q: string): Hit[] {
  const needle = foldQuery(q);
  if (!needle) return hits;
  const matched = hits.filter((hit) => foldQuery(hit.name).includes(needle) || (hit.code != null && String(hit.code).startsWith(needle)));
  return matched.length ? matched : hits;
}

/** Job search only for numeric queries of 3+ digits (spec §4.1). Server-scoped: reps get own customers' jobs. */
export const isJobQuery = (q: string) => /^\d{3,}$/.test(q.trim());

export async function searchJobs(q: string, options: { signal?: AbortSignal; limit?: number } = {}): Promise<JobView[]> {
  if (!isJobQuery(q)) return [];
  const result = await listJobs({ q: q.trim(), open: false, limit: options.limit ?? 6 }, options.signal);
  return result.rows;
}

/** Fetch one customer as a Hit by client_ref (for ?client= prefill). Uses the code/name search. */
export async function findCustomerByRef(clientRef: string, signal?: AbortSignal): Promise<Hit | null> {
  const code = clientRef.startsWith("bina:") ? clientRef.slice(5) : null;
  if (code) {
    const result = await searchCustomers(code, { limit: 20, signal });
    const hit = [...result.mine, ...result.others].find((item) => item.client_ref === clientRef);
    if (hit) return hit;
  }
  // Fall back to the profile endpoint, which every sales user may read (limited or full).
  const profile = await salesFetch<{
    client?: { client_ref?: string; customer_code?: number | null; local_client_id?: string | null; customer_name?: string; customer_group?: string | null };
    ownership?: { accountManager?: string | null };
    access?: "full" | "limited";
  }>(withQuery(`/api/sales/clients/${encodeURIComponent(clientRef)}`, { limit: 1 }), { signal }).catch(() => null);
  if (!profile?.client) return null;
  return {
    client_ref: profile.client.client_ref ?? clientRef,
    name: profile.client.customer_name ?? "—",
    code: profile.client.customer_code ?? null,
    local_client_id: profile.client.local_client_id ?? null,
    group: profile.client.customer_group ?? null,
    owner_id: null,
    owner_name: profile.ownership?.accountManager ?? null,
    // "full" is also what managers get; the combobox only uses is_mine for the "שלי" tag and the notice.
    is_mine: false,
  };
}
