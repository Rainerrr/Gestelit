"use client";

import { useEffect, useRef, useState } from "react";
import { isAbortError, SalesApiError } from "@/lib/sales/fetcher";
import { normalizeQuery } from "@/lib/sales/format";
import { isJobQuery, searchCustomers, searchJobs, type CustomerSearchResult } from "@/lib/sales/data/search";
import type { JobView } from "@/lib/sales/data/jobs";

/**
 * Debounced (250ms) customer + job search shared by CustomerCombobox and GlobalSearch.
 * From 1 letter; keeps stale results while a new query runs; aborts stale requests; never blocks typing.
 */
export function useCustomerSearch(query: string, options: { jobs?: boolean; limit?: number; delay?: number; lastContact?: boolean } = {}) {
  const q = normalizeQuery(query);
  const [result, setResult] = useState<{ q: string; customers: CustomerSearchResult | null; jobs: JobView[] }>({ q: "", customers: null, jobs: [] });
  const [pendingQ, setPendingQ] = useState<string | null>(null);
  const [error, setError] = useState<SalesApiError | null>(null);
  const [retry, setRetry] = useState(0);
  const controllerRef = useRef<AbortController | null>(null);
  const withJobs = options.jobs ?? false;
  const limit = options.limit ?? 40;
  const delay = options.delay ?? 250;
  const lastContact = options.lastContact ?? false;

  useEffect(() => {
    if (!q) {
      controllerRef.current?.abort();
      return;
    }
    const timer = setTimeout(() => {
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      setPendingQ(q);
      Promise.all([
        searchCustomers(q, { limit, signal: controller.signal, lastContact }),
        withJobs && isJobQuery(q) ? searchJobs(q, { signal: controller.signal }).catch(() => [] as JobView[]) : Promise.resolve([] as JobView[]),
      ]).then(
        ([customers, jobs]) => {
          if (controller.signal.aborted) return;
          setResult({ q, customers, jobs });
          setError(null);
          setPendingQ(null);
        },
        (reason: unknown) => {
          if (controller.signal.aborted || isAbortError(reason)) return;
          setError(reason instanceof SalesApiError ? reason : new SalesApiError(0, "REQUEST_FAILED"));
          setPendingQ(null);
        },
      );
    }, delay);
    return () => clearTimeout(timer);
  }, [q, withJobs, limit, delay, lastContact, retry]);

  useEffect(() => () => controllerRef.current?.abort(), []);

  const active = Boolean(q);
  return {
    q,
    customers: active ? result.customers : null,
    jobs: active && isJobQuery(q) ? result.jobs : [],
    /** Results belong to an older query (still shown) or a request is running. */
    searching: active && (pendingQ !== null || result.q !== q),
    error: active ? error : null,
    hasResultFor: result.q === q && active,
    retry: () => setRetry((value) => value + 1),
  };
}
