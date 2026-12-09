"use client";

import { Paperclip } from "lucide-react";
import { TouchPill } from "@/components/sales/ui/pills";
import { dateTime, time } from "@/lib/sales/format";
import type { ActivityView } from "@/lib/sales/data/activity";
import { CallbackDate, CustomerLink, StatusCell, ownerSubline } from "./activity-cells";

/**
 * Phone row of /sales/activity (spec §4.5 phone wireframe, tightened to H8's row height), under a sticky day header:
 *   customer ............ רשם/ה · 10:42
 *   status · touch · חזרה 12.12 · של X
 *   note (up to 2 lines)
 * Three lines instead of four: the logger sits beside the time and חזרה joins the status line, so a row with a
 * one-line note is 96px (24px padding + 20 + 4 + 24 + 4 + 20). Tap = expand in place (DataTable); the customer name
 * is the only link.
 */
export function ActivityMobileRow({ row, showLogger }: { row: ActivityView; showLogger: boolean }) {
  const subline = ownerSubline(row);
  const files = row.attachments.length;
  return (
    <div className="min-w-0 space-y-1 text-[15px] leading-5">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <CustomerLink row={row} className="min-w-0 flex-1" />
        <span className="flex min-w-0 max-w-[50%] shrink-0 items-center gap-1.5 text-[13px] text-muted-foreground">
          {files ? (
            <span className="inline-flex shrink-0 items-center gap-0.5" aria-label={`${files} קבצים`}>
              <Paperclip className="h-3 w-3" aria-hidden />
              {files}
            </span>
          ) : null}
          {showLogger ? (
            <span className="truncate" title={`רשם/ה: ${row.loggerName}`}>
              <span className="sr-only">רשם/ה: </span>
              {row.loggerName}
            </span>
          ) : null}
          {showLogger ? <span aria-hidden>·</span> : null}
          <time dateTime={row.at} title={dateTime(row.at)} className="shrink-0 tabular-nums">{time(row.at)}</time>
        </span>
      </div>
      <div className="flex min-w-0 items-center gap-x-2 overflow-hidden">
        <span className="shrink-0"><StatusCell row={row} /></span>
        <span aria-hidden className="shrink-0 text-muted-foreground">·</span>
        <span className="shrink-0"><TouchPill type={row.type} seq={row.touchNo} label={row.touchLabel} /></span>
        {row.callbackDate ? (
          <>
            <span aria-hidden className="shrink-0 text-muted-foreground">·</span>
            <span className="shrink-0 text-[13px] text-muted-foreground"><CallbackDate row={row} prefix="חזרה" /></span>
          </>
        ) : null}
        {subline ? <span className="min-w-0 truncate text-[13px] text-muted-foreground">{subline}</span> : null}
      </div>
      {row.note ? <p data-activity-note className="line-clamp-2 whitespace-pre-line break-words">{row.note}</p> : null}
    </div>
  );
}
