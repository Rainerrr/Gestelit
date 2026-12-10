import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AI_SOURCE_LABELS, aiSourceLabel } from "@/lib/ai/source-labels";

const root = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
// Every tool module (new tools are covered automatically) plus the query compiler.
const toolFiles = [
  ...readdirSync(path.join(root, "lib/ai/tools")).filter((file) => file.endsWith(".ts")).map((file) => `lib/ai/tools/${file}`),
  "lib/ai/query/execute.ts",
  "lib/ai/query/plan.ts",
];

function citedSources(text: string) {
  const found = new Set<string>();
  // every string literal inside a sources: [...] array or a rowsResult(..., [...]) source list
  for (const match of text.matchAll(/(?:sources:\s*|rowsResult\([^[]*?)\[([^\]]*)\]/g))
    for (const literal of match[1].matchAll(/"([^"]+)"/g)) found.add(literal[1]);
  for (const match of text.matchAll(/(?:citationsFromRows\(\s*|source_view:\s*)"([^"]+)"/g)) found.add(match[1]);
  for (const match of text.matchAll(/optional\("([^"]+)"/g)) found.add(match[1]);
  for (const match of text.matchAll(/view:\s*"([^"]+)"/g)) found.add(match[1]);
  for (const match of text.matchAll(/"((?:mart|stg|semantic|rpc)_[a-z0-9_]+)"/g)) found.add(match[1]);
  return found;
}

describe("Hebrew AI source labels (G8)", () => {
  it("has a Hebrew label for every source an admin or purchasing tool can cite", () => {
    const sources = new Set(toolFiles.flatMap((file) => [...citedSources(read(file))]));
    expect(sources.size).toBeGreaterThan(30);
    const missing = [...sources].filter((source) => !AI_SOURCE_LABELS[source]);
    expect(missing).toEqual([]);
  });
  it("labels are Hebrew, never the technical name", () => {
    for (const [source, label] of Object.entries(AI_SOURCE_LABELS)) {
      expect(label).toMatch(/[א-ת]/);
      expect(label).not.toContain(source);
      expect(label).not.toMatch(/\b(?:mart|stg|rpc|view|table)_?/i);
    }
    expect(aiSourceLabel("mart_procurement_invoice_lines")).toBe("שורות חשבוניות ספק (BINA)");
    expect(aiSourceLabel("some_new_view")).toBe("מקור נתונים נוסף");
    expect(aiSourceLabel("paper_item_catalog")).toBe("סיווג סוגי נייר");
    expect(aiSourceLabel("הזיכרון שלי")).toBe("הזיכרון שלי");
  });
});
