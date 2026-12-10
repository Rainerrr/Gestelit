/**
 * Clock in/out file import for the Connecteam pilot (or any time clock export).
 * Local times are Asia/Jerusalem. One row = one punch (clock in + optional clock out).
 *
 * Recognised headers (Hebrew or English, any order):
 *   worker code        : "קוד עובד" | "worker_code" | "code"
 *   external HR id     : "מזהה עובד" | "employee_id" | "external_hr_id" | "connecteam_id"
 *   punch id (optional): "מזהה רשומה" | "external_id" | "entry_id" | "id"
 *   date               : "תאריך" | "date"
 *   clock in           : "כניסה" | "שעת כניסה" | "clock_in" | "start" | "in"
 *   clock out          : "יציאה" | "שעת יציאה" | "clock_out" | "end" | "out"
 * Dates: YYYY-MM-DD, DD/MM/YYYY, DD.MM.YYYY, DD/MM/YY. Times: HH:MM[:SS].
 * A clock-in/out cell may also carry its own date ("10/12/2026 07:00").
 * A clock-out earlier than the clock-in is the next day (night shift).
 */

export type ParsedPunch = {
  line: number;
  workerCode: string | null;
  externalHrId: string | null;
  externalId: string;
  workDate: string;
  clockInAt: string;
  clockOutAt: string | null;
};

export type CsvParseError = { line: number; error: string };

const HEADER_ALIASES: Record<string, string[]> = {
  workerCode: ["קוד עובד", "מספר עובד", "worker_code", "worker code", "code"],
  externalHrId: ["מזהה עובד", "employee_id", "employee id", "external_hr_id", "connecteam_id", "user_id"],
  externalId: ["מזהה רשומה", "external_id", "entry_id", "id"],
  date: ["תאריך", "date"],
  clockIn: ["כניסה", "שעת כניסה", "clock_in", "clock in", "start", "in"],
  clockOut: ["יציאה", "שעת יציאה", "clock_out", "clock out", "end", "out"],
};

const normalizeHeader = (value: string) =>
  value.replace(/^﻿/, "").trim().toLowerCase().replace(/\s+/g, " ");

/** Split one CSV line, honouring double quotes. */
export const splitCsvLine = (line: string, delimiter: string): string[] => {
  const cells: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (ch === '"') {
        quoted = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === delimiter) {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
};

const detectDelimiter = (headerLine: string) => {
  const counts = [",", ";", "\t"].map((d) => ({ d, n: splitCsvLine(headerLine, d).length }));
  counts.sort((a, b) => b.n - a.n);
  return counts[0].d;
};

/** Offset (ms) of Asia/Jerusalem from UTC at a given instant. */
const jerusalemOffsetMs = (utcMs: number) => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Jerusalem",
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - utcMs;
};

/** Convert an Asia/Jerusalem wall-clock date+time to a UTC ISO string. */
export const israelLocalToUtc = (date: string, time: string): string => {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm, ss = 0] = time.split(":").map(Number);
  const wall = Date.UTC(y, m - 1, d, hh, mm, ss);
  let utc = wall - jerusalemOffsetMs(wall);
  utc = wall - jerusalemOffsetMs(utc);
  return new Date(utc).toISOString();
};

/** Parse a date cell into YYYY-MM-DD, or null. */
export const parseDateCell = (value: string): string | null => {
  const v = value.trim();
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v);
  let y: number, m: number, d: number;
  if (match) {
    [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  } else {
    match = /^(\d{1,2})[/.](\d{1,2})[/.](\d{2}|\d{4})$/.exec(v);
    if (!match) return null;
    d = Number(match[1]);
    m = Number(match[2]);
    y = Number(match[3].length === 2 ? `20${match[3]}` : match[3]);
  }
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
};

