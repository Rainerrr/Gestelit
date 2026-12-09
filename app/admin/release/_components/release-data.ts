/**
 * שחרור מ-BINA (admin spec §5.6): pure helpers, unit-tested (tests/unit/admin-release-board.test.ts).
 *
 * BINA is read-only. Releasing creates the Gestelit job through the existing reviewed import
 * (POST /api/admin/bina/work-orders/[binaId]/import → rpc_prepare_bina_job), never a write to BINA.
 * The blockers shown in the list mirror the rules of that RPC (supabase/migrations/20261210130000_job_release_date.sql)
 * so the list can say "חסרה הגדרה" before a preview; the preview remains the authority.
 */

import { daysFromToday } from "@/lib/format/display";
import { filterHebrew } from "@/lib/search/hebrew";
import { daysToWeekEnd } from "@/app/admin/jobs/_components/floor-data";

export type ReleaseView = "waiting" | "all" | "released";
export type ReleaseFigure = "ready" | "blocked" | "week";

export type WorkOrderRow = {
  bina_id: string;
  work_order_id: number | null;
  customer_name: string | null;
  title: string | null;
  customer_order_ref?: string | null;
  status_text: string | null;
  bina_quantity: number | null;
  received_at?: string | null;
  due_at: string | null;
  synced_at: string | null;
  gestelit_job_id: string | null;
  gestelit_job_number: string | null;
  gestelit_planned_quantity: number | null;
  gestelit_completed_good: number | null;
  link_status?: string | null;
};

export type ReleaseRow = WorkOrderRow & {
  /** Blockers from the release rules (empty = ready). */
  blockers: string[];
  dueDays: number | null;
  released: boolean;
};

const CLOSED = /נשלח|נשלחה|הושלם|הושלמה|בוטל|בוטלה|סגור|סגורה/;
const BROKEN_TEXT = /\?{3,}|�/;

/** The release RPC's blockers, in its wording. */
export function releaseBlockers(row: Pick<WorkOrderRow, "bina_quantity" | "customer_name" | "title" | "status_text">): string[] {
  const blockers: string[] = [];
  const quantity = row.bina_quantity;
  if (quantity === null || quantity === undefined || !(quantity > 0) || !Number.isInteger(Number(quantity))) {
    blockers.push("חסרה כמות מוצר מוגמר תקינה בכותרת BINA");
  }
  if (!row.customer_name?.trim() || !row.title?.trim()) blockers.push("חסרים שם לקוח או תיאור עבודה");
  if (BROKEN_TEXT.test(row.customer_name ?? "") || BROKEN_TEXT.test(row.title ?? "")) blockers.push("שם הלקוח או התיאור פגומים במקור ודורשים תיקון");
  if (CLOSED.test(row.status_text ?? "")) blockers.push("סטטוס BINA מציין עבודה שנשלחה, הושלמה או בוטלה");
  if ((row.status_text ?? "").includes("אין קבצים")) blockers.push("סטטוס BINA מציין שחסרים קבצים");
  return blockers;
}

/** Short words for the list cell (the full sentence is the tooltip). */
export function blockerWord(blocker: string) {
  if (blocker.startsWith("חסרה כמות")) return "חסרה כמות";
  if (blocker.startsWith("חסרים שם")) return "חסר לקוח או תיאור";
  if (blocker.startsWith("שם הלקוח")) return "טקסט פגום";
  if (blocker.startsWith("סטטוס BINA מציין עבודה")) return "נסגרה ב-BINA";
  if (blocker.includes("קבצים")) return "חסרים קבצים";
  return blocker;
}

export function toReleaseRow(row: WorkOrderRow, now: Date = new Date()): ReleaseRow {
  const released = Boolean(row.gestelit_job_id);
  return {
    ...row,
    blockers: released ? [] : releaseBlockers(row),
    dueDays: row.due_at ? daysFromToday(row.due_at, now) : null,
    released,
  };
}

export function matchesReleaseFigure(row: ReleaseRow, figure: ReleaseFigure, now: Date = new Date()) {
  if (figure === "ready") return !row.released && row.blockers.length === 0;
  if (figure === "blocked") return !row.released && row.blockers.length > 0;
  return row.dueDays !== null && row.dueDays <= daysToWeekEnd(now);
}

export const RELEASE_FIGURES: ReleaseFigure[] = ["ready", "blocked", "week"];
export const isReleaseFigure = (value: unknown): value is ReleaseFigure => typeof value === "string" && (RELEASE_FIGURES as string[]).includes(value);
export const isReleaseView = (value: unknown): value is ReleaseView => value === "waiting" || value === "all" || value === "released";

