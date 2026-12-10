import type { ReportStatus, ReportType, ReportWithDetails } from "@/lib/types";
import type { CompletedSession } from "@/lib/data/admin-dashboard";
import type { DisplayTone } from "@/lib/format/display";

/**
 * דיווחי רצפה (admin spec §5.7, §6.9): one inbox over the three report types, plus the two analysis tables.
 * Pure functions only (no fetch), so the page and the Excel export read the same numbers.
 *
 * Scrap and downtime come from the CLOSED SESSIONS of the period (recent-sessions: totalScrap, totalGood,
 * stoppageTimeSeconds), the same numbers the session pages show, so the totals reconcile with them (§8 ■).
 */

export type FloorReportType = ReportType;

export const TYPE_LABELS: Record<FloorReportType, string> = {
  malfunction: "תקלה",
  general: "כללי",
  scrap: "פסולים",
};

export const TYPE_TABS: { id: "all" | FloorReportType; label: string }[] = [
  { id: "all", label: "הכל" },
  { id: "malfunction", label: "תקלות" },
  { id: "general", label: "כלליים" },
  { id: "scrap", label: "פסולים" },
];

export type FloorReport = {
  id: string;
  type: FloorReportType;
  status: ReportStatus;
  /** Needs someone: malfunction open/known, general/scrap new. */
  isOpen: boolean;
  stationId: string | null;
  stationName: string;
  reason: string;
  description: string;
  workerName: string;
  workerCode: string;
  createdAt: string;
  statusChangedAt: string | null;
  sessionId: string | null;
  jobItemName: string;
  imageUrl: string | null;
  adminNotes: string;
};

const isOpenStatus = (type: FloorReportType, status: ReportStatus) =>
  type === "malfunction" ? status === "open" || status === "known" : status === "new";

export function toFloorReport(report: ReportWithDetails): FloorReport {
  const type = report.type;
  const reason = type === "malfunction"
    ? report.station?.station_reasons?.find((item) => item.id === report.station_reason_id)?.label_he ?? ""
    : report.report_reason?.label_he ?? "";
  return {
    id: report.id,
    type,
    status: report.status,
    isOpen: isOpenStatus(type, report.status),
    stationId: report.station_id ?? null,
    stationName: report.station?.name ?? "",
    reason,
    description: report.description?.trim() ?? "",
    workerName: report.reporter?.full_name ?? "",
    workerCode: report.reporter?.worker_code ?? "",
    createdAt: report.created_at ?? "",
    statusChangedAt: report.status_changed_at ?? null,
    sessionId: report.session_id ?? null,
    jobItemName: report.job_item?.name ?? "",
    imageUrl: report.image_url ?? null,
    adminNotes: report.admin_notes ?? "",
  };
}

/** Minutes since the report opened (open reports only). */
export const openMinutes = (report: FloorReport, now: number) =>
  report.isOpen && report.createdAt ? Math.max(0, Math.round((now - new Date(report.createdAt).getTime()) / 60_000)) : null;

/** "פתוחה 40 דק׳" · "פתוחה 5 ש׳" · "פתוחה 3 ימים"; red past 60 minutes (§3.4). */
export function openForWord(minutes: number): { text: string; tone: DisplayTone } {
  const tone: DisplayTone = minutes > 60 ? "late" : "due";
  if (minutes < 60) return { text: `פתוחה ${minutes} דק׳`, tone };
  if (minutes < 24 * 60) return { text: `פתוחה ${Math.floor(minutes / 60)} ש׳`, tone };
  const days = Math.floor(minutes / (24 * 60));
  return { text: days === 1 ? "פתוחה יום" : `פתוחה ${days} ימים`, tone };
}

/** The status word of a row (exceptions only: a handled report renders nothing, R4). */
export function statusWord(report: FloorReport, now: number): { text: string; tone: DisplayTone } | null {
  if (!report.isOpen) return null;
  if (report.type === "malfunction") {
    if (report.status === "known") return { text: "בטיפול", tone: "due" };
    return openForWord(openMinutes(report, now) ?? 0);
  }
  return { text: "ממתין לאישור", tone: "due" };
}

