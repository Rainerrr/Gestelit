import { canAccessHrRole } from "./hr-access";
import { configAllows } from "@/lib/nav/app-nav";
export const PORTAL_ROLES = ["admin", "purchasing", "sales"] as const;
export type PortalRole = (typeof PORTAL_ROLES)[number];
export const roleLabels: Record<PortalRole, string> = {
  admin: "מנהל מערכת",
  purchasing: "רכש",
  sales: "מכירות",
};
export function landingForRole(role: PortalRole) {
  return role === "admin"
    ? "/admin"
    : role === "purchasing"
      ? "/purchasing"
      : "/sales";
}
/**
 * Page access (admin UX spec §2.2): sales and HR keep their own gates; every other portal page is checked against
 * the nav config (lib/nav/app-nav.ts) and, when the config does not describe the path, the area default
 * (/admin/* admin only, /purchasing/* admin + purchasing).
 */
export function canOpenPage(role: PortalRole, path: string) {
  if (path === "/account" || path.startsWith("/account/")) return true; // incl. AI memory: every role has its own
  if (path === "/alerts") return true;
  if (path === "/sales" || path.startsWith("/sales/"))
    return role === "admin" || role === "sales";
  if (path === "/admin/hr" || path.startsWith("/admin/hr/"))
    return canAccessHrRole(role);
  const fromConfig = configAllows(role, path, { hr: canAccessHrRole(role) });
  if (fromConfig !== null) return fromConfig;
  if (path === "/purchasing" || path.startsWith("/purchasing/"))
    return role === "admin" || role === "purchasing";
  if (path === "/admin" || path.startsWith("/admin/")) return role === "admin";
  return false;
}
// Explicit allowlist: a purchasing user cannot use any general admin API.
export function canUseAdminApi(role: PortalRole, request: Request) {
  const hrPath = new URL(request.url).pathname;
  if (hrPath === "/api/admin/hr" || hrPath.startsWith("/api/admin/hr/"))
    return canAccessHrRole(role);
  if (role === "admin") return true;
  if (role !== "purchasing") return false;
  const url = new URL(request.url);
  if (request.method === "GET" && url.pathname === "/api/admin/operations")
    return (
      url.searchParams.get("view") === "paper-imports" || url.searchParams.get("view") === "purchase-alerts" || url.searchParams.get("view") === "import-register" ||
      url.searchParams.get("view") === "procurement" ||
      url.searchParams.get("view") === "procurement-check" ||
      // Read-only supplier capabilities for the suppliers drawer (spec §5.15); writes stay admin-only.
      url.searchParams.get("view") === "capabilities"
    );
  if (request.method === "POST" && url.pathname === "/api/admin/ai/chat")
    return true;
  // Import files / landed cost: the only purchasing WRITE (audited in save_import_file).
  if (url.pathname === "/api/admin/imports")
    return request.method === "GET" || request.method === "POST";
  if (url.pathname === "/api/admin/paper") return request.method === "GET";
  // Open invoices (חשבוניות פתוחות) and the BINA freshness chip: read-only.
  if (url.pathname === "/api/admin/bina/finance" || url.pathname === "/api/admin/bina/sync-status")
    return request.method === "GET";
  // Hila edits supplier role and origin (spec §5.15). Archive-first: no DELETE.
  if (url.pathname === "/api/admin/supplier-roles")
    return request.method === "GET" || request.method === "POST";
  // Owner-scoped saved questions (decision Q6, built by P7): the route must scope every write to the caller.
  if (url.pathname === "/api/admin/ai/saved-questions")
    return request.method === "GET" || request.method === "POST" || request.method === "DELETE";
  return (
    request.method === "GET" &&
    /^\/api\/admin\/ai\/(sessions(?:\/[0-9a-f-]+)?|saved-questions|tables\/[0-9a-f-]+)$/.test(
      url.pathname,
    )
  );
}
export const PURCHASING_AI_TOOLS = new Set([
  "get_procurement_analysis",
  "get_purchase_advisor",
  "query_analytics",
  "get_procurement_data_check",
  "get_landed_costs",
  "get_paper_analysis",
  "build_purchase_table",
  // Decision Q2: Hila sees estimated debt on חשבוניות פתוחות (she already GETs /api/admin/bina/finance).
  "get_open_debts",
]);
export function canUseAiTool(
  role: PortalRole,
  name: string,
  args: Record<string, unknown> = {},
) {
  if (role === "admin") return true;
  return (
    role === "purchasing" &&
    PURCHASING_AI_TOOLS.has(name) &&
    (name !== "query_analytics" || args.dataset === "purchasing")
  );
}
