import { canAccessHrRole } from "./hr-access";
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
      : "/sales/dashboard";
}
export function canOpenPage(role: PortalRole, path: string) {
  if (path === "/account") return true;
  if (path === "/account/memory") return true; // AI memory (p6): every role has its own memory
  if (path === "/purchasing") return role === "admin" || role === "purchasing";
  if (path === "/sales" || path.startsWith("/sales/"))
    return role === "admin" || role === "sales";
  if (path === "/admin/hr" || path.startsWith("/admin/hr/"))
    return canAccessHrRole(role);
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
      url.searchParams.get("view") === "procurement" ||
      url.searchParams.get("view") === "procurement-check"
    );
  if (request.method === "POST" && url.pathname === "/api/admin/ai/chat")
    return true;
  // Import files / landed cost: the only purchasing WRITE (audited in save_import_file).
  if (url.pathname === "/api/admin/imports")
    return request.method === "GET" || request.method === "POST";
  if (url.pathname === "/api/admin/paper") return request.method === "GET";
  return (
    request.method === "GET" &&
    /^\/api\/admin\/ai\/(sessions(?:\/[0-9a-f-]+)?|saved-questions|tables\/[0-9a-f-]+)$/.test(
      url.pathname,
    )
  );
}
export const PURCHASING_AI_TOOLS = new Set([
  "get_procurement_analysis",
  "query_analytics",
  "get_procurement_data_check",
  "get_landed_costs",
  "get_paper_analysis",
  "build_purchase_table",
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
