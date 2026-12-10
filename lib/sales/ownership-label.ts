import { NO_OWNER_LABEL } from "@/lib/sales/labels";

/**
 * Where a customer's account manager comes from, for the "מנהל לקוח" line on the profile.
 * bina_master = the BINA client index; manual = assigned by hand (or by reconciliation);
 * approved_local = a local customer created in Gestelit, owned by the rep who created it.
 */
export type ClientOwnershipSource = "bina_master" | "manual" | "approved_local" | "missing";

export function clientOwnershipSource(input: {
  /** sales_account_assignments.ownership_source via mart_sales_client_profile, when there is one. */
  canonical: string | null | undefined;
  clientSource: "bina_index" | "local_pending";
  accountManager: string | null | undefined;
}): ClientOwnershipSource {
  switch (input.canonical) {
    case "approved_local":
      return "approved_local";
    case "missing":
      return "missing";
    case "manual":
    case "reconciliation":
      return "manual";
    case "bina_index":
      return "bina_master";
    default:
      if (input.canonical) return "bina_master";
  }
  if (!input.accountManager) return "missing";
  return input.clientSource === "bina_index" ? "bina_master" : "approved_local";
}

export const CLIENT_OWNERSHIP_LABELS: Record<ClientOwnershipSource, string> = {
  bina_master: "מאינדקס הלקוחות",
  manual: "שיוך ידני",
  approved_local: "לקוח מקומי, משויך ליוצר",
  missing: NO_OWNER_LABEL,
};
