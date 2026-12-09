"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { count as formatCount, date as formatDate, daysFromToday, since, shortDate } from "@/lib/sales/format";
import type { ClientListRow, ClientSort } from "@/lib/sales/data/clients";
import { MoneyCell, CodeChip, LockedValue, UnavailableValue } from "@/components/sales/ui/cells";
import type { DataColumn } from "@/components/sales/ui/data-table";
import { DueDot, OwnerBadge } from "@/components/sales/ui/pills";
import { toneDot, toneText } from "@/components/sales/ui/tokens";

/**
 * Columns of the customer list (spec §4.6), start → end: לקוח · מנהל לקוח · קשר אחרון · הבא · עבודות פתוחות ·
 * חשבוניות 12 ח׳ · [דווח]. Money and job cells are locked ("— 🔒") on rows the viewer may not see (H13), so the
 * columns never move. Columns the server cannot fill yet (before the §9 migration) render "—".
 */

export const clientHref = (row: Pick<ClientListRow, "client_ref">) => `/sales/clients/${encodeURIComponent(row.client_ref)}`;

/** A rep on someone else's customer: jobs and money are hidden. */
export const isLockedRow = (row: ClientListRow, isManager: boolean) =>
  row.access ? row.access === "limited" : !isManager && row.is_mine === false;

/** More than 90 days without contact (amber text, H14). */
export const isStale = (row: ClientListRow) => (row.days_since_contact ?? 0) > 90;

/** "3 ימים · שיחה 3" for the last contact; "אף פעם" when nothing was logged. */
export function lastContactText(row: ClientListRow) {
  if (!row.last_contact_at) return null;
  const when = since(row.last_contact_at);
  return row.last_touch_label ? `${when} · ${row.last_touch_label}` : when;
}

/** Callback date (red when late, amber today) or the next-step text. */
export function NextCell({ row }: { row: ClientListRow }) {
  if (row.next_action_date) {
    const diff = daysFromToday(row.next_action_date);
    if (diff !== null && diff < 0) return <DueDot due="late" label={`חזרה ${shortDate(row.next_action_date)}`} />;
    if (diff === 0) return <DueDot due="today" label="חזרה היום" />;
    return <span className="tabular-nums">חזרה {shortDate(row.next_action_date)}</span>;
  }
  if (row.next_action) return <span className="truncate" title={row.next_action}>{row.next_action}</span>;
  return <span className="text-muted-foreground">—</span>;
}

export function LastContactCell({ row, available }: { row: ClientListRow; available: boolean }) {
  if (!available) return <UnavailableValue />;
  const text = lastContactText(row);
  if (!text) return <span className="text-muted-foreground">אף פעם</span>;
  return (
    <time dateTime={row.last_contact_at ?? undefined} title={formatDate(row.last_contact_at)} className={cn("truncate", isStale(row) && toneText.warning)}>
      {text}
    </time>
  );
}

export function OpenJobsCell({ row, locked, available }: { row: ClientListRow; locked: boolean; available: boolean }) {
  if (locked) return <LockedValue />;
  if (!available || row.open_jobs === null) return <UnavailableValue />;
  return (
    <span className="inline-flex items-center gap-1.5 tabular-nums">
      {formatCount(row.open_jobs)}
      {row.late_jobs ? (
        <span className={cn("inline-flex items-center gap-1 text-[12px]", toneText.danger)} title={`${row.late_jobs} באיחור`}>
          ({formatCount(row.late_jobs)}
          <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", toneDot.danger)} />
          <span className="sr-only">באיחור</span>)
        </span>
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
};

/** Column key → server sort. */
export const SORT_BY_COLUMN: Record<string, ClientSort> = { customer: "name", last_contact: "last_contact", invoiced: "invoiced" };
export const COLUMN_BY_SORT: Record<ClientSort, { key: string; dir: "asc" | "desc" }> = {
  name: { key: "customer", dir: "asc" },
  last_contact: { key: "last_contact", dir: "asc" },
  invoiced: { key: "invoiced", dir: "desc" },
};

export function clientColumns({ isManager, canWrite, capabilities, invoicedSortable, reportHref }: ClientColumnOptions): DataColumn<ClientListRow>[] {
  const columns: DataColumn<ClientListRow>[] = [
    {
      key: "customer",
      header: "לקוח",
      sortable: true,
      cell: (row) => (
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium">{row.name}</span>
          <CodeChip code={row.code} className="shrink-0" />
        </span>
      ),
    },
    {
      key: "owner",
      header: "מנהל לקוח",
      width: 120,
      cell: (row) => <OwnerBadge mine={Boolean(row.is_mine)} name={row.owner_name} />,
    },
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
      hideBelow: "lg",
      cell: (row) => <NextCell row={row} />,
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
