"use client";

import { registerNavBadgeSource } from "@/components/kit/shell/use-nav-badges";
import { defaultProcurementRange } from "@/lib/procurement/range";

/**
 * Nav badges owned by the purchasing pages (spec §2.2): רכש = lines without a unit, ספקים = unclassified suppliers,
 * both year to date and neutral. One GET serves both (the server caches it for 60 s). Registered when a purchasing
 * page is first opened in the session (use-nav-badges contract); the integrator may import this module from the shell
 * to show them from the first page.
 */
type Coverage = { coverage?: { unknownUnitLines?: number; unassignedRoleSuppliers?: number } };

let pending: { at: number; promise: Promise<Coverage | null> } | null = null;

const loadCoverage = (signal: AbortSignal) => {
  if (pending && Date.now() - pending.at < 50_000) return pending.promise;
  const { from, to } = defaultProcurementRange();
  const promise = fetch(`/api/admin/operations?${new URLSearchParams({ view: "procurement", from, to })}`, { credentials: "include", cache: "no-store", signal })
    .then((response) => (response.ok ? (response.json() as Promise<Coverage>) : null))
    .catch(() => null);
  pending = { at: Date.now(), promise };
  void promise.then((value) => {
    if (value === null) pending = null;
  });
  return promise;
};

let registered = false;

export function registerPurchasingBadges() {
  if (registered) return;
  registered = true;
  registerNavBadgeSource("missingUnit", async (signal) => (await loadCoverage(signal))?.coverage?.unknownUnitLines ?? null);
  registerNavBadgeSource("unclassifiedSuppliers", async (signal) => (await loadCoverage(signal))?.coverage?.unassignedRoleSuppliers ?? null);
}
