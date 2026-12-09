import { describe, expect, it } from "vitest";
import { legacyTarget, nextRedirects, LEGACY_REDIRECTS } from "@/lib/nav/redirects";
import { NAV_ITEMS } from "@/lib/nav/app-nav";

describe("old admin URLs (admin spec §2.4, sweep S)", () => {
  it("lands every old URL on its new home with the filter applied", () => {
    expect(legacyTarget("/admin/bina/weekly", "week=2026-W49")).toBe("/admin/weekly?week=2026-W49");
    expect(legacyTarget("/admin/history")).toBe("/admin/jobs?status=done");
    expect(legacyTarget("/admin/bina", "binaId=91018&preset=abc")).toBe("/admin/release?binaId=91018&preset=abc");
    expect(legacyTarget("/admin/bina", "tab=finance")).toBe("/purchasing/finance");
    expect(legacyTarget("/admin/bina", "tab=production")).toBe("/admin/release?view=all");
    expect(legacyTarget("/admin/reports/malfunctions", "highlight=42")).toBe("/admin/reports?id=42&type=malfunction");
    expect(legacyTarget("/admin/reports/labor", "tab=day")).toBe("/admin/hr/attendance?tab=log");
    expect(legacyTarget("/admin/reports/labor", "tab=compare")).toBe("/admin/hr/labor?tab=workers");
    expect(legacyTarget("/admin/manage", "tab=workers")).toBe("/admin/workers");
    expect(legacyTarget("/admin/maintenance")).toBe("/admin/stations?view=maintenance");
    expect(legacyTarget("/admin/operations", "tab=paper")).toBe("/purchasing/paper");
    expect(legacyTarget("/admin/sales-customers", "search=דפוס")).toBe("/sales/clients?q=%D7%93%D7%A4%D7%95%D7%A1&view=unassigned");
    expect(legacyTarget("/admin/jobs")).toBeNull();
  });

  it("builds next.config redirects: tab rules before the plain move, all temporary", () => {
    const rules = nextRedirects();
    expect(rules.every((rule) => rule.permanent === false)).toBe(true);
    const bina = rules.filter((rule) => rule.source === "/admin/bina");
    expect(bina.at(-1)).toEqual({ source: "/admin/bina", destination: "/admin/release", permanent: false });
    expect(bina.slice(0, -1).every((rule) => rule.has?.[0]?.key === "tab")).toBe(true);
    expect(rules).toContainEqual({
      source: "/admin/reports/malfunctions",
      has: [{ type: "query", key: "highlight", value: "(?<renamed>.+)" }],
      destination: "/admin/reports?type=malfunction&id=:renamed",
      permanent: false,
    });
    // One plain rule per old path.
    const plainSources = rules.filter((rule) => !rule.has).map((rule) => rule.source);
    expect(new Set(plainSources).size).toBe(plainSources.length);
    expect(new Set(plainSources)).toEqual(new Set(LEGACY_REDIRECTS.map((entry) => entry.from)));
  });

  it("points every nav item at its final route", () => {
    const oldPaths = new Set(LEGACY_REDIRECTS.map((entry) => entry.from));
    for (const item of NAV_ITEMS) {
      expect(oldPaths.has(item.href)).toBe(false);
      for (const prefix of item.match ?? []) expect(oldPaths.has(prefix)).toBe(false);
    }
  });
});