/** The one visible row action (H4). */
export function nextAction(report: FloorReport): { label: string; status: ReportStatus } | null {
  if (report.type === "malfunction") {
    if (report.status === "open") return { label: "בטיפול", status: "known" };
    if (report.status === "known") return { label: "טופלה", status: "solved" };
    return null;
  }
  return report.status === "new" ? { label: "אישור", status: "approved" } : null;
}

/** Plain-text status for Excel. */
export function statusText(report: FloorReport): string {
  if (report.type === "malfunction") return report.status === "open" ? "פתוחה" : report.status === "known" ? "בטיפול" : "טופלה";
  return report.status === "new" ? "ממתין לאישור" : "אושר";
}

/** Inbox order: open first (oldest open first, it waits longest), then handled, newest first. */
export function sortInbox(rows: FloorReport[]): FloorReport[] {
  return [...rows].sort((a, b) => {
    if (a.isOpen !== b.isOpen) return a.isOpen ? -1 : 1;
    const at = new Date(a.createdAt).getTime() || 0;
    const bt = new Date(b.createdAt).getTime() || 0;
    return a.isOpen ? at - bt : bt - at;
  });
}

/* ---------- Analysis (§6.9) ---------- */

export type DowntimeRow = { key: string; station: string; minutes: number; sessions: number; other?: boolean };

/**
 * Stoppage minutes per station from the period's closed sessions. Stations with downtime come first (most first);
 * past `limit` the tail folds into "שאר התחנות (N)". Stations whose shifts had no downtime are one muted row
 * "ללא השבתה (N תחנות)" at the end, so the shift count in the totals row is the period's (every closed shift), not
 * only the shifts of stations that stopped. With `groupIdle: false` (the Excel) each idle station is its own row.
 * No downtime at all returns [] (the empty line explains it).
 */
export function downtimeByStation(sessions: CompletedSession[], limit = 6, { groupIdle = true }: { groupIdle?: boolean } = {}): DowntimeRow[] {
  const map = new Map<string, DowntimeRow>();
  for (const session of sessions) {
    const key = session.stationId ?? session.stationName;
    const row = map.get(key) ?? { key, station: session.stationName, minutes: 0, sessions: 0 };
    row.minutes += (session.stoppageTimeSeconds ?? 0) / 60;
    row.sessions += 1;
    map.set(key, row);
  }
  const rounded = (row: DowntimeRow) => ({ ...row, minutes: Math.round(row.minutes) });
  const all = Array.from(map.values());
  const stopped = all.filter((row) => row.minutes > 0).sort((a, b) => b.minutes - a.minutes);
  if (!stopped.length) return [];
  const idle = all.filter((row) => !(row.minutes > 0)).sort((a, b) => a.station.localeCompare(b.station, "he"));
  if (!groupIdle) return [...stopped, ...idle].map(rounded);
  const idleRow: DowntimeRow | null = idle.length ? {
    key: "__idle",
    station: `ללא השבתה (${idle.length === 1 ? "תחנה אחת" : `${idle.length} תחנות`})`,
    minutes: 0,
    sessions: idle.reduce((sum, row) => sum + row.sessions, 0),
    other: true,
  } : null;
  const room = Math.max(1, limit - (idleRow ? 1 : 0));
  const head: DowntimeRow[] = stopped.length <= room ? stopped.map(rounded) : [
    ...stopped.slice(0, room - 1).map(rounded),
    {
      key: "__other",
      station: `שאר התחנות (${stopped.length - (room - 1)})`,
      minutes: Math.round(stopped.slice(room - 1).reduce((sum, row) => sum + row.minutes, 0)),
      sessions: stopped.slice(room - 1).reduce((sum, row) => sum + row.sessions, 0),
      other: true,
    },
  ];
  return idleRow ? [...head, idleRow] : head;
}

export type ParetoRow = { key: string; reason: string; count: number; share: number; cumulative: number };

