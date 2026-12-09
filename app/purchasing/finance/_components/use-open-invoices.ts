"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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

export async function fetchOpenCustomerInvoices(signal?: { cancelled: boolean }) {
  const all: FinanceDoc[] = [];
  let total: number | null = null;
  for (let offset = 0; offset < MAX_ROWS; offset += PAGE) {
    const page = (await fetchBinaFinanceApi({ kind: "customer_invoice", openOnly: true, limit: PAGE, offset })) as Page;
    if (signal?.cancelled) break;
    const rows = page.rows ?? [];
    if (typeof page.count === "number") total = page.count;
    all.push(...rows);
    if (rows.length < PAGE || (total !== null && offset + PAGE >= total)) break;
  }
  return { docs: dedupe(all), total };
}

export function useOpenInvoices(): OpenInvoicesState {
  const [docs, setDocs] = useState<FinanceDoc[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [tick, setTick] = useState(0);
  const hasData = useRef(false);

  // Loading/refreshing flags are raised where a load is requested (initial state, reload, timer), not in the effect.
  const request = useCallback(() => {
    if (hasData.current) setRefreshing(true);
    else setLoading(true);
    setTick((value) => value + 1);
  }, []);

  useEffect(() => {
    const signal = { cancelled: false };
    fetchOpenCustomerInvoices(signal)
      .then((result) => {
        if (signal.cancelled) return;
        setDocs(result.docs);
        setTotal(result.total);
        setLoadedAt(Date.now());
        setError(null);
        hasData.current = true;
      })
      .catch((caught) => {
        if (!signal.cancelled) setError(errorText(caught));
      })
      .finally(() => {
        if (signal.cancelled) return;
        setLoading(false);
        setRefreshing(false);
      });
    return () => {
      signal.cancelled = true;
    };
  }, [tick]);

  // BINA pushes about hourly; refresh quietly every 5 minutes while the page is open.
  useEffect(() => {
    const timer = setInterval(request, 5 * 60_000);
    return () => clearInterval(timer);
  }, [request]);

  const partial = total !== null && docs.length < total;

  return { docs, total, loadedAt, loading, refreshing, error, partial, reload: request };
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
