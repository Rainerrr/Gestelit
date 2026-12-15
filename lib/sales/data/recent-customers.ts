"use client";

import { useMemo, useSyncExternalStore } from "react";
import { cacheOwner, onClientCacheClear } from "@/lib/client-cache/store";
import { useSalesResource } from "@/lib/sales/fetcher";
import { listActivities } from "@/lib/sales/data/activity";
import { listClientIndex } from "@/lib/sales/data/clients";
import type { Hit } from "@/lib/sales/data/search";

/**
 * Recent customers (spec §3.2): unique customers from my last 50 activities, merged with customers I opened
 * or reported on in this tab for this signed-in account (sessionStorage). No backend endpoint needed.
 */

function storageKey() {
  const scope = cacheOwner();
  return scope ? `gestelit:sales:recent-customers:${scope}` : null;
}
const MAX_STORED = 12;
const EVENT = "sales:recent-customers";

type Stored = Hit & { at: number };

let cachedStorageKey: string | null = null;
let cachedRaw: string | null | undefined;
let cachedList: Stored[] = [];

function readStored(): Stored[] {
  let raw: string | null = null;
  try {
    const key = storageKey();
    cachedStorageKey = key;
    raw = key ? window.sessionStorage.getItem(key) : null;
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
  const key = storageKey();
  if (!key) return;
  const next = [{ ...hit, at: Date.now() }, ...readStored().filter((item) => item.client_ref !== hit.client_ref)].slice(0, MAX_STORED);
  try {
    window.sessionStorage.setItem(key, JSON.stringify(next));
  } catch {
    // Storage blocked (private mode): recent chips still come from activities.
  }
  window.dispatchEvent(new Event(EVENT));
}

onClientCacheClear(() => {
  try {
    if (cachedStorageKey) window.sessionStorage.removeItem(cachedStorageKey);
  } catch {
    // Storage unavailable.
  }
  cachedStorageKey = null;
  cachedRaw = undefined;
  cachedList = [];
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVENT));
});

/** client_ref → client-index last_contact_at for the viewer's own customers (one request, up to 200 rows). */
const loadOwnLastContacts = (signal: AbortSignal) =>
  listClientIndex({ view: "mine", limit: 200, counts: false }, signal)
    .then((list) => new Map(list.rows.map((row) => [row.client_ref, row.last_contact_at ?? null] as const)));

/**
 * `lastContact`: fill `last_contact_at` from the client index (the same "קשר אחרון" that search results, the
 * customers list and the customer page show). Without it the hits carry no last contact: the newest activity
 * here also counts no-answer calls, so it is not the same figure and is never passed on as one.
 */
export function useRecentCustomers(limit = 6, options: { lastContact?: boolean; enabled?: boolean } = {}): { customers: Hit[]; loading: boolean } {
  const stored = useSyncExternalStore(subscribe, readStored, () => EMPTY);
  const enabled = options.enabled !== false;
  const activities = useSalesResource(
    enabled ? "recent-customers:mine:50" : null,
    (signal) => listActivities({ scope: "mine", pageSize: 50, summary: false }, signal),
    { freshMs: 30_000 },
  );
  const contacts = useSalesResource(enabled && options.lastContact ? "recent-customers:last-contact" : null, loadOwnLastContacts);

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
        at: Date.parse(row.at) || 0,
      });
    }
    const merged = new Map<string, Stored>();
    for (const item of [...stored, ...fromActivity]) {
      const existing = merged.get(item.client_ref);
      if (!existing || item.at > existing.at) merged.set(item.client_ref, existing ? { ...existing, ...item } : item);
    }
    const lastContacts = contacts.data;
    return [...merged.values()].sort((a, b) => b.at - a.at).slice(0, limit).map((item) => {
      const { at, last_contact_at: storedContact, ...hit } = item;
      void at;
      void storedContact;
      return lastContacts ? { ...hit, last_contact_at: lastContacts.get(hit.client_ref) ?? null } : hit;
    });
  }, [activities.data, contacts.data, stored, limit]);

  return { customers, loading: activities.loading && stored.length === 0 };
}
