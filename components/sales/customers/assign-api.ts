"use client";

/**
 * Customer assignment adapter (admin spec §5.22) over GET/POST /api/admin/sales-customers, which replaces the old
 * /admin/sales-customers card grid. Read: the directory filtered by owner ("unassigned" = no account manager),
 * 30 rows a page, plus the active sales users and the unassigned count. Write: one customer at a time with the
 * owner the viewer saw (`expectedOwner`), so a change made meanwhile comes back as a conflict, never overwritten.
 *
 * The route is admin-only today (lib/auth/portal-policy canUseAdminApi). A 401/403 is `AssignForbidden`: the page
 * then hides the view instead of showing an error, so the same code lights up for sales managers once the route
 * allows `sales_team_view` (spec: "Open to admin and sales_team_view").
 */

export type AssignUser = { id: string; full_name: string };

export type AssignableRow = {
  client_ref: string;
  name: string;
  code: number | null;
  /** The salesperson BINA names on the customer card (a hint for whom to assign). */
  source_rep: string | null;
  owner_id: string | null;
  owner_name: string | null;
  /** ILS invoices, last 12 months, when the route returns it (null = unavailable). */
  invoiced_12m: number | null;
  /** Last logged activity, when the route returns it. */
  last_activity_at: string | null;
};

export type AssignablePage = {
  rows: AssignableRow[];
  total: number;
  users: AssignUser[];
  /** Customers no rep can see until an owner is assigned; null when the count failed. */
  unassignedCount: number | null;
  /** Columns the route fills today (the directory has no revenue / activity yet: those columns stay hidden). */
  capabilities: { invoiced: boolean; lastActivity: boolean };
};

export const ASSIGN_PAGE_SIZE = 30;

export class AssignForbidden extends Error {
  constructor() {
    super("SALES_ASSIGN_FORBIDDEN");
  }
}

type Raw = Record<string, unknown>;
const str = (value: unknown) => (typeof value === "string" && value.trim() !== "" ? value : null);
const num = (value: unknown) => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

/** ILS total of a `invoiced_12m` value: a number, or the client-index [{currency,total_amount}] shape. */
function ilsTotal(value: unknown): number | null {
  if (typeof value === "number" || typeof value === "string") return num(value);
  if (!Array.isArray(value)) return null;
  const ils = (value as Raw[]).find((item) => (str(item.currency) ?? "ILS") === "ILS");
  return ils ? num(ils.total_amount ?? ils.amount) : 0;
}

export function toAssignableRow(row: Raw): AssignableRow {
  const code = num(row.customer_code);
  return {
    client_ref: str(row.client_ref) ?? (code !== null ? `bina:${code}` : ""),
    name: str(row.customer_name) ?? "—",
    code,
    source_rep: str(row.salesperson),
    owner_id: str(row.account_manager_sales_user_id),
    owner_name: str(row.account_manager_sales_user_id) ? str(row.account_manager) : null,
    invoiced_12m: "invoiced_12m" in row ? ilsTotal(row.invoiced_12m) : null,
    last_activity_at: str(row.last_activity_at) ?? str(row.last_contact_at),
  };
}

export async function listAssignable(
  params: { owner?: string | null; search?: string | null; offset?: number },
  signal?: AbortSignal,
): Promise<AssignablePage> {
  const query = new URLSearchParams();
  if (params.search?.trim()) query.set("search", params.search.trim());
  query.set("owner", params.owner ?? "unassigned");
  query.set("offset", String(Math.max(0, params.offset ?? 0)));
  const response = await fetch(`/api/admin/sales-customers?${query}`, { credentials: "include", cache: "no-store", signal });
  if (response.status === 401 || response.status === 403) throw new AssignForbidden();
  if (!response.ok) throw new Error("SALES_CUSTOMERS_FAILED");
  const json = (await response.json()) as { rows?: Raw[]; count?: number | null; users?: Raw[]; unassignedCount?: number | null };
  const raw = json.rows ?? [];
  return {
    rows: raw.map(toAssignableRow),
    total: num(json.count) ?? raw.length,
    users: (json.users ?? [])
      .map((user) => ({ id: str(user.id) ?? "", full_name: str(user.full_name) ?? "" }))
      .filter((user) => user.id && user.full_name),
    unassignedCount: json.unassignedCount === null || json.unassignedCount === undefined ? null : num(json.unassignedCount),
    capabilities: {
      invoiced: raw.some((row) => "invoiced_12m" in row),
      lastActivity: raw.some((row) => "last_activity_at" in row || "last_contact_at" in row),
    },
  };
}

/** Every row of the current filter, page by page (for the Excel export). */
export async function listAllAssignable(
  params: { owner?: string | null; search?: string | null },
  onProgress?: (loaded: number, total: number) => void,
): Promise<AssignableRow[]> {
  const rows: AssignableRow[] = [];
  let total = Infinity;
  for (let offset = 0; offset < total && offset < 5000; offset += ASSIGN_PAGE_SIZE) {
    const page = await listAssignable({ ...params, offset });
    total = page.total;
    rows.push(...page.rows);
    onProgress?.(rows.length, total);
    if (page.rows.length === 0) break;
  }
  return rows;
}

export type AssignResult = "ok" | "conflict" | "failed";

export async function assignCustomer(input: { clientRef: string; salesUserId: string; expectedOwner: string | null }): Promise<AssignResult> {
  try {
    const response = await fetch("/api/admin/sales-customers", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientRef: input.clientRef, salesUserId: input.salesUserId, expectedOwner: input.expectedOwner }),
    });
    if (response.ok) return "ok";
    return response.status === 409 ? "conflict" : "failed";
  } catch {
    return "failed";
  }
}

/** Assigns several customers, four at a time. */
export async function assignMany(
  items: { clientRef: string; expectedOwner: string | null }[],
  salesUserId: string,
  onProgress?: (done: number) => void,
) {
  const results: Record<AssignResult, number> = { ok: 0, conflict: 0, failed: 0 };
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      const result = await assignCustomer({ ...item, salesUserId });
      results[result] += 1;
      done += 1;
      onProgress?.(done);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, items.length) }, worker));
  return results;
}
