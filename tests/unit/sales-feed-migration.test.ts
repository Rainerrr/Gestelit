import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Contract of the sales-feed disk-IO migration (Dec 2026). The data proof (same rows and order as the old views for
 * every feed / client-list parameter combination) is scripts/perf/disk-io/equivalence.sql on a local copy.
 */
const sql = readFileSync(path.join(__dirname, "../../supabase/migrations/20261214100000_sales_feed_profile_once.sql"), "utf8");
const section = (from: string, to: string) => sql.slice(sql.indexOf(from), sql.indexOf(to, sql.indexOf(from) + from.length));

describe("sales feed migration", () => {
  it("keeps the four views the app and the AI query read, by name", () => {
    for (const view of ["mart_sales_client_profile", "mart_sales_client_touch_history", "mart_sales_activity_scoped", "mart_sales_client_activity_scoped"]) {
      expect(sql).toContain(`CREATE OR REPLACE VIEW public.${view} AS`);
      expect(sql).not.toMatch(new RegExp(`DROP VIEW[^;]*${view}`));
    }
  });

  it("keeps the new functions and the helper view private to the service role", () => {
    for (const fn of ["sales_client_profile_rows()", "sales_client_activity_rows()"]) {
      expect(sql).toContain(`REVOKE ALL ON FUNCTION public.${fn} FROM PUBLIC, anon, authenticated;`);
      expect(sql).toContain(`GRANT EXECUTE ON FUNCTION public.${fn} TO service_role;`);
    }
    expect(sql).toContain("REVOKE ALL ON public.mart_sales_activity_client_ref FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain("GRANT SELECT ON public.mart_sales_activity_client_ref TO service_role;");
    expect(sql).not.toMatch(/GRANT [^;]* TO (anon|authenticated|PUBLIC)/i);
  });

  it("computes the profile with function-local work_mem and never a per-activity LATERAL scan of the directory", () => {
    expect(sql.match(/SET work_mem = '32MB'/g)).toHaveLength(2);
    expect(sql).not.toMatch(/JOIN LATERAL/i);
    expect(sql).toContain("SET LOCAL lock_timeout = '5s'");
    expect(sql).toMatch(/COMMIT;\s*NOTIFY pgrst, 'reload schema';/);
  });

  it("joins the profile once per feed row, through a unique, LEFT-preserving join", () => {
    const feed = section("CREATE OR REPLACE VIEW public.mart_sales_activity_scoped AS", "-- 4. The client list");
    expect(feed.match(/mart_sales_client_profile/g)).toHaveLength(1);
    expect(feed).toContain("LEFT JOIN (SELECT DISTINCT ON (pr.client_ref) pr.* FROM public.mart_sales_client_profile pr ORDER BY pr.client_ref) p");
    expect(feed).not.toContain("sales_activity_logs");
    for (const column of ["account_manager_sales_user_id", "account_manager", "customer_group", "area", "dormancy_bucket"]) {
      expect(feed).toContain(`CASE WHEN p.client_ref IS NOT NULL THEN p.${column} END AS ${column},`);
    }
  });

  it("keeps the touch history's own directory choice (newest row) and the profile's (BINA index first)", () => {
    const touch = section("CREATE OR REPLACE VIEW public.mart_sales_activity_client_ref AS", "REVOKE ALL ON public.mart_sales_activity_client_ref");
    expect(touch).toContain("ORDER BY rows.canonical_client_ref, rows.updated_at DESC NULLS LAST");
    const profile = section("CREATE OR REPLACE FUNCTION public.sales_client_profile_rows()", "REVOKE ALL ON FUNCTION public.sales_client_profile_rows()");
    expect(profile).toContain("ORDER BY canonical_client_ref, source_priority, updated_at DESC NULLS LAST");
  });
});
