"use client";

import type { DataColumn } from "@/components/sales/ui/data-table";
import { TouchPill } from "@/components/sales/ui/pills";
import type { ActivityView } from "@/lib/sales/data/activity";
import { ActivityDate, CallbackDate, CustomerLink, StatusCell, ownerSubline } from "./activity-cells";

/**
 * Desktop columns of /sales/activity (spec §4.5), start → end:
 * תאריך 104 · לקוח + owner (same line) 172 · מהות 88 · מצב 104 · הערה (flex, min 200) · חזרה 80 (≥xl, else in the
 * expanded row) · רושם 104 (not in "רשמתי אני"). Fits 1093px at 125% zoom: fixed 572 + note ≥240 within ~812.
 * תאריך is 104 so the widest label ("אתמול 15:15", "30.11 15:15", ~75px at 13px) fits in full beside 24px padding.
 */
export function activityColumns({ showLogger }: { showLogger: boolean }): DataColumn<ActivityView>[] {
  const columns: DataColumn<ActivityView>[] = [
    {
      key: "at",
      header: "תאריך",
      width: 104,
      sortable: true,
      cell: (row) => <span className="whitespace-nowrap text-[13px] text-muted-foreground"><ActivityDate at={row.at} /></span>,
    },
    {
      key: "customer",
      header: "לקוח",
      width: 172,
      cell: (row) => {
        const subline = ownerSubline(row);
        return (
          // One line (compact 36px rows, R11): the name, then "של X" muted; both truncate, full text on hover.
          <span className="flex min-w-0 items-baseline gap-1.5" title={subline ? `${row.customerName} · ${subline}` : undefined}>
            <CustomerLink row={row} className="min-w-0" />
            {subline ? <span className="min-w-0 shrink-[2] truncate text-[12px] text-muted-foreground">{subline}</span> : null}
          </span>
        );
      },
    },
    {
      key: "touch",
      header: "מהות",
      width: 88,
      cell: (row) => <TouchPill type={row.type} seq={row.touchNo} label={row.touchLabel} />,
    },
    { key: "status", header: "מצב", width: 104, cell: (row) => <StatusCell row={row} /> },
    {
      key: "note",
      header: "הערה",
      // table-fixed: the flexible column takes the rest (≥240px at the 1093px floor with the widths above).
      // data-activity-note: the expanded row repeats the note only when this cell truncates it.
      cell: (row) => <span data-activity-note className="block truncate">{row.note || <span className="text-muted-foreground">—</span>}</span>,
    },
    {
      key: "callback",
      header: "חזרה",
      width: 80,
      hideBelow: "xl",
      cell: (row) => <span className="text-[13px]"><CallbackDate row={row} /></span>,
    },
  ];
  if (showLogger)
    columns.push({
      key: "logger",
      header: "רושם",
      width: 104,
      cell: (row) => <span className="block truncate text-[13px] text-muted-foreground">{row.loggerName}</span>,
    });
  return columns;
}
