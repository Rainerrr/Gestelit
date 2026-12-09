/**
 * Global-search providers (admin spec §2.5): one per group, composed from EXISTING endpoints only (no new API).
 * Each provider says which roles see it, and returns at most `limit` hits. Where an endpoint has no `q`
 * parameter, the list is cached client-side (≤2,000 rows) and filtered here.
 * The order of SEARCH_GROUPS is the order of the dropdown; "✦ שאלו" is always the last row (the field adds it).
 */

import type { PortalRole } from "@/lib/auth/portal-policy";
import { screensForRole } from "@/lib/nav/app-nav";
import { filterHebrew } from "@/lib/search/hebrew";

export type SearchGroupKey = "jobs" | "customers" | "suppliers" | "workers" | "purchaseLines" | "screens";

export type SearchHit = {
  group: SearchGroupKey;
  id: string;
  label: string;
  /** Muted second part ("פק״ע 91018 · כריכה", "12 שורות"). */
  meta?: string;
  href: string;
  /** Exact record match: Enter opens it directly. */
  exact?: boolean;
};

export type SearchProvider = {
  key: SearchGroupKey;
  label: string;
  roles: PortalRole[];
  /** Only run for queries that pass (e.g. 3+ digits for jobs). */
  accepts?: (q: string) => boolean;
  search: (q: string, ctx: { role: PortalRole; hr: boolean; signal: AbortSignal }) => Promise<SearchHit[]>;
};

const LIMIT = 5;

const getJson = async <T,>(url: string, signal: AbortSignal): Promise<T | null> => {
  const response = await fetch(url, { credentials: "include", signal, cache: "no-store" });
  if (!response.ok) return null;
  return (await response.json()) as T;
};

/* ---------- Cached lists (endpoints without a q parameter) ---------- */

const cache = new Map<string, { at: number; rows: unknown[] }>();
const CACHE_MS = 5 * 60_000;

async function cachedList<T>(key: string, url: string, pick: (payload: unknown) => T[] | null, signal: AbortSignal): Promise<T[]> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.rows as T[];
  const payload = await getJson<unknown>(url, signal);
  const rows = (payload ? pick(payload) : null)?.slice(0, 2000) ?? [];
  cache.set(key, { at: Date.now(), rows });
  return rows;
}

/* ---------- Providers ---------- */

const jobsProvider: SearchProvider = {
  key: "jobs",
  label: "עבודות",
  roles: ["admin"],
  accepts: (q) => /^\d{3,}$/.test(q.trim()),
  search: async (q, { signal }) => {
    type Row = { job?: { id?: string; job_number?: string | null; customer_name?: string | null; description?: string | null } };
    const data = await getJson<{ jobs?: Row[] }>(`/api/admin/jobs?search=${encodeURIComponent(q.trim())}&status=all`, signal);
    return (data?.jobs ?? []).slice(0, LIMIT).map((row) => {
      const number = row.job?.job_number ?? q.trim();
      return {
        group: "jobs" as const,
        id: row.job?.id ?? number,
        label: `פק״ע ${number}`,
        meta: row.job?.customer_name ?? row.job?.description ?? undefined,
        href: `/admin/jobs?job=${encodeURIComponent(number)}`,
        exact: number === q.trim(),
      };
    });
  },
};

const customersProvider: SearchProvider = {
  key: "customers",
  label: "לקוחות",
  roles: ["admin"],
  accepts: (q) => q.trim().length >= 2,
  search: async (q, { signal }) => {
    type Row = { client_ref: string; customer_code?: number | null; customer_name?: string | null; account_manager?: string | null };
    const data = await getJson<{ rows?: Row[] }>(`/api/admin/sales-customers?search=${encodeURIComponent(q.trim())}`, signal);
    return (data?.rows ?? []).slice(0, LIMIT).map((row) => ({
      group: "customers" as const,
      id: row.client_ref,
      label: row.customer_name ?? row.client_ref,
      meta: [row.customer_code ? String(row.customer_code) : null, row.account_manager].filter(Boolean).join(" · ") || undefined,
      href: `/sales/clients/${encodeURIComponent(row.client_ref)}`,
      exact: row.customer_code !== null && row.customer_code !== undefined && String(row.customer_code) === q.trim(),
    }));
  },
};

