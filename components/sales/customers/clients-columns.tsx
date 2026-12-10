"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { count as formatCount, date as formatDate, daysFromToday, since, shortDate } from "@/lib/sales/format";
import type { ClientListRow, ClientSort } from "@/lib/sales/data/clients";
import { NEVER_CONTACTED_LABEL } from "@/lib/sales/labels";
import { MoneyCell, IdCell, LockedValue, UnavailableValue } from "@/components/sales/ui/cells";
import type { DataColumn } from "@/components/sales/ui/data-table";
import { DueDot, OwnerBadge } from "@/components/sales/ui/pills";
import { toneText } from "@/components/sales/ui/tokens";

/**
 * Columns of the customer list (spec §4.6), start → end: לקוח · מנהל לקוח · קשר אחרון · הבא · עבודות פתוחות ·
 * חשבוניות 12 ח׳ (from xl; hidden at the 1093px floor) · [דווח]. Money and job cells are locked ("— 🔒") on rows the viewer may not see (H13), so the
 * columns never move. Columns the server cannot fill yet (before the §9 migration) render "—".
 */

export const clientHref = (row: Pick<ClientListRow, "client_ref">) => `/sales/clients/${encodeURIComponent(row.client_ref)}`;

/** A rep on someone else's customer: jobs and money are hidden. */
export const isLockedRow = (row: ClientListRow, isManager: boolean) =>
  row.access ? row.access === "limited" : !isManager && row.is_mine === false;

/** More than 90 days without contact (amber text, H14). */
export const isStale = (row: ClientListRow) => (row.days_since_contact ?? 0) > 90;

/** "3 ימים · שיחה 3" for the last contact; null when nothing was logged (shown as NEVER_CONTACTED_LABEL). */
export function lastContactText(row: ClientListRow) {
  if (!row.last_contact_at) return null;
  const when = since(row.last_contact_at);
  return row.last_touch_label ? `${when} · ${row.last_touch_label}` : when;
}

/**
 * A rep on someone else's customer: that owner's callback/next step is not the viewer's to act on, so "הבא"
 * shows "—" (spec §4.6 wireframe) and never paints red/amber overdue signals into the rep's list.
 */
export const hidesNext = (row: ClientListRow, isManager: boolean) => !isManager && (row.access === "limited" || row.is_mine === false);

/** The callback label shared by the desktop cell and the phone row (H15): "חזרה היום" today, else "חזרה 12.12". */
export function callbackInfo(row: ClientListRow): { text: string; due: "late" | "today" | null } | null {
  if (!row.next_action_date) return null;
  const diff = daysFromToday(row.next_action_date);
  if (diff === 0) return { text: "חזרה היום", due: "today" };
  return { text: `חזרה ${shortDate(row.next_action_date)}`, due: diff !== null && diff < 0 ? "late" : null };
}

/** Callback date (red when late, amber today) or the next-step text; "—" on rows the viewer does not own (rep). */
export function NextCell({ row, isManager }: { row: ClientListRow; isManager: boolean }) {
  if (hidesNext(row, isManager)) return <span className="text-muted-foreground">—</span>;
  const callback = callbackInfo(row);
  if (callback) {
    if (callback.due) return <DueDot due={callback.due} label={callback.text} />;
    return <span className="tabular-nums">{callback.text}</span>;
  }
  if (row.next_action) return <span className="truncate" title={row.next_action}>{row.next_action}</span>;
  return <span className="text-muted-foreground">—</span>;
}

export function LastContactCell({ row, available }: { row: ClientListRow; available: boolean }) {
  if (!available) return <UnavailableValue />;
  const text = lastContactText(row);
  if (!text) return <span className="truncate text-muted-foreground">{NEVER_CONTACTED_LABEL}</span>;
  return (
    <time dateTime={row.last_contact_at ?? undefined} title={formatDate(row.last_contact_at)} className={cn("truncate", isStale(row) && toneText.warning)}>
      {text}
    </time>
  );
}

export function OpenJobsCell({ row, locked, available }: { row: ClientListRow; locked: boolean; available: boolean }) {
  if (locked) return <LockedValue />;
  if (!available || row.open_jobs === null) return <UnavailableValue />;
  // H14: the late count always carries the word "באיחור", never colour alone.
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap tabular-nums">
      {formatCount(row.open_jobs)}
      {row.late_jobs ? (
        <>
          <span aria-hidden className="text-muted-foreground">·</span>
          <span className={cn("text-[12px]", toneText.danger)}>{formatCount(row.late_jobs)} באיחור</span>
        </>
      ) : null}
    </span>
  );
}

