/**
 * Global-search providers (admin spec §2.5): one per group, composed from EXISTING endpoints only (no new API).
 * Each provider says which roles see it, and returns at most `limit` hits. Where an endpoint has no `q`
 * parameter (suppliers, invoice numbers), the procurement report is cached client-side and filtered here.
 * The order of SEARCH_GROUPS is the order of the dropdown; "✦ שאלו" is always the last row (the field adds it).
 */

import type { PortalRole } from "@/lib/auth/portal-policy";
import { screensForRole } from "@/lib/nav/app-nav";
import { filterHebrew, heSearchKey } from "@/lib/search/hebrew";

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

const CACHE_MS = 5 * 60_000;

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

/**
 * The procurement report (GET /api/admin/operations?view=procurement, readable by admin and purchasing) over the
 * last five years, with its lines: the supplier directory and the invoice numbers both come from it. One request,
 * cached for 5 minutes (the server caches it too).
 */
type ReportSupplier = { supplier_code?: string | number | null; supplier_name?: string | null; line_count?: number | null };
type ReportLine = { invoice_no?: string | number | null; invoice_at?: string | null; supplier_name?: string | null };
type ProcurementPayload = { suppliers?: ReportSupplier[]; invoiceLines?: { lines?: ReportLine[] } | null };
let reportCache: { at: number; promise: Promise<ProcurementPayload | null> } | null = null;
const israelDay = (at: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
// Not tied to one search's AbortSignal: the cached request serves the later keystrokes too.
function procurementReport(): Promise<ProcurementPayload | null> {
  if (reportCache && Date.now() - reportCache.at < CACHE_MS) return reportCache.promise;
  const to = israelDay(new Date());
  const from = `${Number(to.slice(0, 4)) - 5}${to.slice(4)}`;
  const promise = fetch(`/api/admin/operations?${new URLSearchParams({ view: "procurement", from, to, lines: "1" })}`, { credentials: "include", cache: "no-store" })
    .then((response) => (response.ok ? (response.json() as Promise<ProcurementPayload>) : null))
    .catch(() => null);
  reportCache = { at: Date.now(), promise };
  void promise.then((value) => {
    if (value === null) reportCache = null;
  });
  return promise;
}

const suppliersProvider: SearchProvider = {
  key: "suppliers",
  label: "ספקים",
  roles: ["admin", "purchasing"],
  accepts: (q) => q.trim().length >= 2,
  search: async (q) => {
    const rows = (await procurementReport())?.suppliers ?? [];
    const unique = Array.from(new Map(rows.map((row) => [String(row.supplier_code ?? row.supplier_name), row])).values());
    return filterHebrew(unique, q.trim(), (row) => `${row.supplier_name ?? ""} ${row.supplier_code ?? ""}`).slice(0, LIMIT).map((row) => ({
      group: "suppliers" as const,
      id: String(row.supplier_code ?? row.supplier_name),
      label: row.supplier_name ?? String(row.supplier_code),
      meta: row.supplier_code ? String(row.supplier_code) : undefined,
      href: `/purchasing/suppliers?q=${encodeURIComponent(row.supplier_name ?? String(row.supplier_code ?? ""))}`,
      exact: row.supplier_code !== null && row.supplier_code !== undefined && String(row.supplier_code) === q.trim(),
    }));
  },
};

/** Supplier invoice numbers ("3112") → that invoice's lines on רכש (the page's invoice-number search). */
const invoicesProvider: SearchProvider = {
  key: "purchaseLines",
  label: "שורות רכש",
  roles: ["admin", "purchasing"],
  accepts: (q) => /^\d{2,}$/.test(q.trim()),
  search: async (q) => {
    const needle = q.trim();
    const lines = (await procurementReport())?.invoiceLines?.lines ?? [];
    const byInvoice = new Map<string, { count: number; at: string | null; supplier: string | null }>();
    for (const line of lines) {
      const number = line.invoice_no === null || line.invoice_no === undefined ? "" : String(line.invoice_no);
      if (!number || !number.startsWith(needle)) continue;
      const entry = byInvoice.get(number) ?? { count: 0, at: line.invoice_at ?? null, supplier: line.supplier_name ?? null };
      entry.count += 1;
      byInvoice.set(number, entry);
    }
    return Array.from(byInvoice.entries())
      .sort(([a], [b]) => (a === needle ? -1 : b === needle ? 1 : a.localeCompare(b)))
      .slice(0, LIMIT)
      .map(([number, entry]) => {
        const day = entry.at ? israelDay(new Date(entry.at)) : null;
        const params = new URLSearchParams({ q: number, in: "invoice" });
        if (day) {
          params.set("period", "custom");
          params.set("from", day);
          params.set("to", day);
        }
        return {
          group: "purchaseLines" as const,
          id: `invoice:${number}`,
          label: `חשבונית ${number}${entry.supplier ? ` · ${entry.supplier}` : ""}`,
          meta: `${entry.count.toLocaleString("he-IL")} ${entry.count === 1 ? "שורה" : "שורות"}${day ? ` · ${Number(day.slice(8))}.${Number(day.slice(5, 7))}.${day.slice(0, 4)}` : ""}`,
          href: `/purchasing?${params.toString()}`,
          exact: number === needle,
        };
      });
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
  search: async (q, { role, hr }) => {
    const hits = filterHebrew(screensForRole(role, { hr }), q.trim(), (screen) => `${screen.label} ${screen.group}`).slice(0, LIMIT);
    // A screen's own name ("ספקים") or its first word ("נוכחות" → נוכחות ושעות) is an exact match: Enter opens it.
    const exactIndex = hits.findIndex((screen) => isExactScreenQuery(screen.label, q));
    return hits.map((screen, index) => ({
      group: "screens" as const,
      id: screen.key,
      label: screen.label,
      meta: screen.group || undefined,
      href: screen.href,
      exact: index === exactIndex,
    }));
  },
};

/** Does the query name this screen: its whole label, or its first word ("נוכחות" for "נוכחות ושעות")? */
export function isExactScreenQuery(label: string, q: string): boolean {
  const key = heSearchKey(q);
  if (!key) return false;
  if (heSearchKey(label) === key) return true;
  const first = label.trim().split(/\s+/)[0] ?? "";
  return first.length >= 3 && heSearchKey(first) === key;
}

export const SEARCH_PROVIDERS: SearchProvider[] = [jobsProvider, customersProvider, suppliersProvider, workersProvider, purchaseLinesProvider, invoicesProvider, screensProvider];

export const SEARCH_GROUP_LABELS: Record<SearchGroupKey, string> = Object.fromEntries(SEARCH_PROVIDERS.map((provider) => [provider.key, provider.label])) as Record<SearchGroupKey, string>;

/** Run every provider the role may use, in parallel; failures drop that group only. */
export async function runSearch(q: string, ctx: { role: PortalRole; hr: boolean; signal: AbortSignal }): Promise<SearchHit[]> {
  const providers = SEARCH_PROVIDERS.filter((provider) => provider.roles.includes(ctx.role) && (!provider.accepts || provider.accepts(q)));
  const results = await Promise.all(providers.map((provider) => provider.search(q, ctx).catch(() => [] as SearchHit[])));
  return results.flat();
}

export const SEARCH_PLACEHOLDER = "חפשו פק״ע, לקוח, ספק, עובד או טקסט בחשבונית · או שאלו";
