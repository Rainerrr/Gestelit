import { describe, expect, it } from "vitest";
import { answeredWithoutData, NO_QUERY_RETRY_NOTE } from "@/lib/data/sales-chat";
import { MEMORY_PROMPT_RULES } from "@/lib/ai/memory/prompt";
import { readFileSync } from "node:fs";

describe("sales chat no-query retry guard", () => {
  it("flags a structured answer that admits missing data", () => {
    expect(answeredWithoutData(JSON.stringify({ answer: "x", confidence: "missing_data" }))).toBe(true);
    expect(answeredWithoutData(JSON.stringify({ answer: "x", confidence: "exact" }))).toBe(false);
    expect(answeredWithoutData("not json")).toBe(false);
    expect(answeredWithoutData(null)).toBe(false);
    expect(NO_QUERY_RETRY_NOTE).toContain("query_sales_business");
  });
});

describe("prompt rules from round-1 review", () => {
  it("memory saves must call memory_write in the same turn", () => {
    expect(MEMORY_PROMPT_RULES).toMatch(/ONLY by calling memory_write in this same turn/);
  });
  it("both chats forbid production planning and process talk, and mark HR as restricted", () => {
    for (const file of ["lib/ai/chat-orchestrator.ts", "lib/data/sales-chat.ts"]) {
      const src = readFileSync(file, "utf8");
      expect(src).toContain("NO PRODUCTION PLANNING");
      expect(src).toContain("Planet");
      expect(src).toContain("RESTRICTED HR DATA");
      expect(src).toContain("PLAIN HEBREW, NO PROCESS TALK");
    }
    expect(readFileSync("lib/data/sales-chat.ts", "utf8")).toContain("account manager or the sales manager");
  });
});

describe("station list keeps the rated speed", () => {
  it("selects rated_units_per_hour so the edit dialog is prefilled", () => {
    const src = readFileSync("lib/data/admin-management.ts", "utf8");
    expect(src).toMatch(/maintenance_services, rated_units_per_hour, created_at/);
    expect(src).toContain("rated_units_per_hour: row.rated_units_per_hour == null ? null : Number(row.rated_units_per_hour)");
    const dialog = readFileSync("app/admin/manage/_components/station-form-dialog.tsx", "utf8");
    expect(dialog).toContain("ratedValue !== (station?.rated_units_per_hour ?? null)");
  });
});
