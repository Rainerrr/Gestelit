import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/** Contract of the disk-IO migration (Dec 2026); the data proofs are scripts/perf/disk-io/*.sql on a local copy. */
const sql = readFileSync(path.join(__dirname, "../../supabase/migrations/20261213100000_disk_io_budget.sql"), "utf8");

describe("disk IO migration", () => {
  it("keeps the procurement refresh name and JSON keys, but no longer rebuilds the whole set", () => {
    const refresh = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION public.refresh_procurement_invoice_lines()"));
    for (const key of ["'rows'", "'refreshedAt'", "'durationMs'", "'paperCatalogAdded'", "'paperCatalogError'"]) expect(refresh).toContain(key);
    expect(sql).not.toMatch(/REFRESH MATERIALIZED VIEW/);
    expect(sql).toContain("pg_matviews WHERE schemaname = 'public' AND matviewname = 'mart_procurement_invoice_lines_mat'");
    for (const event of ["INSERT", "UPDATE", "DELETE", "TRUNCATE"]) {
      expect(sql).toContain(`AFTER ${event} ON public.bina_heshsapaknigrar`);
      expect(sql).toContain(`AFTER ${event} ON public.bina_heshsapakrashi`);
    }
  });

  it("keeps the stored lines and the new functions private to the service role", () => {
    expect(sql).toContain("REVOKE ALL ON public.mart_procurement_invoice_lines_mat FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain("GRANT SELECT ON public.mart_procurement_invoice_lines_mat TO service_role;");
    expect(sql).toContain("REVOKE ALL ON public.procurement_invoice_lines_queue FROM PUBLIC, anon, authenticated;");
    for (const fn of ["refresh_procurement_invoice_lines()", "rebuild_procurement_invoice_lines()", "prune_bina_sync_history(integer, integer)"]) {
      expect(sql).toContain(`REVOKE ALL ON FUNCTION public.${fn} FROM PUBLIC, anon, authenticated;`);
      expect(sql).toContain(`GRANT EXECUTE ON FUNCTION public.${fn} TO service_role;`);
    }
    expect(sql).toMatch(/NOTIFY pgrst, 'reload schema';/);
  });

  it("reads the data check from the stored lines, never the live JSONB join", () => {
    const check = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION public.get_procurement_data_check"), sql.indexOf("-- 5. Function-local work_mem"));
    expect(check).not.toMatch(/public\.mart_procurement_invoice_lines(?!_mat)/);
    expect(check).toContain("SET work_mem TO '32MB'");
  });

  it("keeps each source table's latest run when pruning sync history", () => {
    expect(sql).toMatch(/NOT EXISTS \(SELECT 1 FROM keep k WHERE k\.run_id = r\.id\)/);
    expect(sql).toContain("GREATEST(COALESCE(p_keep_days, 30), 7)");
  });
});
