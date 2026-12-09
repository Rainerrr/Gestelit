import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => Object.fromEntries([
  "fetchBinaPurchasing", "fetchBinaWorkOrders", "fetchBinaSuppliers", "fetchBinaFinance", "fetchBinaSales", "fetchBinaDeliveries", "fetchBinaOverview", "fetchBinaSyncStatus", "fetchBinaCrossDomainRisks", "fetchBinaWorkOrderDetail",
].map((name) => [name, vi.fn()])));
vi.mock("@/lib/data/bina", () => mocks);
vi.mock("@/lib/data/sales-log", () => ({}));
vi.mock("@/lib/ai/semantic-catalog", () => ({}));
import { aiToolDefinitions, runAiTool } from "@/lib/ai/tools/bina-tools";
import { CUSTOMER_DEBT_CAVEAT_HE } from "@/lib/ai/finance-caveats";
import { analyticsQueryTool } from "@/lib/ai/query/plan";
import { aiSourceLabel } from "@/lib/ai/source-labels";

beforeEach(() => {
  vi.clearAllMocks();
  for (const fn of Object.values(mocks)) fn.mockResolvedValue({ rows: [], count: 0 });
});

describe("customer debt caveat (Shulam flag, receipts in Hashavshevet)", () => {
  it("is in the open-debt and customer-invoice tool descriptions and the finance query meanings", () => {
    const description = (name: string) => aiToolDefinitions.find((tool) => tool.name === name)?.description ?? "";
    expect(description("get_open_debts")).toContain(CUSTOMER_DEBT_CAVEAT_HE);
    expect(description("get_sales_invoice_summary")).toContain("Shulam");
    expect(analyticsQueryTool.description).toContain(CUSTOMER_DEBT_CAVEAT_HE);
    expect(analyticsQueryTool.description).toContain("open_inferred");
  });
  it("travels with the open-debt rows the model receives", async () => {
    mocks.fetchBinaFinance.mockResolvedValue({ rows: [{ kind: "customer_invoice", open_amount: 1000, paid_status: "open_inferred" }], count: 1 });
    const result = await runAiTool("get_open_debts", { limit: 3 });
    expect(result.rowCount).toBe(1);
    expect(result.data).toMatchObject({ customerDebtCaveat: CUSTOMER_DEBT_CAVEAT_HE, rows: [{ kind: "customer_invoice" }] });
  });
  it("labels the finance sources as estimated customer debt", () => {
    expect(aiSourceLabel("mart_bina_finance")).toContain("משוער");
    expect(aiSourceLabel("mart_bina_finance_transactions")).toContain("משוער");
  });
});
