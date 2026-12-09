"use client";

import { Paperclip } from "lucide-react";
import { TouchPill } from "@/components/sales/ui/pills";
import { dateTime, time } from "@/lib/sales/format";
import type { ActivityView } from "@/lib/sales/data/activity";
import { CallbackDate, CustomerLink, StatusCell, ownerSubline } from "./activity-cells";

/**
 * Phone row of /sales/activity (spec §4.5 phone wireframe), under a sticky day header:
 *   customer ........ 10:42
 *   status · touch   של X
 *   note (2 lines)
 *   חזרה 12.12 · רשם/ה: X
 * Tap = expand in place (DataTable); the customer name is the only link.
 */
export function ActivityMobileRow({ row, showLogger }: { row: ActivityView; showLogger: boolean }) {
  const subline = ownerSubline(row);
  const hasMeta = Boolean(row.callbackDate) || showLogger || row.attachments.length > 0;
  return (
    <div className="min-w-0 space-y-1 text-[15px]">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <CustomerLink row={row} className="min-w-0 flex-1" />
        <time dateTime={row.at} title={dateTime(row.at)} className="shrink-0 text-[13px] tabular-nums text-muted-foreground">{time(row.at)}</time>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <StatusCell row={row} />
        <span aria-hidden className="text-muted-foreground">·</span>
        <TouchPill type={row.type} seq={row.touchNo} label={row.touchLabel} />
        {subline ? <span className="truncate text-[13px] text-muted-foreground">{subline}</span> : null}
      </div>
      {row.note ? <p className="line-clamp-2 whitespace-pre-line break-words">{row.note}</p> : null}
      {hasMeta ? (
        <p className="flex flex-wrap items-center gap-x-1.5 text-[13px] text-muted-foreground">
          {row.callbackDate ? <CallbackDate row={row} prefix="חזרה" /> : null}
          {row.callbackDate && showLogger ? <span aria-hidden>·</span> : null}
          {showLogger ? <span>רשם/ה: {row.loggerName}</span> : null}
          {row.attachments.length ? (
            <span className="inline-flex items-center gap-0.5" aria-label={`${row.attachments.length} קבצים`}>
              <Paperclip className="h-3 w-3" aria-hidden />
              {row.attachments.length}
            </span>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
