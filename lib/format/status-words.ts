/**
 * One status vocabulary (admin UX spec §3.4). Exceptions only: the words in `rendered` may appear on screen,
 * the words in `neverRendered` are normal states that render nothing (R4).
 * StatusMark (components/kit/data/status-mark.tsx) reads the tone from here.
 */

import type { DisplayTone } from "./display";

export type StatusDomain = "jobs" | "sessions" | "floorReports" | "finance" | "procurement" | "attendance" | "complaints" | "users";

export type StatusWord = { text: string; tone: DisplayTone };

export const STATUS_WORDS = {
  jobs: {
    late: (days: number): StatusWord => ({ text: `באיחור ${days} ימ׳`, tone: "late" }),
    dueToday: { text: "היום", tone: "due" } as StatusWord,
    notReleased: { text: "לא שוחרר", tone: "due" } as StatusWord,
    missingSetup: { text: "חסרה הגדרה", tone: "due" } as StatusWord,
    openMalfunction: { text: "תקלה פתוחה", tone: "late" } as StatusWord,
    waitingRelease: { text: "ממתין לשחרור", tone: "neutral" } as StatusWord,
  },
  sessions: {
    autoClosed: { text: "נסגרה אוטומטית", tone: "neutral" } as StatusWord,
    scrapOverThreshold: { text: "פסולים מעל סף", tone: "late" } as StatusWord,
    belowStandard: { text: "מתחת לתקן", tone: "due" } as StatusWord,
  },
  floorReports: {
    openFor: (minutes: number): StatusWord => ({ text: `פתוחה ${minutes} דק׳`, tone: minutes > 60 ? "late" : "due" }),
    awaitingApproval: { text: "ממתין לאישור", tone: "due" } as StatusWord,
  },
  finance: {
    lateDays: (days: number): StatusWord => ({ text: `באיחור ${days} ימ׳`, tone: days > 30 ? "late" : "due" }),
    pastDue: { text: "עבר פירעון", tone: "late" } as StatusWord,
  },
  procurement: {
    noUnit: { text: "ללא יחידה", tone: "due" } as StatusWord,
    noCurrency: { text: "ללא מטבע", tone: "due" } as StatusWord,
    supplierMatch: { text: "התאמה לפי ספק", tone: "due" } as StatusWord,
  },
  attendance: {
    toCheck: { text: "לבדיקה", tone: "due" } as StatusWord,
    missingExit: { text: "חסרה יציאה", tone: "late" } as StatusWord,
    over12h: { text: "מעל 12 ש׳", tone: "late" } as StatusWord,
    onShift: { text: "במשמרת", tone: "neutral" } as StatusWord,
  },
  complaints: {
    isNew: { text: "חדשה", tone: "due" } as StatusWord,
    openDays: (days: number): StatusWord => ({ text: `פתוחה ${days} ימים`, tone: days > 14 ? "late" : days > 7 ? "due" : "neutral" }),
  },
  users: {
    inviteExpired: { text: "הזמנה פגה", tone: "due" } as StatusWord,
    noLoginDays: (days: number): StatusWord => ({ text: `לא התחבר ${days} ימים`, tone: "neutral" }),
  },
} as const;

/** Normal states that are never rendered (R4). */
export const NEVER_RENDERED: Record<StatusDomain, readonly string[]> = {
  jobs: ["פעיל", "בייצור"],
  sessions: ["הושלמה"],
  floorReports: ["טופלה"],
  finance: ["תקין", "חשבונית לקוח"],
  procurement: [],
  attendance: ["תקין"],
  complaints: ["סגורה"],
  users: ["פעיל"],
};

/** True when the word is a normal state that should render nothing. */
export const isNormalState = (domain: StatusDomain, text: string | null | undefined) =>
  !text || NEVER_RENDERED[domain].includes(text.trim());
