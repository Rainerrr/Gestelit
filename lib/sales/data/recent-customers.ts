"use client";

import { useMemo, useSyncExternalStore } from "react";
import { SALES_INVALIDATE_EVENT, useSalesResource } from "@/lib/sales/fetcher";
import { listActivities, type ActivityList } from "@/lib/sales/data/activity";
import type { Hit } from "@/lib/sales/data/search";

/**
 * Recent customers (spec §3.2): unique customers from my last 50 activities, merged with customers I opened
 * or reported on in this browser (localStorage, try/catch). No backend endpoint needed.
 */

const STORAGE_KEY = "gestelit:sales:recent-customers";
const MAX_STORED = 12;
const EVENT = "sales:recent-customers";

type Stored = Hit & { at: number };

let cachedRaw: string | null | undefined;
let cachedList: Stored[] = [];

function readStored(): Stored[] {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    raw = null;
  }
  if (raw === cachedRaw) return cachedList;
  cachedRaw = raw;
  try {
    const parsed = raw ? (JSON.parse(raw) as Stored[]) : [];
    cachedList = Array.isArray(parsed) ? parsed.filter((item) => item && typeof item.client_ref === "string") : [];
  } catch {
    cachedList = [];
  }
  return cachedList;
}

const EMPTY: Stored[] = [];
const subscribe = (listener: () => void) => {
  window.addEventListener(EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(EVENT, listener);
    window.removeEventListener("storage", listener);
  };
};

/** Call when a customer is opened or reported on; it moves to the front of the recent chips. */
export function rememberRecentCustomer(hit: Hit) {
  if (typeof window === "undefined" || !hit.client_ref) return;
  const next = [{ ...hit, at: Date.now() }, ...readStored().filter((item) => item.client_ref !== hit.client_ref)].slice(0, MAX_STORED);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage blocked (private mode): recent chips still come from activities.
  }
  window.dispatchEvent(new Event(EVENT));
}

/* Chips, the combobox and the search overlay mount together: share one request for 30s. */
const SHARE_MS = 30_000;
let shared: { at: number; promise: Promise<ActivityList> } | null = null;
if (typeof window !== "undefined") window.addEventListener(SALES_INVALIDATE_EVENT, () => { shared = null; });

function loadRecentActivities(): Promise<ActivityList> {
  if (shared && Date.now() - shared.at < SHARE_MS) return shared.promise;
  const promise = listActivities({ scope: "mine", pageSize: 50, summary: false });
  shared = { at: Date.now(), promise };
  promise.catch(() => {
    if (shared?.promise === promise) shared = null;
  });
  return promise;
}

export function useRecentCustomers(limit = 6): { customers: Hit[]; loading: boolean } {
  const stored = useSyncExternalStore(subscribe, readStored, () => EMPTY);
  const activities = useSalesResource("recent-customers:mine:50", () => loadRecentActivities());

  const customers = useMemo(() => {
    const fromActivity: Stored[] = [];
    const seen = new Set<string>();
    for (const row of activities.data?.rows ?? []) {
      if (!row.clientRef || seen.has(row.clientRef) || row.clientRef.startsWith("name:")) continue;
      seen.add(row.clientRef);
      fromActivity.push({
        client_ref: row.clientRef,
        name: row.customerName,
        code: row.customerCode,
        local_client_id: row.localClientId,
        group: row.customerGroup,
        owner_id: row.ownerId,
        owner_name: row.ownerName,
        is_mine: row.isOwnCustomer ?? false,
        last_contact_at: row.at,
        at: Date.parse(row.at) || 0,
      });
    }
    const merged = new Map<string, Stored>();
    for (const item of [...stored, ...fromActivity]) {
      const existing = merged.get(item.client_ref);
      if (!existing || item.at > existing.at) merged.set(item.client_ref, existing ? { ...existing, ...item } : item);
    }
    return [...merged.values()].sort((a, b) => b.at - a.at).slice(0, limit).map((item) => {
      const { at, ...hit } = item;
      void at;
      return hit;
    });
  }, [activities.data, stored, limit]);

  return { customers, loading: activities.loading && stored.length === 0 };
}
