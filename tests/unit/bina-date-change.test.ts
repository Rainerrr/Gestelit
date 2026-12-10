import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/supabase/client", () => ({ createServiceSupabase: () => ({}) }));
import { binaDueDateChange } from "@/lib/data/bina-date-change";
import { formatBinaFreshness, isBinaFreshnessLate } from "@/lib/bina/freshness";
import { buildReleaseMaterials, RELEASE_FILES_STATE } from "@/lib/bina/release-materials";

const row = (over: Partial<Parameters<typeof binaDueDateChange>[0]> = {}) => ({
  job_id: "job-1",
  job_due_date: "2026-12-20",
  bina_due_date: "2026-12-20",
  bina_due_acknowledged_date: null,
  bina_synced_at: "2026-12-09T08:16:00Z",
  ...over,
});

describe("BINA due-date change flag (P4, Q3 = flag, never apply)", () => {
  it("does not flag when the job and BINA agree", () => {
    expect(binaDueDateChange(row())).toBeNull();
  });

  it("flags a BINA move after release and keeps both dates", () => {
    expect(binaDueDateChange(row({ bina_due_date: "2026-12-24" }))).toEqual({
      jobId: "job-1",
      jobDueDate: "2026-12-20",
      binaDueDate: "2026-12-24",
      binaSyncedAt: "2026-12-09T08:16:00Z",
    });
  });

  it("stops flagging once the admin keeps the job date against that BINA date", () => {
    expect(binaDueDateChange(row({ bina_due_date: "2026-12-24", bina_due_acknowledged_date: "2026-12-24" }))).toBeNull();
  });

  it("flags again when BINA moves the date a second time", () => {
    expect(binaDueDateChange(row({ bina_due_date: "2026-12-27", bina_due_acknowledged_date: "2026-12-24" }))?.binaDueDate).toBe("2026-12-27");
  });

  it("stops flagging when the admin takes the BINA date", () => {
    expect(binaDueDateChange(row({ job_due_date: "2026-12-24", bina_due_date: "2026-12-24" }))).toBeNull();
  });

  it("flags a job without a date once BINA has one, but not a BINA date that disappeared", () => {
    expect(binaDueDateChange(row({ job_due_date: null, bina_due_date: "2026-12-24" }))?.jobDueDate).toBeNull();
    expect(binaDueDateChange(row({ bina_due_date: null }))).toBeNull();
  });

  it("compares calendar days, ignoring any time part", () => {
    expect(binaDueDateChange(row({ bina_due_date: "2026-12-20T00:00:00" }))).toBeNull();
  });
});

describe("BINA freshness label", () => {
  const now = new Date("2026-12-09T10:00:00Z");
  it.each([
    ["2026-12-09T09:59:40Z", "עודכן מ-BINA עכשיו"],
    ["2026-12-09T09:16:00Z", "עודכן מ-BINA לפני 44 דק׳"],
    ["2026-12-09T07:00:00Z", "עודכן מ-BINA לפני 3 שע׳"],
    ["2026-12-06T10:00:00Z", "עודכן מ-BINA לפני 3 ימים"],
    [null, "אין עדיין עדכון מ-BINA"],
    ["not a date", "אין עדיין עדכון מ-BINA"],
  ])("%s → %s", (at, label) => {
    expect(formatBinaFreshness(at, now)).toBe(label);
  });
  it("marks data late after two hours (BINA pushes hourly)", () => {
    expect(isBinaFreshnessLate("2026-12-09T09:16:00Z", now)).toBe(false);
    expect(isBinaFreshnessLate("2026-12-09T07:30:00Z", now)).toBe(true);
    expect(isBinaFreshnessLate(null, now)).toBe(true);
  });
});

describe("release preview materials (P1c)", () => {
  it("lists PKA material rows joined with open purchase requests by item code", () => {
    const materials = buildReleaseMaterials(
      [
        { source_table: "DFHazmGlyonot", item_code: "P-115", item_name: "נייר כרומו 115", planned_quantity: 500 },
        { source_table: "DFHazmGlyonot", item_code: "P-115", item_name: "נייר כרומו 115", planned_quantity: "250" },
        { source_table: "DFHazmGlyonot", item_code: "", item_name: "למינציה מט", planned_quantity: null },
        { source_table: "DFShelita", item_code: "OP-1", item_name: "הדפסה", planned_quantity: 900 },
      ],
      [
        { flow_type: "purchase_request", item_code: "P-115", item_name: "נייר כרומו 115", remaining_quantity: 200, supplier_name: "ספק א" },
        { flow_type: "purchase_request", item_code: "INK-7", item_name: "צבע זהב", remaining_quantity: 2, supplier_name: "ספק ב" },
        { flow_type: "purchase_request", item_code: "X", item_name: "סגור", remaining_quantity: 0 },
        { flow_type: "goods_receipt", item_code: "P-115", item_name: "נייר כרומו 115", remaining_quantity: 99 },
      ],
    );
    expect(materials.map((m) => m.name)).toEqual(["למינציה מט", "נייר כרומו 115", "צבע זהב"]);
    const paper = materials.find((m) => m.itemCode === "P-115")!;
    expect(paper.requiredQuantity).toBe(750);
    expect(paper.openPurchaseQuantity).toBe(200);
    expect(paper.suppliers).toEqual(["ספק א"]);
    const ink = materials.find((m) => m.itemCode === "INK-7")!;
    expect(ink.requiredQuantity).toBeNull();
    expect(materials.find((m) => m.name === "למינציה מט")!.requiredQuantity).toBeNull();
    expect(materials.some((m) => m.itemCode === "OP-1")).toBe(false);
  });

  it("does not invent a file list while the document key mapping is unconfirmed (Q9)", () => {
    expect(RELEASE_FILES_STATE.status).toBe("unavailable");
    expect(RELEASE_FILES_STATE.reason).not.toMatch(/mismahim|bina_|null|undefined/i);
  });
});