export const RELEASE_FIGURE_LABELS: Record<ReleaseFigure | "waiting", string> = {
  waiting: "ממתינות",
  ready: "מוכנות",
  blocked: "חסרה הגדרה",
  week: "לאספקה השבוע",
};

export function releaseCounts(waiting: ReleaseRow[], now: Date = new Date()) {
  return {
    waiting: waiting.length,
    ready: waiting.filter((row) => matchesReleaseFigure(row, "ready", now)).length,
    blocked: waiting.filter((row) => matchesReleaseFigure(row, "blocked", now)).length,
    week: waiting.filter((row) => matchesReleaseFigure(row, "week", now)).length,
  };
}

/** Waiting list order: due date first (late on top), then newest PKA. */
export function compareRelease(a: ReleaseRow, b: ReleaseRow) {
  const da = a.dueDays ?? Number.POSITIVE_INFINITY;
  const db = b.dueDays ?? Number.POSITIVE_INFINITY;
  if (da !== db) return da - db;
  return (b.work_order_id ?? 0) - (a.work_order_id ?? 0);
}

export function filterReleaseRows(rows: ReleaseRow[], { figure, q }: { figure: ReleaseFigure | null; q: string }, now: Date = new Date()) {
  let out = figure ? rows.filter((row) => matchesReleaseFigure(row, figure, now)) : rows;
  if (q.trim()) out = filterHebrew(out, q, (row) => [String(row.work_order_id ?? ""), row.customer_name, row.title, row.customer_order_ref]);
  return out;
}

/* ---------- Route editing (station chips in reading order) ---------- */

export type RouteStation = { id: string; name: string; approval: boolean };

/** Moves the chip at `from` to `to` (drag and the ← → buttons). */
export function moveStation(route: RouteStation[], from: number, to: number): RouteStation[] {
  if (from === to || from < 0 || from >= route.length || to < 0 || to >= route.length) return route;
  const next = [...route];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/**
 * The import payload for a route: the template as-is when its order is unchanged, otherwise the stations in the
 * chosen order with their first-product approval flags kept.
 */
export function routePayload(route: RouteStation[], preset: { id: string; stationIds: string[] } | null) {
  const ids = route.map((station) => station.id);
  const unchanged = preset && preset.stationIds.length === ids.length && preset.stationIds.every((id, index) => id === ids[index]);
  if (unchanged) return { pipeline_preset_id: preset.id, station_ids: [] as string[], first_product_approval_flags: undefined };
  return {
    pipeline_preset_id: null,
    station_ids: ids,
    first_product_approval_flags: Object.fromEntries(route.map((station) => [station.id, station.approval])),
  };
}

/** Hebrew for the release errors the API returns. */
export function releaseErrorText(code: string) {
  const map: Record<string, string> = {
    BINA_PREVIEW_CHANGED: "הפק״ע או המסלול השתנו מאז התצוגה המקדימה. בדקו שוב.",
    BINA_PREPARATION_BLOCKED: "יש חסם בפק״ע. תקנו ב-BINA ובדקו שוב.",
    BINA_READINESS_CONFIRMATION_REQUIRED: "סמנו שאימתתם את הפרטים לפני השחרור.",
    BINA_EXISTING_JOB_REQUIRES_REVIEW: "כבר קיימת עבודה עם המספר הזה. בדקו אותה בעבודות.",
    BINA_PARTIAL_IMPORT_REQUIRES_REPAIR: "שחרור קודם נעצר באמצע. נדרש תיקון לפני שחרור חוזר.",
    BINA_LINK_REQUIRES_REPAIR: "הקישור לעבודה פגום. נדרש תיקון.",
    BINA_WORK_ORDER_NOT_FOUND: "הפק״ע לא נמצאה בנתוני BINA.",
    BINA_WORK_ORDER_INVALID: "מספר הפק״ע ב-BINA אינו תקין.",
    PIPELINE_REQUIRED: "בחרו תבנית מסלול או לפחות תחנה אחת.",
    DUPLICATE_STATION: "תחנה מופיעה פעמיים במסלול.",
    INACTIVE_STATION: "במסלול יש תחנה לא פעילה.",
    PRESET_NOT_FOUND: "תבנית המסלול אינה זמינה.",
    INVALID_RELEASE_DATE: "תאריך הכניסה לייצור אינו תקין.",
  };
  return map[code] ?? "הפעולה נכשלה. נסו שוב.";
}
