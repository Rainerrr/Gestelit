"use client";

import {
  complaintCategoryLabels,
  complaintStatusLabels,
  isComplaintCategory,
  isComplaintStatus,
  type ComplaintStatus,
} from "@/lib/complaints/rules";
import { STATUS_WORDS } from "@/lib/format/status-words";
import { date, dateTime, daysFromToday } from "@/lib/format/display";
import { StatusMark } from "@/components/kit/data/status-mark";
import { cn } from "@/lib/utils";

/** Shared bits of the employee-complaints screens (admin spec §5.20). No AI anywhere here (A6). */

export type ComplaintHandler = { id: string; full_name: string };

/** Kept for the QR poster pages (complaints and stations), which import it. */
export const neutralButton = "bg-foreground text-background can-hover:hover:bg-foreground/90";
export const fieldFocus = "focus-visible:ring-foreground/30";
export const nativeSelect =
  "h-9 w-full rounded-md border border-input bg-card px-3 text-[16px] lg:text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
/** Toolbar select (h-8, content width) for the list's filter row, inline with the period chips. */
export const toolbarSelect =
  "h-8 w-auto max-w-[12rem] rounded-md border border-input bg-card ps-2.5 pe-2 text-[16px] lg:text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export const OPEN_STATUSES: readonly ComplaintStatus[] = ["new", "received", "in_progress"];
export const isOpenStatus = (status: string) => (OPEN_STATUSES as readonly string[]).includes(status);

export const categoryLabel = (category: string) =>
  isComplaintCategory(category) ? complaintCategoryLabels[category] : category;

export const statusLabel = (status: string) => (isComplaintStatus(status) ? complaintStatusLabels[status] : status);

/** Whole days a complaint has been open (null once resolved or closed). */
export const daysOpen = (createdAt: string, status: string, now: Date = new Date()) => {
  if (!isOpenStatus(status)) return null;
  const days = daysFromToday(createdAt, now);
  return days === null ? null : Math.max(0, -days);
};

/** "פתוחה 9 ימים" (amber > 7, red > 14). */
export function DaysOpen({ createdAt, status, className }: { createdAt: string; status: string; className?: string }) {
  const days = daysOpen(createdAt, status);
  if (days === null) return null;
  const word = STATUS_WORDS.complaints.openDays(days);
  if (word.tone === "neutral")
    return <span className={cn("num text-[13px]", className)}>{days === 0 ? "היום" : days === 1 ? "יום אחד" : `${days} ימים`}</span>;
  return <StatusMark text={`${days} ימים`} tone={word.tone === "late" ? "late" : "due"} title={word.text} className={className} />;
}

/**
 * Status word for the list. "חדשה" is the exception (amber dot + word); an open case says its step in plain text
 * (התקבלה, בטיפול) so the two stay apart; a closed case reads muted (טופלה, סגורה), so the row never looks like
 * data that failed to load. How long a case is open is its own column (DaysOpen), not folded into this word.
 */
export function ComplaintStatusWord({ status, className }: { status: string; createdAt?: string; className?: string }) {
  if (status === "new") return <StatusMark text={STATUS_WORDS.complaints.isNew.text} tone="due" className={className} />;
  return <span className={cn("whitespace-nowrap text-[13px]", !isOpenStatus(status) && "text-muted-foreground", className)}>{statusLabel(status)}</span>;
}

/** Kept for compatibility: a plain status label. */
export const ComplaintStatusBadge = ({ status, className }: { status: string; className?: string }) => (
  <span className={cn("whitespace-nowrap", className)}>{statusLabel(status)}</span>
);

/** "9.12.2026 10:42" in Israel time (display.ts, the one date format: no zero padding). */
export const formatComplaintDate = (iso: string | null | undefined, withTime = true) => {
  if (!iso) return "—";
  return withTime ? dateTime(iso) : date(iso);
};

/** The worker's name without the "(code)" suffix the API adds: "מורן דהן (9006)" → "מורן דהן". */
export const plainWorkerName = (name: string | null | undefined) => (name ?? "").replace(/\s*\([^()]*\)\s*$/, "").trim() || null;

/** Loose name match for the "name ≠ worker code" flag: same words, any order, ignoring punctuation. */
export const namesDiffer = (a: string | null | undefined, b: string | null | undefined) => {
  if (!a?.trim() || !b?.trim()) return false;
  const words = (value: string) => value.replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean).map((w) => w.toLowerCase());
  const left = words(a);
  const right = new Set(words(b));
  return !left.some((word) => right.has(word));
};
