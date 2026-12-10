"use client";

import { useEffect, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import type { NavKey } from "@/lib/nav/app-nav";

/**
 * The ✦ dock screen-context contract (admin spec §4.3). Every page publishes intentional context through
 * PageHeader (`screen`, filters, counts) and DataTable (`screenContext`) props; nothing is scraped from the DOM and
 * no credentials are ever published. lib/ai/screen-context.ts (P7) sanitises and size-caps it on the way out.
 */

export type ScreenSelection = { type: "job" | "customer" | "supplier" | "invoice" | "worker" | "session"; id: string; label: string };

/** Table kinds (spec §4.6). P7 owns the registry in lib/ai/tables/registry.ts; this is the client-side name list. */
export type TableKind =
  | "purchase_lines" | "purchase_summary" | "jobs" | "work_orders_risk" | "release_candidates" | "sessions"
  | "floor_reports" | "open_debts" | "debt_aging" | "sales_invoices" | "sales_activity" | "deliveries" | "supplier_summary"
  | "landed_costs" | "labour_day" | "labour_job_cost" | "analytics";

export type TableContext = {
  kind: TableKind | string;
  params: Record<string, unknown>;
  rowCount: number;
  selection?: ScreenSelection[];
};

export type ScreenContext = {
  screen: NavKey | string;
  title: string;
  tab?: string;
  /** The URL filters, with Hebrew labels where the page has them: { "סטטוס": "באיחור" }. */
  filters: Record<string, string>;
  /** Live counts for chips and nudges: { late: 3, dueToday: 2, rows: 18, missingUnit: 4 }. */
  counts: Record<string, number>;
  table?: TableContext;
  selection?: ScreenSelection[];
  freshness?: string;
  /**
   * Deterministic lists the dock shows without a model call (e.g. היום "מה השתנה מאתמול": ≤5 linked lines), keyed
   * by the registry chip's `digest`. Client-only: lib/ai/screen-context.ts does not send it to the server.
   */
  digests?: Record<string, ScreenDigest>;
};

export type ScreenDigest = { title: string; lines: Array<{ key?: string; text: string; href?: string; tone?: "late" | "due" }> };

type Entry = { pathname: string; context: Partial<ScreenContext> & Record<string, unknown> };

/* ---------- A tiny external store: the dock subscribes, pages publish ---------- */

type TableEntry = { pathname: string; table: TableContext };
let pageEntry: Entry | null = null;
let tableEntry: TableEntry | null = null;
let snapshot: { page: Entry | null; table: TableEntry | null } = { page: null, table: null };
const listeners = new Set<() => void>();

const emit = () => {
  snapshot = { page: pageEntry, table: tableEntry };
  listeners.forEach((listener) => listener());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const currentPath = () => (typeof window === "undefined" ? "" : window.location.pathname);

/**
 * Publish this page's context (legacy free-form keys are still accepted, e.g. { screen, activeTab, search }).
 * Called once per page, normally through PageHeader.
 */
export function useAssistantScreenContext(context: Partial<ScreenContext> & Record<string, unknown>) {
  const pathname = usePathname();
  const serialized = JSON.stringify(context);
  useEffect(() => {
    const entry: Entry = { pathname, context: JSON.parse(serialized) as Entry["context"] };
    pageEntry = entry;
    emit();
    return () => {
      if (pageEntry === entry) {
        pageEntry = null;
        emit();
      }
    };
  }, [pathname, serialized]);
}

/** DataTable publishes its table (kind, params, rowCount, selection). Returns the cleanup. */
export function publishTableContext(table: TableContext) {
  const entry: TableEntry = { pathname: currentPath(), table };
  tableEntry = entry;
  emit();
  return () => {
    if (tableEntry === entry) {
      tableEntry = null;
      emit();
    }
  };
}

/** The merged context for a pathname (page context + the published table). Empty object when nothing matches. */
export function getAssistantScreenContext(pathname: string): Partial<ScreenContext> & Record<string, unknown> {
  const page = snapshot.page?.pathname === pathname ? snapshot.page.context : {};
  const table = snapshot.table?.pathname === pathname ? snapshot.table.table : null;
  if (!table) return page;
  return { ...page, table, selection: page.selection ?? (table.selection?.length ? table.selection : undefined) };
}

/** Reactive version for the dock header ("עבודות · באיחור · 3"). */
export function useCurrentScreenContext(pathname: string) {
  useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
  return getAssistantScreenContext(pathname);
}
