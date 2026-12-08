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
  if (path === "/purchasing") return role === "admin" || role === "purchasing";
  if (path === "/sales" || path.startsWith("/sales/"))
    return role === "admin" || role === "sales";
  if (path === "/admin" || path.startsWith("/admin/")) return role === "admin";
  return false;
}
// Explicit allowlist: a purchasing user cannot use any general admin API.
export function canUseAdminApi(role: PortalRole, request: Request) {
  if (role === "admin") return true;
  if (role !== "purchasing") return false;
  const url = new URL(request.url);
  if (request.method === "GET" && url.pathname === "/api/admin/operations")
    return url.searchParams.get("view") === "procurement";
  if (request.method === "POST" && url.pathname === "/api/admin/ai/chat")
    return true;
  // Import files / landed cost: the only purchasing WRITE (audited in save_import_file).
  if (url.pathname === "/api/admin/imports")
    return request.method === "GET" || request.method === "POST";
  if (url.pathname === "/api/admin/paper") return request.method === "GET";
  return (
    request.method === "GET" &&
    /^\/api\/admin\/ai\/(sessions(?:\/[0-9a-f-]+)?|saved-questions)$/.test(
      url.pathname,
    )
  );
}
export const PURCHASING_AI_TOOLS = new Set([
  "get_procurement_analysis",
  "query_analytics",
  "get_landed_costs",
  "get_paper_analysis",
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
