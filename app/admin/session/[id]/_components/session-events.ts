/**
 * משמרת (admin spec §5.5): pure helpers for the shift page, unit-tested (tests/unit/admin-session-view.test.ts).
 * Gross = the shift's clock time; net = gross − setup − stoppage (the same "active time" the performance flags use).
 */

import type { SessionDetailStream } from "@/lib/hooks/useRealtimeSession";
import type { MachineState, StationReason, StatusDefinition } from "@/lib/types";

export type EventKind = "production" | "setup" | "stoppage" | "other" | "malfunction" | "report" | "scrap" | "qa";

export type SessionEvent = {
  id: string;
  at: string;
  kind: EventKind;
  event: string;
  reason: string | null;
  /** Minutes, or null for point events. */
  minutes: number | null;
  worker: string | null;
  /** Exception word ("פתוחה" for an open malfunction). */
  mark: { text: string; tone: "late" | "due" | "muted" } | null;
  imageUrl: string | null;
};

export type TimelineSegmentLike = {
  status: string;
  start: number;
  end: number;
  label: string;
  reportReasonLabel?: string | null;
  jobItemName?: string | null;
};

export const KIND_LABELS: Record<"production" | "setup" | "stoppage" | "scrap", string> = {
  production: "ייצור",
  setup: "הכנה",
  stoppage: "השבתה",
  scrap: "פסולים",
};

export function machineStateOf(statusId: string, statuses: StatusDefinition[]): MachineState | null {
  return statuses.find((status) => status.id === statusId)?.machine_state ?? null;
}

export function sessionMinutes(session: Pick<SessionDetailStream, "durationSeconds" | "setupTimeSeconds" | "stoppageTimeSeconds">, liveSeconds?: number) {
  const gross = Math.max(0, liveSeconds ?? session.durationSeconds);
  const setup = Math.max(0, session.setupTimeSeconds);
  const stoppage = Math.max(0, session.stoppageTimeSeconds);
  return {
    gross: Math.round(gross / 60),
    setup: Math.round(setup / 60),
    stoppage: Math.round(stoppage / 60),
    net: Math.round(Math.max(0, gross - setup - stoppage) / 60),
  };
}

const minutesBetween = (from: string | null, to: string | null) => {
  if (!from || !to) return null;
  const ms = Date.parse(to) - Date.parse(from);
  return Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 60_000) : null;
};

/** One events list: status segments (setup / production / stoppage) and the shift's floor reports, newest last. */
export function buildSessionEvents({ session, segments, statuses, stationReasons }: {
  session: SessionDetailStream;
  segments: TimelineSegmentLike[];
  statuses: StatusDefinition[];
  stationReasons: StationReason[] | null;
}): SessionEvent[] {
  const events: SessionEvent[] = segments.map((segment, index) => {
    const state = machineStateOf(segment.status, statuses);
    const kind: EventKind = state ?? "other";
    return {
      id: `segment-${index}-${segment.start}`,
      at: new Date(segment.start).toISOString(),
      kind,
      event: segment.label,
      reason: segment.reportReasonLabel ?? (kind === "production" ? segment.jobItemName ?? null : null),
      minutes: Math.max(0, Math.round((segment.end - segment.start) / 60_000)),
      worker: session.workerName,
      mark: null,
      imageUrl: null,
    };
  });

  const reasonLabel = (id: string | null) => (id ? stationReasons?.find((reason) => reason.id === id)?.label_he ?? null : null);

  for (const report of session.malfunctions) {
    const reason = [reasonLabel(report.stationReasonId), report.description].filter(Boolean).join(" · ") || null;
    events.push({
      id: `malfunction-${report.id}`,
      at: report.createdAt,
      kind: "malfunction",
      event: "תקלה",
      reason,
      minutes: minutesBetween(report.statusEventStartedAt, report.statusEventEndedAt),
      worker: report.reporterName,
      mark: report.status === "open" ? { text: "פתוחה", tone: "late" } : report.status === "known" ? { text: "בטיפול", tone: "due" } : null,
      imageUrl: report.imageUrl,
    });
  }
  for (const report of session.generalReports) {
    events.push({
      id: `report-${report.id}`,
      at: report.createdAt,
      kind: report.isFirstProductQa ? "qa" : "report",
      event: report.isFirstProductQa ? "אישור מוצר ראשון" : "דיווח",
      reason: [report.isFirstProductQa ? report.jobItemName : report.reportReasonLabel, report.description].filter(Boolean).join(" · ") || null,
      minutes: minutesBetween(report.statusEventStartedAt, report.statusEventEndedAt),
      worker: report.reporterName,
      mark: report.status === "new" ? { text: "ממתין לאישור", tone: "due" } : null,
      imageUrl: report.imageUrl,
    });
  }
  for (const report of session.scrapReports) {
    events.push({
      id: `scrap-${report.id}`,
      at: report.createdAt,
      kind: "scrap",
      event: "דיווח פסולים",
      reason: [report.jobItemName, report.description].filter(Boolean).join(" · ") || null,
      minutes: null,
      worker: report.reporterName,
      mark: report.status === "new" ? { text: "ממתין לאישור", tone: "due" } : null,
      imageUrl: report.imageUrl,
    });
  }
  return events.sort((a, b) => a.at.localeCompare(b.at));
}

export type StripPart = { kind: "production" | "setup" | "stoppage" | "idle"; start: number; end: number; label: string };

/**
 * The time strip along the clock: production / setup / stoppage segments, and "idle" for the gaps and for statuses
 * outside the three machine states. Parts are clipped to [startTs, endTs].
 */
export function buildTimeStrip(segments: TimelineSegmentLike[], statuses: StatusDefinition[], startTs: number, endTs: number): StripPart[] {
  if (!(endTs > startTs)) return [];
  const parts: StripPart[] = [];
  let cursor = startTs;
  const sorted = [...segments].sort((a, b) => a.start - b.start);
  for (const segment of sorted) {
    const start = Math.max(startTs, segment.start);
    const end = Math.min(endTs, segment.end);
    if (end <= start) continue;
    if (start > cursor) parts.push({ kind: "idle", start: cursor, end: start, label: "ללא סטטוס" });
    const state = machineStateOf(segment.status, statuses);
    parts.push({ kind: state ?? "idle", start: Math.max(start, cursor), end, label: segment.label });
    cursor = Math.max(cursor, end);
  }
  if (cursor < endTs) parts.push({ kind: "idle", start: cursor, end: endTs, label: "ללא סטטוס" });
  return parts.filter((part) => part.end > part.start);
}
