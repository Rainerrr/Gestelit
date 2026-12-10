import { hebrewDate } from "@/lib/format/hebrew";

/** Floor state codes produced by the mart_sales_job_status view (plan 1.2). */
export const FLOOR_STATES = [
  "not_released",
  "scheduled",
  "released",
  "in_production",
  "completed",
  "shipped",
  "cancelled",
] as const;
export type FloorState = (typeof FLOOR_STATES)[number];

export type SalesJobRow = {
  bina_id: string;
  work_order_id: number | null;
  customer_code: number | null;
  customer_name: string | null;
  title: string | null;
  received_at: string | null;
  due_at: string | null;
  due_date: string | null;
  status_text: string | null;
  quantity: number | null;
  account_manager: string | null;
  floor_state: FloorState | string | null;
  floor_station: string | null;
  planned_quantity: number | null;
  completed_good: number | null;
  last_delivery_no: number | null;
  last_delivery_at: string | null;
  is_open: boolean | null;
  is_late: boolean | null;
  is_due_today: boolean | null;
  synced_at: string | null;
  /** Release start (P3): a scheduled job is hidden from workers until this Israel day. */
  release_at?: string | null;
};

function formatQuantity(value: number | null | undefined) {
  if (value == null || !Number.isFinite(Number(value))) return null;
  return Number(value).toLocaleString("he-IL", { maximumFractionDigits: 0 });
}

function progressText(row: Pick<SalesJobRow, "completed_good" | "planned_quantity">) {
  const done = formatQuantity(row.completed_good ?? 0);
  const planned = formatQuantity(row.planned_quantity);
  return planned ? `${done}/${planned}` : null;
}

/** Israel calendar date of a timestamp, as a Hebrew date ("15 בדצמבר 2026"). */
function releaseDateLabel(value: string | null | undefined) {
  if (!value) return null;
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return null;
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(parsed);
  return hebrewDate(day);
}

/** Hebrew label for the floor state, e.g. "בייצור בתחנה כריכה, 120/250". */
export function floorStateLabel(
  row: Pick<SalesJobRow, "floor_state" | "floor_station" | "completed_good" | "planned_quantity"> & { release_at?: string | null },
): string {
  const progress = progressText(row);
  switch (row.floor_state) {
    case "in_production": {
      const where = row.floor_station ? `בייצור בתחנה ${row.floor_station}` : "בייצור";
      return progress ? `${where}, ${progress}` : where;
    }
    case "scheduled": {
      const date = releaseDateLabel(row.release_at);
      return date ? `מתוכנן לשחרור לרצפה ב-${date}` : "מתוכנן לשחרור לרצפה בתאריך מאוחר יותר";
    }
    case "released":
      return row.floor_station ? `שוחרר לרצפה, ממתין בתחנה ${row.floor_station}` : "שוחרר לרצפה, טרם התחיל";
    case "completed":
      return progress ? `הושלם בייצור, ${progress}` : "הושלם בייצור";
    case "shipped":
      return "נשלח";
    case "cancelled":
      return "בוטל ב-BINA";
    case "not_released":
      return "לא שוחרר לרצפה";
    default:
      return "מצב לא ידוע";
  }
}

export type DueTone = "late" | "today" | null;

/** Red dot for late, amber for due today; nothing for closed jobs. */
export function dueTone(row: Pick<SalesJobRow, "is_late" | "is_due_today">): DueTone {
  if (row.is_late) return "late";
  if (row.is_due_today) return "today";
  return null;
}

/** Open jobs first, then late, due today, then by due date ascending. */
export function sortSalesJobs<T extends Pick<SalesJobRow, "is_open" | "is_late" | "is_due_today" | "due_at" | "received_at">>(rows: T[]): T[] {
  const rank = (row: T) => (row.is_open ? 0 : 4) + (row.is_late ? 0 : row.is_due_today ? 1 : 2);
  const time = (value: string | null) => (value ? Date.parse(value) : Number.POSITIVE_INFINITY);
  return [...rows].sort((left, right) =>
    rank(left) - rank(right)
    || time(left.due_at) - time(right.due_at)
    || time(right.received_at) - time(left.received_at));
}
