"use client";

import { registerNavBadgeSource } from "@/components/kit/shell/use-nav-badges";
import { AssignForbidden, listAssignable } from "./assign-api";

/**
 * Nav badge "unassignedClients" on מכירות › לקוחות (admin spec §2.2, neutral): customers no rep can see yet.
 * A GET (R14). Registered when this module loads: clients-page imports it; for the badge on every page the
 * integrator imports this module once from the shell (kit/shell is F0's).
 */
registerNavBadgeSource("unassignedClients", async (signal) => {
  try {
    const page = await listAssignable({ owner: "unassigned", offset: 0 }, signal);
    return page.unassignedCount;
  } catch (error) {
    if (error instanceof AssignForbidden) return null;
    throw error;
  }
});

export {};