export function InvoicedCell({ row, locked, available }: { row: ClientListRow; locked: boolean; available: boolean }) {
  if (locked) return <MoneyCell value={null} locked />;
  if (!available || row.invoiced_12m === null) return <UnavailableValue />;
  const primary = row.invoiced_12m_primary;
  if (!primary) return <MoneyCell value={0} className="text-muted-foreground" />;
  const others = row.invoiced_12m.slice(1).filter((item) => item.amount !== null);
  return (
    <span className="inline-flex items-center gap-1" title={others.length ? row.invoiced_12m.map((item) => `${item.amount ?? "—"} ${item.currency}`).join(" · ") : undefined}>
      <MoneyCell value={primary.amount} currency={primary.currency} />
      {others.length ? <span className="text-[12px] text-muted-foreground">+{others.length}</span> : null}
    </span>
  );
}

export type ClientColumnOptions = {
  isManager: boolean;
  canWrite: boolean;
  capabilities: { lastContact: boolean; openJobs: boolean; invoiced12m: boolean };
  /** Whether the invoice order may be requested (reps: not on כל הלקוחות). */
  invoicedSortable: boolean;
  reportHref: (row: ClientListRow) => string;
  /** "הלקוחות שלי": every row is the viewer's, so the owner column is left out (R4, kill list: no "שלי" pills). */
  hideOwner?: boolean;
};

/**
 * Owner as plain text (R3/R4): the viewer's own rows stay blank (ownership is the normal state, never a purple
 * "שלי" pill); someone else's show the name; no owner says so in muted words.
 */
export function OwnerText({ row }: { row: ClientListRow }) {
  if (row.is_mine) return null;
  return <OwnerBadge mine={false} name={row.owner_name} />;
}

/** Column key → server sort. */
export const SORT_BY_COLUMN: Record<string, ClientSort> = { customer: "name", last_contact: "last_contact", invoiced: "invoiced" };
export const COLUMN_BY_SORT: Record<ClientSort, { key: string; dir: "asc" | "desc" }> = {
  name: { key: "customer", dir: "asc" },
  last_contact: { key: "last_contact", dir: "asc" },
  invoiced: { key: "invoiced", dir: "desc" },
};

export function clientColumns({ isManager, canWrite, capabilities, invoicedSortable, reportHref, hideOwner }: ClientColumnOptions): DataColumn<ClientListRow>[] {
  const columns: DataColumn<ClientListRow>[] = [
    {
      key: "customer",
      header: "לקוח",
      sortable: true,
      cell: (row) => (
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium">{row.name}</span>
          {row.code !== null && row.code !== undefined ? <IdCell value={row.code} className="shrink-0 text-[12px] text-muted-foreground" /> : null}
        </span>
      ),
    },
    ...(hideOwner ? [] : [{
      key: "owner",
      header: "מנהל לקוח",
      width: 120,
      cell: (row: ClientListRow) => <OwnerText row={row} />,
    } satisfies DataColumn<ClientListRow>]),
    {
      key: "last_contact",
      header: "קשר אחרון",
      width: 150,
      sortable: capabilities.lastContact,
      cell: (row) => <LastContactCell row={row} available={capabilities.lastContact} />,
    },
    {
      key: "next",
      header: "הבא",
      width: 130,
      // Always shown: an overdue callback is the reason to open this list.
      cell: (row) => <NextCell row={row} isManager={isManager} />,
    },
    {
      key: "open_jobs",
      header: "עבודות פתוחות",
      width: 104,
      cell: (row) => <OpenJobsCell row={row} locked={isLockedRow(row, isManager)} available={capabilities.openJobs} />,
    },
    {
      key: "invoiced",
      header: "חשבוניות 12 ח׳",
      width: 124,
      // Below xl (the 1093px laptop floor) the fixed columns would squeeze the customer name and code; the money
      // column goes first (it is on the customer page, and the list is for finding who needs a call).
      hideBelow: "xl",
      sortable: invoicedSortable && capabilities.invoiced12m,
      cell: (row) => <InvoicedCell row={row} locked={isLockedRow(row, isManager)} available={capabilities.invoiced12m} />,
    },
  ];
  if (canWrite)
    columns.push({
      key: "report",
      header: <span className="sr-only">דיווח</span>,
      width: 76,
      align: "end",
      cell: (row) => (
        <Button asChild variant="ghost" className="h-9 px-3">
          <Link href={reportHref(row)} scroll={false} aria-label={`דווח על ${row.name}`}>דווח</Link>
        </Button>
      ),
    });
  return columns;
}
