"use client";

import { useEffect, useSyncExternalStore } from "react";
import { salesFetch, SalesApiError } from "@/lib/sales/fetcher";
import { ROLE_LINES } from "@/lib/sales/labels";
import { noteSalesManager } from "@/lib/nav/prefetch-routes";
import { onClientCacheClear } from "@/lib/client-cache/store";

/** Shape of GET /api/sales/auth/session (contract §2). */
export type SalesSessionUser = {
  id: string;
  email: string;
  full_name: string;
  phone: string | null;
  is_active: boolean;
  is_admin: boolean;
  roles: ("sales_rep" | "sales_manager" | "sales_admin")[];
  scopes: SalesScopeName[];
  session_version?: number;
  portal_role?: string;
};

export type SalesScopeName =
  | "sales_activity_write"
  | "sales_personal_view"
  | "sales_team_view"
  | "sales_export"
  | "sales_ai_query"
  | "sales_client_manage";

export type SalesSession = {
  user: SalesSessionUser | null;
  scopes: SalesScopeName[];
  loading: boolean;
  error: SalesApiError | null;
  isManager: boolean;
  canExport: boolean;
  canWrite: boolean;
  canManageClients: boolean;
  canAskAi: boolean;
  /** "נציג/ת מכירות" · "מנהל/ת מכירות" · "מנהל/ת מערכת". */
  roleLine: string;
  reload: () => void;
};

type Snapshot = { user: SalesSessionUser | null; loading: boolean; error: SalesApiError | null };

let snapshot: Snapshot = { user: null, loading: true, error: null };
let inFlight: Promise<void> | null = null;
let loaded = false;
const listeners = new Set<() => void>();
const SERVER_SNAPSHOT: Snapshot = { user: null, loading: true, error: null };

function emit(next: Snapshot) {
  snapshot = next;
  listeners.forEach((listener) => listener());
}

function load(force = false) {
  if (inFlight || (loaded && !force)) return;
  if (force) emit({ ...snapshot, loading: true });
  const request = salesFetch<{ user: SalesSessionUser }>("/api/sales/auth/session")
    .then((data) => {
      if (inFlight !== request) return;
      emit({ user: data.user, loading: false, error: null });
      noteSalesManager(Boolean(data.user?.scopes?.includes("sales_team_view")));
    })
    .catch((error: unknown) => {
      if (inFlight !== request) return;
      emit({
        user: snapshot.user,
        loading: false,
        error: error instanceof SalesApiError ? error : new SalesApiError(0, "REQUEST_FAILED"),
      });
    })
    .finally(() => {
      if (inFlight !== request) return;
      loaded = true;
      inFlight = null;
    });
  inFlight = request;
}

// Sign-out or another user in this tab (lib/client-cache): forget the sales user too.
onClientCacheClear(() => {
  loaded = false;
  inFlight = null;
  emit({ user: null, loading: true, error: null });
  // Screens still mounted ask again, now for the new user.
  if (listeners.size) load();
});

/** Start the sales session request early (a /sales page opening, before the portal session check returns). */
export const preloadSalesSession = () => load();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function roleLineFor(user: Pick<SalesSessionUser, "roles"> | null) {
  if (!user) return "";
  if (user.roles.includes("sales_admin")) return ROLE_LINES.sales_admin;
  if (user.roles.includes("sales_manager")) return ROLE_LINES.sales_manager;
  return ROLE_LINES.sales_rep;
}

/** Current sales user and capabilities, fetched once per tab and shared by every component. */
export function useSalesSession(): SalesSession {
  const current = useSyncExternalStore(subscribe, () => snapshot, () => SERVER_SNAPSHOT);
  useEffect(() => load(), []);
  const scopes = current.user?.scopes ?? [];
  const has = (scope: SalesScopeName) => scopes.includes(scope);
  return {
    user: current.user,
    scopes,
    loading: current.loading,
    error: current.error,
    isManager: has("sales_team_view"),
    canExport: has("sales_export"),
    canWrite: has("sales_activity_write"),
    canManageClients: has("sales_client_manage"),
    canAskAi: has("sales_ai_query"),
    roleLine: roleLineFor(current.user),
    reload: () => load(true),
  };
}
