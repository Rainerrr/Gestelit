"use client";

import { useEffect, useState } from "react";
import { isAbortError, SalesApiError } from "@/lib/sales/fetcher";
import { normalizeQuery } from "@/lib/sales/format";
import { enrichCustomerContacts, isJobQuery, searchCustomers, searchJobs, type CustomerSearchResult } from "@/lib/sales/data/search";
import type { JobView } from "@/lib/sales/data/jobs";

/** Debounces typing. Directory matches render independently of jobs and contact history. */
export function useCustomerSearch(query: string, options: { jobs?: boolean; limit?: number; delay?: number; lastContact?: boolean } = {}) {
  const q = normalizeQuery(query);
  const [result, setResult] = useState<{ q: string; customers: CustomerSearchResult | null; error: SalesApiError | null }>({
    q: "", customers: null, error: null,
  });
  const [jobResult, setJobResult] = useState<{ q: string; jobs: JobView[] }>({ q: "", jobs: [] });
  const [retry, setRetry] = useState(0);
  const withJobs = (options.jobs ?? false) && isJobQuery(q);
  const limit = options.limit ?? 40;
  const delay = options.delay ?? 250;
  const lastContact = options.lastContact ?? false;

  useEffect(() => {
    if (!q) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(() => {
      void searchCustomers(q, { limit, signal }).then(
        (customers) => {
          if (signal.aborted) return;
          setResult({ q, customers, error: null });
          if (lastContact) {
            void enrichCustomerContacts(customers, q, signal).then((enriched) => {
              if (!signal.aborted) setResult({ q, customers: enriched, error: null });
            }).catch(() => undefined);
          }
        },
        (reason: unknown) => {
          if (signal.aborted || isAbortError(reason)) return;
          setResult({ q, customers: null, error: reason instanceof SalesApiError ? reason : new SalesApiError(0, "REQUEST_FAILED") });
        },
      );
      if (withJobs) {
        void searchJobs(q, { signal }).catch(() => [] as JobView[]).then((jobs) => {
          if (!signal.aborted) setJobResult({ q, jobs });
        });
      }
    }, delay);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, withJobs, limit, delay, lastContact, retry]);

  const current = q && result.q === q ? result : null;
  const jobs = withJobs && jobResult.q === q ? jobResult.jobs : [];
  return {
    q,
    customers: current?.customers ?? null,
    jobs,
    searching: Boolean(q && (!current || (!current.error && withJobs && jobResult.q !== q))),
    error: current?.error ?? null,
    hasResultFor: Boolean(current?.customers),
    retry: () => {
      setResult({ q: "", customers: null, error: null });
      setJobResult({ q: "", jobs: [] });
      setRetry((value) => value + 1);
    },
  };
}
