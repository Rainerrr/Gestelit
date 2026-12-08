import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  BINA_OPERATIONAL_START,
  BINA_OPERATIONAL_START_LABEL,
  BINA_OPERATIONAL_START_MONTH_LABEL,
  BINA_OPERATIONAL_START_TIMESTAMP,
  hebrewDayLabel,
  hebrewMonthLabel,
} from "@/lib/bina/operational-scope";

const ROOT = path.resolve(__dirname, "../..");

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return /\.(ts|tsx)$/.test(name) ? [full] : [];
  });

/**
 * Files allowed to spell the date out. The system prompt is owned by another package
 * (see the report's prompt request); remove it from this list once it reads the constant.
 */
const ALLOWED = new Set([
  "lib/bina/operational-scope.ts",
  "lib/ai/chat-orchestrator.ts",
]);

describe("operational start date is defined once (P1b)", () => {
  it("derives every Hebrew label from the constant", () => {
    expect(hebrewDayLabel("2024-11-01")).toBe("1 בנובמבר 2024");
    expect(hebrewDayLabel("2026-11-01")).toBe("1 בנובמבר 2026");
    expect(hebrewMonthLabel("2026-01-15")).toBe("ינואר 2026");
    expect(BINA_OPERATIONAL_START_LABEL).toBe(hebrewDayLabel(BINA_OPERATIONAL_START));
    expect(BINA_OPERATIONAL_START_MONTH_LABEL).toBe(hebrewMonthLabel(BINA_OPERATIONAL_START));
    expect(BINA_OPERATIONAL_START_TIMESTAMP).toBe(`${BINA_OPERATIONAL_START}T00:00:00+02:00`);
    expect(() => hebrewDayLabel("1.11.2024")).toThrow();
  });

  it("keeps the 2024 date (Q5 default) out of app, lib and components code", () => {
    const offenders: string[] = [];
    for (const dir of ["app", "lib", "components"]) {
      for (const file of walk(path.join(ROOT, dir))) {
        const rel = path.relative(ROOT, file);
        if (ALLOWED.has(rel)) continue;
        const text = readFileSync(file, "utf8");
        if (/2024-11-01|נובמבר 2024|2024_11_01/.test(text)) offenders.push(rel);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("matches the SQL literals that cannot import the constant", () => {
    const sql = readFileSync(path.join(ROOT, "supabase/migrations/20261123211500_operational_manufacturing_scope.sql"), "utf8");
    const timestamps = Array.from(sql.matchAll(/received_at >= timestamptz '([^']+)'/g)).map((m) => m[1]);
    expect(timestamps).toHaveLength(2); // :27 selected_headers, :544 incoming view
    for (const value of timestamps) expect(value).toBe(`${BINA_OPERATIONAL_START} 00:00:00+02`);
    expect(sql).toContain(`'${BINA_OPERATIONAL_START}'::text AS operational_start`); // :482
    expect(sql).toContain(`'received_since_${BINA_OPERATIONAL_START.replaceAll("-", "_")}_non_closed'::text AS dashboard_scope`); // :481
  });
});
