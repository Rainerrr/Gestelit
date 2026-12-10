"use client";

import { registerNavBadgeSource } from "@/components/kit/shell/use-nav-badges";
import { defaultProcurementRange } from "@/lib/procurement/range";
import { getJsonShared } from "@/lib/client-cache/fetch-json";

/**
 * Nav badges owned by the purchasing pages (spec §2.2): רכש = lines without a unit, ספקים = unclassified suppliers,
 * both year to date and neutral. One GET serves both (the server caches it for 60 s). Registered when a purchasing
 * page is first opened in the session (use-nav-badges contract); the integrator may import this module from the shell
 * to show them from the first page.
 */
type Coverage = { coverage?: { unknownUnitLines?: number; unassignedRoleSuppliers?: number } };

// Both badges read one shared GET (lib/client-cache), reused for 50 s.
const loadCoverage = (signal: AbortSignal) => {
  const { from, to } = defaultProcurementRange();
  return getJsonShared<Coverage>(`/api/admin/operations?${new URLSearchParams({ view: "procurement", from, to })}`, { maxAgeMs: 50_000, signal }).catch(() => null);
};

let registered = false;

export function registerPurchasingBadges() {
  if (registered) return;
  registered = true;
  registerNavBadgeSource("missingUnit", async (signal) => (await loadCoverage(signal))?.coverage?.unknownUnitLines ?? null);
  registerNavBadgeSource("unclassifiedSuppliers", async (signal) => (await loadCoverage(signal))?.coverage?.unassignedRoleSuppliers ?? null);
}
