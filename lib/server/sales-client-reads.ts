import type { requireSalesScope } from "@/lib/auth/sales-session";
import { fetchSalesJobs } from "@/lib/data/sales-jobs";
import { normalizeSalesInteger } from "@/lib/data/sales-log-utils";
import { fetchSalesClientProfile } from "@/lib/data/sales-log";
import { fetchSalesQuotesForUser } from "@/lib/data/sales-quotes";
import { resolveSalesScope } from "@/lib/sales/scope";
import { cachedAppRead, searchParamsKey } from "./app-cache";

/**
 * The customer page's reads (profile, jobs, quotes), cached per viewer and parameters (lib/server/app-cache.ts) and
 * shared by their routes and the warm-up below, so both build the same keys (perf, Dec 2026). Every app write drops
 * them (an activity, a quote, an assignment): the writer sees it on the next read. The route checks the scope first.
 */
type SalesUser = Awaited<ReturnType<typeof requireSalesScope>>;

export function readSalesClientProfile(user: SalesUser, clientRef: string, params: URLSearchParams) {
  return cachedAppRead("sales-client", { u: user.id, admin: user.is_admin, ref: clientRef, q: searchParamsKey(params) }, () => fetchSalesClientProfile({
    clientRef,
    salesUserId: user.id,
    canViewTeam: user.is_admin,
    limit: Number(params.get("limit") ?? 30),
    offset: Number(params.get("offset") ?? 0),
  }));
}

export async function readSalesJobs(user: SalesUser, params: URLSearchParams) {
  const canViewTeam = user.scopes.includes("sales_team_view");
  const scope = resolveSalesScope(params.get("scope"), canViewTeam);
  // Floor state changes without an app write in the sales domain, so it is reloaded after a minute (served once more
  // while the reload runs, never past 5 min).
  const result = await cachedAppRead("sales-jobs", { u: user.id, team: scope === "team", q: searchParamsKey(params) }, () => fetchSalesJobs({
    salesUserId: user.id,
    canViewTeam: scope === "team",
    q: params.get("q"),
    customerCode: normalizeSalesInteger(params.get("customerCode")),
    openOnly: params.get("open") !== "0",
    limit: Number(params.get("limit") ?? 50),
  }), { freshMs: 60_000, maxStaleMs: 5 * 60_000 });
  return { ...result, scope, canViewTeam };
}

export function readSalesQuotes(user: SalesUser, params: URLSearchParams) {
  const clientRef = params.get("clientRef");
  return cachedAppRead("sales-quotes", { u: user.id, q: searchParamsKey(params) }, () => fetchSalesQuotesForUser({
    salesUserId: user.id,
    clientRef: clientRef && clientRef.length <= 100 ? clientRef : null,
    canViewTeam: user.scopes.includes("sales_team_view"),
  }));
}

/**
 * The customer page asks for the jobs and quotes of a client only after the profile says "full" access. Start both in
 * the background as the profile is answered, with the exact parameters the page sends (lib/sales/data/jobs.ts
 * listJobs, lib/sales/data/quotes.ts listQuotes), so they are ready when the page asks. Only for the page's first
 * history page (not the one-row previews of search), and only what the page itself would read.
 */
export function warmSalesClientPage(user: SalesUser, clientRef: string, profile: { access: string; client: { customer_code: number | null } }) {
  if (profile.access !== "full") return;
  const code = profile.client.customer_code;
  const swallow = () => undefined;
  if (code !== null && code !== undefined) readSalesJobs(user, new URLSearchParams({ customerCode: String(code), limit: "50" })).catch(swallow);
  readSalesQuotes(user, new URLSearchParams({ clientRef })).catch(swallow);
}
