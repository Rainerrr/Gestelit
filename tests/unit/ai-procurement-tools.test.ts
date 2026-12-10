import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ analysis: vi.fn(), check: vi.fn(), query: vi.fn() }));
vi.mock("@/lib/data/bina", () => ({}));
vi.mock("@/lib/data/sales-log", () => ({}));
vi.mock("@/lib/ai/semantic-catalog", () => ({}));
vi.mock("@/lib/ai/query/execute", () => ({ runAnalyticsQuery: mocks.query }));
vi.mock("@/lib/data/operations", async (original) => ({
  ...(await original<typeof import("@/lib/data/operations")>()),
  fetchProcurementAnalysis: mocks.analysis,
  fetchProcurementDataCheck: mocks.check,
}));
import { aiToolDefinitions, runAiTool } from "@/lib/ai/tools/bina-tools";
import { aiToolExtensions } from "@/lib/ai/tools/registry";
import { canUseAdminApi, canUseAiTool, PURCHASING_AI_TOOLS } from "@/lib/auth/portal-policy";

const range = { from: "2026-01-01", to: "2026-12-09", source: "default_to", label: "1 בינואר 2026 עד 9 בדצמבר 2026", note: "תאריך הסיום הוא ברירת מחדל (היום)" };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.analysis.mockResolvedValue({ sourceRows: 6, invoiceCount: 3, quarters: [], items: [{ item_code: "L", invoice_count: 3, line_count: 6 }], itemSuppliers: [], suppliers: [], forecast: [], quartersTruncated: false, forecastTruncated: false, freshness: "2026-12-09T08:16:00Z", range });
});

describe("procurement AI tools", () => {
  it("passes the requested year-to-date range, item search and filters to the analysis", async () => {
    const result = await runAiTool("get_procurement_analysis", { from: "2026-01-01", search: "למינציה מט", supplier_code: 990001, supplier_role: "subcontractor" });
    expect(mocks.analysis).toHaveBeenCalledWith({ from: "2026-01-01", to: undefined, search: "למינציה מט", supplierCode: 990001, supplierRole: "subcontractor" });
    expect(result.data).toMatchObject({ grainLabel: "חשבונית ספק", invoiceCount: 3, range: { label: "1 בינואר 2026 עד 9 בדצמבר 2026" }, items: [{ invoice_count: 3, line_count: 6 }] });
    expect(result.rowCount).toBe(6);
  });
  it("rejects an unknown role filter as a validation error, not zero rows", async () => {
    const result = await runAiTool("get_procurement_analysis", { supplier_role: "rolls" });
    expect(result.data).toMatchObject({ error: "INVALID_SUPPLIER_ROLE_FILTER" });
    expect(mocks.analysis).not.toHaveBeenCalled();
  });
  it("describes line_count as lines and invoice_count as invoices", () => {
    const tool = aiToolDefinitions.find((definition) => definition.name === "get_procurement_analysis")!;
    expect(tool.description).toContain("line_count and sourceRows count invoice LINES, never invoices");
    expect(tool.description).toContain("invoice_count");
    expect(Object.keys((tool.parameters as { properties: Record<string, unknown> }).properties)).toEqual(expect.arrayContaining(["supplier_code", "supplier_role"]));
  });
  it("registers extension tools in the definitions and dispatches them", async () => {
    expect(aiToolExtensions.map((tool) => tool.definition.name)).toContain("get_procurement_data_check");
    expect(aiToolDefinitions.map((tool) => tool.name)).toContain("get_procurement_data_check");
    mocks.check.mockResolvedValue({ range, grains: [
      { grain: "supplier_invoice_line", grainLabel: "חשבונית ספק", status: "synced", rows: 120, latestSync: "2026-12-09T08:16:00Z" },
      { grain: "purchase_order_line", grainLabel: "הזמנת רכש", status: "not_synced", rows: null, latestSync: null },
    ] });
    const result = await runAiTool("get_procurement_data_check", { from: "2026-01-01", search: "למינציה" });
    expect(mocks.check).toHaveBeenCalledWith({ from: "2026-01-01", to: undefined, search: "למינציה" });
    expect(result).toMatchObject({ rowCount: 120, sources: ["procurement_data_check"], freshness: "2026-12-09T08:16:00Z" });
    expect(result.citations?.map((citation) => citation.confidence)).toEqual(["exact", "missing_data"]);
  });
  it("labels purchasing-dataset grains so receipts are never read as orders (G10)", async () => {
    mocks.query.mockResolvedValue({ name: "query_analytics", data: { rows: [{ flow_type: "goods_receipt", item_name: "הזמנה ישירה" }] }, rowCount: 1, sources: ["mart_bina_purchase_flow"] });
    const result = await runAiTool("query_analytics", { dataset: "purchasing" });
    expect(result.data).toMatchObject({ grainLabels: { purchase_request: "בקשת רכש", goods_receipt: "תעודת קליטה" } });
    expect(JSON.stringify(result.data)).toContain("NOT an item or an order type");
    mocks.query.mockResolvedValue({ name: "query_analytics", data: { rows: [] }, rowCount: 0, sources: ["mart_bina_work_order_status"] });
    expect((await runAiTool("query_analytics", { dataset: "work_orders" })).data).not.toHaveProperty("grainLabels");
  });
});

describe("procurement access", () => {
  it("lets purchasing use the data check tool and screen, and edit supplier roles without deleting them", () => {
    expect(PURCHASING_AI_TOOLS.has("get_procurement_data_check")).toBe(true);
    expect(canUseAiTool("purchasing", "get_procurement_data_check")).toBe(true);
    expect(canUseAiTool("sales", "get_procurement_data_check")).toBe(false);
    expect(canUseAdminApi("purchasing", new Request("https://x.test/api/admin/operations?view=procurement-check"))).toBe(true);
    // Admin UX spec §5.15 / F0: Hila can classify suppliers (GET + POST), archive-first so never DELETE.
    expect(canUseAdminApi("purchasing", new Request("https://x.test/api/admin/supplier-roles"))).toBe(true);
    expect(canUseAdminApi("purchasing", new Request("https://x.test/api/admin/supplier-roles", { method: "POST" }))).toBe(true);
    expect(canUseAdminApi("purchasing", new Request("https://x.test/api/admin/supplier-roles", { method: "DELETE" }))).toBe(false);
    expect(canUseAdminApi("sales", new Request("https://x.test/api/admin/operations?view=procurement-check"))).toBe(false);
  });
});
