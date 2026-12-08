import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  BINA_CLOSED_STATUS_ALTERNATION,
  BINA_CLOSED_STATUS_SQL_PATTERN,
  binaClosedStateLabel,
  classifyBinaWorkOrderStatus,
  formatBinaStatusText,
  isBinaWorkOrderClosed,
  workOrderLinkLabel,
} from "@/lib/bina/work-order-state";

type RecordedQuery = { table: string; or: string[] };
const { from, queries } = vi.hoisted(() => ({ from: vi.fn(), queries: [] as RecordedQuery[] }));
vi.mock("@/lib/supabase/client", () => ({ createServiceSupabase: () => ({ from }) }));
vi.mock("@/lib/data/jobs", () => ({}));
vi.mock("@/lib/data/job-items", () => ({}));
import { fetchBinaWorkOrders } from "@/lib/data/bina";

const MIGRATION = path.resolve(__dirname, "../../supabase/migrations/20261123211500_operational_manufacturing_scope.sql");

/** Every `status_text ... !~* '<pattern>'` the operational SQL uses. */
const sqlPatterns = () =>
  Array.from(readFileSync(MIGRATION, "utf8").matchAll(/status_text, ''\) !~\* '([^']+)'/g)).map((match) => match[1]);

describe("BINA work-order state helper (P1a)", () => {
  it("uses exactly the regex of the operational SQL lists (:25 and :548)", () => {
    const patterns = sqlPatterns();
    expect(patterns.length).toBeGreaterThanOrEqual(2);
    for (const pattern of patterns) expect(pattern).toBe(BINA_CLOSED_STATUS_SQL_PATTERN);
    expect(BINA_CLOSED_STATUS_SQL_PATTERN).toBe(`(${BINA_CLOSED_STATUS_ALTERNATION})`);
  });

  it.each([
    ["16 . נשלח", "shipped", true],
    ["16 . נשלחה", "shipped", true],
    ["17 . מבוטלת", "cancelled", true],
    ["בוטלה", "cancelled", true],
    ["18 . הושלם", "closed", true],
    ["סגורה", "closed", true],
    ["Shipped", "shipped", true],
    ["CANCELLED", "cancelled", true],
    ["12 . כריכה", "open", false],
    ["3 . אין קבצים", "open", false],
    ["", "open", false],
    [null, "open", false],
  ])("classifies %j as %s", (status, state, closed) => {
    expect(classifyBinaWorkOrderStatus(status)).toBe(state);
    expect(isBinaWorkOrderClosed(status)).toBe(closed);
  });

  it("agrees with the SQL regex on every fixture (POSIX ~* vs JS /i)", () => {
    const sql = new RegExp(sqlPatterns()[0], "i");
    for (const status of ["16 . נשלח", "17 . מבוטלת", "12 . כריכה", "הושלמה", "sent to client", "1 . חדש", "Complete"]) {
      expect(isBinaWorkOrderClosed(status)).toBe(sql.test(status));
    }
  });

  it("never labels a shipped or cancelled PKA as not yet opened", () => {
    expect(workOrderLinkLabel("not_imported", "16 . נשלח")).toBe("נשלח ב-BINA");
    expect(workOrderLinkLabel("not_imported", "17 . מבוטלת")).toBe("בוטל ב-BINA");
    expect(workOrderLinkLabel("not_imported", "18 . הושלם")).toBe("נסגר ב-BINA");
    expect(workOrderLinkLabel("not_imported", "12 . כריכה")).toBe("טרם נפתחה עבודה");
    expect(workOrderLinkLabel("linked", "16 . נשלח")).toBe("מקושר");
    expect(workOrderLinkLabel("quantity_mismatch", null)).toBe("פער כמות");
    expect(binaClosedStateLabel("12 . כריכה")).toBeNull();
  });

  it("formats BINA's numbered stage for display", () => {
    expect(formatBinaStatusText("12 . כריכה")).toBe("12 · כריכה");
    expect(formatBinaStatusText("  16 .  נשלח ")).toBe("16 · נשלח");
    expect(formatBinaStatusText(null)).toBe("לא ידוע");
  });
});

describe("search tab defaults to open PKAs", () => {
  beforeEach(() => {
    queries.length = 0;
    from.mockImplementation((table: string) => {
      const q: RecordedQuery = { table, or: [] };
      const chain: Record<string, unknown> = {};
      for (const name of ["select", "order", "range", "gte", "eq"]) chain[name] = () => chain;
      chain.or = (filter: string) => { q.or.push(filter); return chain; };
      chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [], count: 0, error: null }).then(resolve);
      queries.push(q);
      return chain;
    });
  });

  it("filters shipped/cancelled server-side with the shared regex, keeping rows without status", async () => {
    await fetchBinaWorkOrders({ openOnly: true, search: "בימה" });
    expect(queries[0].or).toContain(`status_text.is.null,status_text.not.imatch.${BINA_CLOSED_STATUS_ALTERNATION}`);
    // The free-text search is a separate OR group, ANDed with the open filter.
    expect(queries[0].or.some((filter) => filter.startsWith("customer_name.ilike."))).toBe(true);
  });

  it("lists everything when the toggle asks for closed PKAs too", async () => {
    await fetchBinaWorkOrders({ openOnly: false });
    expect(queries[0].or).toEqual([]);
  });

  it("the PostgREST value needs no quoting (no commas, quotes or parentheses)", () => {
    expect(BINA_CLOSED_STATUS_ALTERNATION).not.toMatch(/[,()"]/);
  });
});
