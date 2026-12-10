"use client";

import { useCallback, useEffect } from "react";
import { useCached } from "@/lib/client-cache/use-cached";
import { fetchBinaFinanceApi } from "@/lib/api/bina";
import { dedupe, type FinanceDoc } from "./finance-model";

/**
 * Loads every open customer invoice through GET /api/admin/bina/finance (200 per page, the route's cap).
 * Refetch keeps the old rows ("מרענן…"). Read-only: nothing here writes anywhere.
 */

const PAGE = 200;
/** Safety cap: 25 pages. Above it the screen says the list is partial instead of summing a part silently. */
export const MAX_ROWS = 5000;

type Page = { rows?: FinanceDoc[]; count?: number | null };

export type OpenInvoicesState = {
  docs: FinanceDoc[];
  /** The route's count for the filter (open customer invoices). */
  total: number | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  /** True when fewer rows came back than the route counted (cap or paging drift). */
  partial: boolean;
  /** When the rows arrived: the one clock for aging, so figures, buckets and rows agree. */
  loadedAt: number | null;
  reload: () => void;
};

const errorText = (error: unknown) => {
  const message = error instanceof Error ? error.message : "";
  if (/denied|forbidden|Module access/i.test(message)) return "אין הרשאה לנתוני החשבוניות.";
  if (/Sign in/i.test(message)) return "פג תוקף ההתחברות. התחברו מחדש.";
  return "לא הצלחנו לטעון את החשבוניות.";
};

/**
 * Page 1 gives the count; the other pages are read in parallel (they were read one after another: with ~200 ms per
 * Supabase round trip from Frankfurt to Mumbai, 2,000 invoices took 10 sequential requests).
 */
export async function fetchOpenCustomerInvoices(signal?: { cancelled: boolean }) {
  const page = (offset: number) => fetchBinaFinanceApi({ kind: "customer_invoice", openOnly: true, limit: PAGE, offset }) as Promise<Page>;
  const first = await page(0);
  const firstRows = first.rows ?? [];
  const total = typeof first.count === "number" ? first.count : null;
  const all: FinanceDoc[] = [...firstRows];
  if (!signal?.cancelled && firstRows.length >= PAGE) {
    if (total !== null) {
      const offsets: number[] = [];
      for (let offset = PAGE; offset < Math.min(total, MAX_ROWS); offset += PAGE) offsets.push(offset);
      for (const rows of await Promise.all(offsets.map(async (offset) => (await page(offset)).rows ?? []))) all.push(...rows);
    } else {
      // No count (older server): page on until a short page, as before.
      for (let offset = PAGE; offset < MAX_ROWS; offset += PAGE) {
        const rows = (await page(offset)).rows ?? [];
        if (signal?.cancelled) break;
        all.push(...rows);
        if (rows.length < PAGE) break;
      }
    }
  }
  return { docs: dedupe(all), total };
}

type Loaded = { docs: FinanceDoc[]; total: number | null; loadedAt: number };

const EMPTY_DOCS: FinanceDoc[] = [];

/**
 * Cached (lib/client-cache, perf Dec 2026): reopening the screen shows the last list at once and revalidates it.
 * `loadedAt` is when that list arrived (aging is computed against it).
 */
export function useOpenInvoices(): OpenInvoicesState {
  const state = useCached<Loaded>("finance:open-customer-invoices", async () => ({ ...(await fetchOpenCustomerInvoices()), loadedAt: Date.now() }));
  const { revalidate } = state;
  const reload = useCallback(() => void revalidate(), [revalidate]);

  // BINA pushes about hourly; refresh quietly every 5 minutes while the page is open.
  useEffect(() => {
    const timer = setInterval(reload, 5 * 60_000);
    return () => clearInterval(timer);
  }, [reload]);

  const docs = state.data?.docs ?? EMPTY_DOCS;
  const total = state.data?.total ?? null;
  const partial = total !== null && docs.length < total;
  const error = state.error !== undefined && !state.pending ? errorText(state.error) : null;
  return { docs, total, loadedAt: state.data?.loadedAt ?? null, loading: state.loading, refreshing: state.refreshing, error, partial, reload };
}

/** Every customer invoice (open and paid) of one customer, for "⤓ כל החשבוניות של הלקוח". */
export async function fetchCustomerInvoices(customer: { code: number | null; name: string }) {
  const all: FinanceDoc[] = [];
  const search = customer.name;
  for (let offset = 0; offset < 2000; offset += PAGE) {
    const page = (await fetchBinaFinanceApi({ kind: "customer_invoice", search, limit: PAGE, offset })) as Page;
    const rows = page.rows ?? [];
    all.push(...rows);
    if (rows.length < PAGE) break;
  }
  // The name search is fuzzy (Hebrew tiers); keep exactly this customer.
  return dedupe(all).filter((doc) => (customer.code !== null ? doc.party_code === customer.code : (doc.party_name ?? "").trim() === customer.name));
}