/** Scrap reports by reason (Pareto: count · % · cumulative %). */
export function scrapPareto(reports: FloorReport[], limit = 6): ParetoRow[] {
  const map = new Map<string, number>();
  for (const report of reports) {
    if (report.type !== "scrap") continue;
    const reason = report.reason || "ללא סיבה";
    map.set(reason, (map.get(reason) ?? 0) + 1);
  }
  const total = Array.from(map.values()).reduce((sum, n) => sum + n, 0);
  if (!total) return [];
  let entries = Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  if (entries.length > limit) {
    const rest = entries.slice(limit - 1);
    entries = [...entries.slice(0, limit - 1), [`שאר הסיבות (${rest.length})`, rest.reduce((sum, [, n]) => sum + n, 0)]];
  }
  let running = 0;
  return entries.map(([reason, count]) => {
    running += count;
    return { key: reason, reason, count, share: (count / total) * 100, cumulative: (running / total) * 100 };
  });
}

export type ScrapTotals = { scrap: number; good: number; sessions: number; pctOfOutput: number | null };

export function scrapTotals(sessions: CompletedSession[]): ScrapTotals {
  let scrap = 0;
  let good = 0;
  for (const session of sessions) {
    scrap += session.totalScrap ?? 0;
    good += session.totalGood ?? 0;
  }
  const output = scrap + good;
  return { scrap, good, sessions: sessions.length, pctOfOutput: output > 0 ? (scrap / output) * 100 : null };
}

export type ScrapGroupRow = { key: string; label: string; scrap: number; good: number; sessions: number; pctOfOutput: number | null; other?: boolean };

/**
 * Scrap units grouped by station or by job, from the period's closed sessions (the same numbers as the session
 * pages and the "פסולים" figure). Groups with scrap come first (most first); past `limit` the tail folds into one
 * muted "שאר …" row so the totals row still sums to the figure. Groups without scrap are left out (the totals
 * then say how many shifts had none). No scrap at all returns [].
 */
export function scrapBy(sessions: CompletedSession[], by: "station" | "job", limit = 6): ScrapGroupRow[] {
  const map = new Map<string, ScrapGroupRow>();
  for (const session of sessions) {
    const key = by === "station" ? session.stationId ?? session.stationName : session.jobNumber || "—";
    const label = by === "station" ? session.stationName || "ללא תחנה" : session.jobNumber || "ללא עבודה";
    const row = map.get(key) ?? { key, label, scrap: 0, good: 0, sessions: 0, pctOfOutput: null };
    row.scrap += session.totalScrap ?? 0;
    row.good += session.totalGood ?? 0;
    row.sessions += 1;
    map.set(key, row);
  }
  const withPct = (row: ScrapGroupRow): ScrapGroupRow => ({ ...row, pctOfOutput: row.scrap + row.good > 0 ? (row.scrap / (row.scrap + row.good)) * 100 : null });
  const rows = Array.from(map.values()).filter((row) => row.scrap > 0).sort((a, b) => b.scrap - a.scrap || a.label.localeCompare(b.label, "he"));
  if (rows.length <= limit) return rows.map(withPct);
  const rest = rows.slice(limit - 1);
  const other: ScrapGroupRow = {
    key: "__other",
    label: by === "station" ? `שאר התחנות (${rest.length})` : `שאר העבודות (${rest.length})`,
    scrap: rest.reduce((sum, row) => sum + row.scrap, 0),
    good: rest.reduce((sum, row) => sum + row.good, 0),
    sessions: rest.reduce((sum, row) => sum + row.sessions, 0),
    pctOfOutput: null,
    other: true,
  };
  return [...rows.slice(0, limit - 1), other].map(withPct);
}

/**
 * Malfunctions that came back: the same station + reason reported 2+ times in the window (nudge "✦ {repeat} תקלות
 * חזרו השבוע באותה תחנה"). Counts the repeated pairs, not the reports.
 */
export function repeatedMalfunctions(reports: FloorReport[], sinceMs: number): number {
  const map = new Map<string, number>();
  for (const report of reports) {
    if (report.type !== "malfunction" || !report.stationId) continue;
    if (new Date(report.createdAt).getTime() < sinceMs) continue;
    const key = `${report.stationId}|${report.reason || "-"}`;
    map.set(key, (map.get(key) ?? 0) + 1);
  }
  return Array.from(map.values()).filter((n) => n >= 2).length;
}

/** Local day bounds for a "YYYY-MM-DD" window (the browser runs in Israel time for these users). */
export function dayBounds(from: string, to: string) {
  const start = new Date(`${from}T00:00:00`);
  const end = new Date(`${to}T23:59:59.999`);
  return { start, end };
}
