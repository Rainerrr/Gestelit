export type SalesViewScope = "personal" | "team";

/**
 * Resolve the data scope for a sales request.
 * - A user without team permission is always personal, whatever they ask for.
 * - A manager (team permission) defaults to the whole team and may narrow to personal.
 */
export function resolveSalesScope(requested: unknown, canViewTeam: boolean): SalesViewScope {
  if (!canViewTeam) return "personal";
  return requested === "personal" ? "personal" : "team";
}
