"use client";

import Link from "next/link";
import { cn } from "@/lib/utils";
import { ownerOf } from "@/lib/sales/labels";
import { daysFromToday, relative, shortDate, time, dateTime } from "@/lib/sales/format";
import type { ActivityView } from "@/lib/sales/data/activity";
import { DueDot } from "@/components/sales/ui/pills";
import { OutcomeText } from "@/components/sales/outcome-text";
import { tokens } from "@/components/sales/ui/tokens";

/** Small pieces shared by the table columns, the phone row and the expanded row of /sales/activity. */

export const customerHref = (row: ActivityView) => (row.clientRef ? `/sales/clients/${encodeURIComponent(row.clientRef)}` : null);

/** "של X" only when the owner is someone other than the logger (spec §3.3, §4.5 AC). */
export const ownerSubline = (row: ActivityView) => {
  if (!row.ownerName) return null;
  const differs = row.ownerId && row.loggerId ? row.ownerId !== row.loggerId : row.ownerName !== row.loggerName;
  return differs ? ownerOf(row.ownerName) : null;
};

/** The customer name: the only link in a row (row clicks toggle the expansion). */
export function CustomerLink({ row, className }: { row: ActivityView; className?: string }) {
  const href = customerHref(row);
  if (!href) return <span className={cn("block truncate font-medium", className)}>{row.customerName}</span>;
  return (
    <Link href={href} onClick={(event) => event.stopPropagation()} className={cn("block truncate font-medium hover:underline", tokens.focusRing, className)}>
      {row.customerName}
    </Link>
  );
}

/** Table date: relative under 7 days ("היום 10:42"), else "9.12 10:42"; the full date in the title (H15). */
export function ActivityDate({ at }: { at: string }) {
  const diff = daysFromToday(at);
  const label = diff !== null && diff > -7 && diff <= 0 ? relative(at) : `${shortDate(at)} ${time(at)}`.trim();
  return <time dateTime={at} title={dateTime(at)} className="tabular-nums">{label}</time>;
}

const OPEN_STATUSES = new Set(["new", "open", "follow_up"]);

/**
 * Callback date (H14: colour + text). On an open follow-up: past its date = red dot + the date; due today = amber
 * dot + "היום" (the Today / Jobs treatment), the date in the title. Otherwise plain text.
 */
export function CallbackDate({ row, prefix }: { row: ActivityView; prefix?: string }) {
  if (!row.callbackDate) return <span className="text-muted-foreground">—</span>;
  const withPrefix = (value: string) => (prefix ? `${prefix} ${value}` : value);
  const text = withPrefix(shortDate(row.callbackDate));
  const diff = daysFromToday(row.callbackDate);
  const open = OPEN_STATUSES.has(String(row.status)) && diff !== null;
  if (open && diff < 0) return <DueDot due="late" label={text} className="whitespace-nowrap tabular-nums" />;
  if (open && diff === 0)
    return (
      <span title={dateTime(row.callbackDate)} className="inline-flex">
        <DueDot due="today" label={withPrefix("היום")} className="whitespace-nowrap" />
      </span>
    );
  return <span className="whitespace-nowrap tabular-nums" title={dateTime(row.callbackDate)}>{text}</span>;
}

/**
 * מצב column: the outcome when the row has one, else the status (spec §4.5), as plain text (admin §1.9: no per-row
 * normal-state pills). Never a button here.
 */
export function StatusCell({ row, className }: { row: ActivityView; className?: string }) {
  return <OutcomeText row={row} className={className} />;
}