const parseTimeCell = (value: string): string | null => {
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  const s = Number(match[3] ?? 0);
  if (h > 23 || m > 59 || s > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
};

/** "07:00" or "10/12/2026 07:00" or "2026-12-10T07:00" -> {date?, time}. */
const parseStampCell = (value: string): { date: string | null; time: string } | null => {
  const v = value.trim().replace("T", " ");
  if (!v) return null;
  const pieces = v.split(/\s+/);
  if (pieces.length === 1) {
    const time = parseTimeCell(pieces[0]);
    return time ? { date: null, time } : null;
  }
  const date = parseDateCell(pieces[0]);
  const time = parseTimeCell(pieces[1]);
  return date && time ? { date, time } : null;
};

const addDays = (date: string, days: number) => {
  const t = new Date(`${date}T12:00:00Z`).getTime() + days * 86400000;
  return new Date(t).toISOString().slice(0, 10);
};

export const MAX_IMPORT_ROWS = 5000;

export const parseAttendanceCsv = (
  text: string,
): { punches: ParsedPunch[]; errors: CsvParseError[] } => {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const headerIndex = lines.findIndex((l) => l.trim().length > 0);
  if (headerIndex < 0) return { punches: [], errors: [{ line: 0, error: "EMPTY_FILE" }] };

  const delimiter = detectDelimiter(lines[headerIndex]);
  const headers = splitCsvLine(lines[headerIndex], delimiter).map(normalizeHeader);
  const column: Record<string, number> = {};
  for (const [key, aliases] of Object.entries(HEADER_ALIASES)) {
    const idx = headers.findIndex((h) => aliases.includes(h));
    if (idx >= 0) column[key] = idx;
  }
  if (column.workerCode === undefined && column.externalHrId === undefined) {
    return { punches: [], errors: [{ line: headerIndex + 1, error: "MISSING_WORKER_COLUMN" }] };
  }
  if (column.clockIn === undefined) {
    return { punches: [], errors: [{ line: headerIndex + 1, error: "MISSING_CLOCK_IN_COLUMN" }] };
  }

  const punches: ParsedPunch[] = [];
  const errors: CsvParseError[] = [];
  const seen = new Set<string>();

  for (let i = headerIndex + 1; i < lines.length; i += 1) {
    if (!lines[i].trim()) continue;
    const lineNo = i + 1;
    if (punches.length + errors.length >= MAX_IMPORT_ROWS) {
      errors.push({ line: lineNo, error: "TOO_MANY_ROWS" });
      break;
    }
    const cells = splitCsvLine(lines[i], delimiter);
    const cell = (key: string) => (column[key] === undefined ? "" : (cells[column[key]] ?? "").trim());

    const workerCode = cell("workerCode") || null;
    const externalHrId = cell("externalHrId") || null;
    if (!workerCode && !externalHrId) {
      errors.push({ line: lineNo, error: "MISSING_WORKER" });
      continue;
    }

    const rowDate = cell("date") ? parseDateCell(cell("date")) : null;
    if (cell("date") && !rowDate) {
      errors.push({ line: lineNo, error: "INVALID_DATE" });
      continue;
    }
    const inStamp = parseStampCell(cell("clockIn"));
    if (!inStamp) {
      errors.push({ line: lineNo, error: "INVALID_CLOCK_IN" });
      continue;
    }
    const inDate = inStamp.date ?? rowDate;
    if (!inDate) {
      errors.push({ line: lineNo, error: "MISSING_DATE" });
      continue;
    }
    const clockInAt = israelLocalToUtc(inDate, inStamp.time);

    let clockOutAt: string | null = null;
    if (cell("clockOut")) {
      const outStamp = parseStampCell(cell("clockOut"));
      if (!outStamp) {
        errors.push({ line: lineNo, error: "INVALID_CLOCK_OUT" });
        continue;
      }
      let outDate = outStamp.date ?? inDate;
      if (!outStamp.date && outStamp.time < inStamp.time) outDate = addDays(inDate, 1);
      clockOutAt = israelLocalToUtc(outDate, outStamp.time);
      const hours = (Date.parse(clockOutAt) - Date.parse(clockInAt)) / 3600000;
      if (hours < 0) {
        errors.push({ line: lineNo, error: "CLOCK_OUT_BEFORE_IN" });
        continue;
      }
      if (hours > 24) {
        errors.push({ line: lineNo, error: "SHIFT_OVER_24H" });
        continue;
      }
    }

    const workerKey = externalHrId ? `hr:${externalHrId}` : `code:${workerCode}`;
    const externalId = cell("externalId") || `csv:${workerKey}:${inDate}T${inStamp.time}`;
    if (seen.has(externalId)) {
      errors.push({ line: lineNo, error: "DUPLICATE_ROW" });
      continue;
    }
    seen.add(externalId);

    punches.push({ line: lineNo, workerCode, externalHrId, externalId, workDate: inDate, clockInAt, clockOutAt });
  }

  return { punches, errors };
};

export const CSV_ERROR_LABELS: Record<string, string> = {
  EMPTY_FILE: "הקובץ ריק",
  MISSING_WORKER_COLUMN: "חסרה עמודת קוד עובד או מזהה עובד",
  MISSING_CLOCK_IN_COLUMN: "חסרה עמודת כניסה",
  MISSING_WORKER: "חסר קוד עובד",
  INVALID_DATE: "תאריך לא תקין",
  MISSING_DATE: "חסר תאריך",
  INVALID_CLOCK_IN: "שעת כניסה לא תקינה",
  INVALID_CLOCK_OUT: "שעת יציאה לא תקינה",
  CLOCK_OUT_BEFORE_IN: "יציאה לפני כניסה",
  SHIFT_OVER_24H: "משמרת ארוכה מ-24 שעות",
  DUPLICATE_ROW: "שורה כפולה",
  TOO_MANY_ROWS: "יותר מדי שורות בקובץ אחד",
  UNKNOWN_WORKER: "עובד לא נמצא",
};
