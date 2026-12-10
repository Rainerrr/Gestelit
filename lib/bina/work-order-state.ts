/**
 * BINA work-order lifecycle as seen from its free-text status (`Status1`, e.g. "16 . נשלח").
 *
 * The alternation below is the same expression the database uses to hide shipped,
 * completed and cancelled orders from the operational lists
 * (supabase/migrations/20261123211500_operational_manufacturing_scope.sql, `!~*`).
 * A unit test keeps the two in lockstep, so change both together.
 */
export const BINA_CLOSED_STATUS_ALTERNATION =
  "נשלח|נשלחה|בוטל|בוטלה|הושלם|הושלמה|סגור|סגורה|shipped|sent|complete|cancel";

/** The exact SQL form, `(...)`, matched case-insensitively (`~*`). */
export const BINA_CLOSED_STATUS_SQL_PATTERN = `(${BINA_CLOSED_STATUS_ALTERNATION})`;

const CLOSED = new RegExp(BINA_CLOSED_STATUS_SQL_PATTERN, "i");
const SHIPPED = /(נשלח|נשלחה|shipped|sent)/i;
const CANCELLED = /(בוטל|בוטלה|cancel)/i;

export type BinaWorkOrderState = "open" | "shipped" | "cancelled" | "closed";

/** Same answer as the SQL filter: anything but "open" is hidden from operational lists. */
export function isBinaWorkOrderClosed(statusText: string | null | undefined): boolean {
  return CLOSED.test(statusText ?? "");
}

export function classifyBinaWorkOrderStatus(statusText: string | null | undefined): BinaWorkOrderState {
  const text = statusText ?? "";
  if (!CLOSED.test(text)) return "open";
  if (CANCELLED.test(text)) return "cancelled";
  if (SHIPPED.test(text)) return "shipped";
  return "closed";
}

const CLOSED_LABELS: Record<Exclude<BinaWorkOrderState, "open">, string> = {
  shipped: "נשלח ב-BINA",
  cancelled: "בוטל ב-BINA",
  closed: "נסגר ב-BINA",
};

/** Hebrew label for a closed order, or null when BINA still has it open. */
export function binaClosedStateLabel(statusText: string | null | undefined): string | null {
  const state = classifyBinaWorkOrderStatus(statusText);
  return state === "open" ? null : CLOSED_LABELS[state];
}

/**
 * The Gestelit link label must never call a shipped or cancelled order
 * "not yet opened": that reads as a pending job.
 */
export function workOrderLinkLabel(
  linkStatus: string | null | undefined,
  statusText: string | null | undefined,
): string {
  if (linkStatus === "not_imported" || linkStatus === "new_candidate") {
    return binaClosedStateLabel(statusText) ?? "טרם נפתחה עבודה";
  }
  switch (linkStatus) {
    case "linked":
      return "מקושר";
    case "quantity_mismatch":
      return "פער כמות";
    case "at_risk":
      return "בסיכון";
    default:
      return linkStatus ?? "-";
  }
}

/** Clean BINA status for display: "16 . נשלח" → "16 · נשלח". */
export function formatBinaStatusText(statusText: string | null | undefined): string {
  const text = (statusText ?? "").replace(/\s+/g, " ").trim();
  if (!text) return "לא ידוע";
  return text.replace(/^(\d+)\s*\.\s*/, "$1 · ");
}