const suppliersProvider: SearchProvider = {
  key: "suppliers",
  label: "ספקים",
  roles: ["admin", "purchasing"],
  accepts: (q) => q.trim().length >= 2,
  search: async (q, { signal }) => {
    // The supplier directory comes with the operations workspace (admin) or the procurement report (both roles).
    type Supplier = { supplier_code?: string | number | null; supplier_name?: string | null };
    const rows = await cachedList<Supplier>("suppliers", "/api/admin/operations", (payload) => (payload as { suppliers?: Supplier[] }).suppliers ?? null, signal).catch(() => []);
    return filterHebrew(rows, q.trim(), (row) => `${row.supplier_name ?? ""} ${row.supplier_code ?? ""}`).slice(0, LIMIT).map((row) => ({
      group: "suppliers" as const,
      id: String(row.supplier_code ?? row.supplier_name),
      label: row.supplier_name ?? String(row.supplier_code),
      meta: row.supplier_code ? String(row.supplier_code) : undefined,
      href: `/purchasing/suppliers?q=${encodeURIComponent(row.supplier_name ?? String(row.supplier_code ?? ""))}`,
    }));
  },
};

const workersProvider: SearchProvider = {
  key: "workers",
  label: "עובדים",
  roles: ["admin"],
  accepts: (q) => q.trim().length >= 2,
  search: async (q, { signal }) => {
    type Row = { worker?: { id?: string; full_name?: string | null; worker_code?: string | null; department?: string | null } };
    const data = await getJson<{ workers?: Row[] }>(`/api/admin/workers?search=${encodeURIComponent(q.trim())}`, signal);
    return (data?.workers ?? []).slice(0, LIMIT).map((row) => ({
      group: "workers" as const,
      id: row.worker?.id ?? row.worker?.full_name ?? q,
      label: row.worker?.full_name ?? "—",
      meta: [row.worker?.worker_code, row.worker?.department].filter(Boolean).join(" · ") || undefined,
      href: `/admin/workers?q=${encodeURIComponent(row.worker?.full_name ?? q)}`,
    }));
  },
};

const purchaseLinesProvider: SearchProvider = {
  key: "purchaseLines",
  label: "שורות רכש",
  roles: ["admin", "purchasing"],
  accepts: (q) => q.trim().length >= 2 && !/^\d+$/.test(q.trim()),
  search: async (q, { signal }) => {
    type Payload = { invoiceLines?: { total_count?: number } | null };
    const data = await getJson<Payload>(`/api/admin/operations?view=procurement&search=${encodeURIComponent(q.trim())}`, signal);
    const total = data?.invoiceLines?.total_count ?? 0;
    if (!total) return [];
    return [{
      group: "purchaseLines" as const,
      id: `lines:${q.trim()}`,
      label: `"${q.trim()}" ברכש`,
      meta: `${total.toLocaleString("he-IL")} שורות`,
      href: `/purchasing?q=${encodeURIComponent(q.trim())}`,
    }];
  },
};

const screensProvider: SearchProvider = {
  key: "screens",
  label: "מסכים",
  roles: ["admin", "purchasing"],
  accepts: (q) => q.trim().length >= 2,
  search: async (q, { role, hr }) =>
    filterHebrew(screensForRole(role, { hr }), q.trim(), (screen) => `${screen.label} ${screen.group}`).slice(0, LIMIT).map((screen) => ({
      group: "screens" as const,
      id: screen.key,
      label: screen.label,
      meta: screen.group || undefined,
      href: screen.href,
    })),
};

export const SEARCH_PROVIDERS: SearchProvider[] = [jobsProvider, customersProvider, suppliersProvider, workersProvider, purchaseLinesProvider, screensProvider];

export const SEARCH_GROUP_LABELS: Record<SearchGroupKey, string> = Object.fromEntries(SEARCH_PROVIDERS.map((provider) => [provider.key, provider.label])) as Record<SearchGroupKey, string>;

/** Run every provider the role may use, in parallel; failures drop that group only. */
export async function runSearch(q: string, ctx: { role: PortalRole; hr: boolean; signal: AbortSignal }): Promise<SearchHit[]> {
  const providers = SEARCH_PROVIDERS.filter((provider) => provider.roles.includes(ctx.role) && (!provider.accepts || provider.accepts(q)));
  const results = await Promise.all(providers.map((provider) => provider.search(q, ctx).catch(() => [] as SearchHit[])));
  return results.flat();
}

export const SEARCH_PLACEHOLDER = "חפשו פק״ע, לקוח, ספק, עובד או טקסט בחשבונית · או שאלו";
