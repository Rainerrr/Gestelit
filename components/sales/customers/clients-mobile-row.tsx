"use client";

import Link from "next/link";
import { NotebookPen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { count as formatCount } from "@/lib/sales/format";
import { NEVER_CONTACTED_LABEL, NO_OWNER_LABEL } from "@/lib/sales/labels";
import type { ClientListRow } from "@/lib/sales/data/clients";
import { OwnerBadge } from "@/components/sales/ui/pills";
import { toneText, tokens } from "@/components/sales/ui/tokens";
import { callbackInfo, clientHref, hidesNext, isLockedRow, isStale, lastContactText } from "./clients-columns";

/**
 * Phone row of the customer list (spec §4.6, 64px): name (+ the owner when it is not the viewer) on the first line,
 * "3 ימים · שיחה 3 · חזרה 12.12 · 2 עבודות · 1 באיחור" under it, and a 44px report button at the end.
 * Job counts never show on locked rows; a rep sees no callback on someone else's customer.
 */

const jobsText = (n: number) => (n === 1 ? "עבודה אחת" : `${n} עבודות`);

export function ClientsMobileRow({ row, isManager, canWrite, reportHref }: {
  row: ClientListRow;
  isManager: boolean;
  canWrite: boolean;
  reportHref: (row: ClientListRow) => string;
}) {
  const locked = isLockedRow(row, isManager);
  const contact = lastContactText(row);
  const callback = hidesNext(row, isManager) ? null : callbackInfo(row);
  const parts: { key: string; text: string; className?: string; late?: string }[] = [];
  parts.push({ key: "contact", text: contact ?? NEVER_CONTACTED_LABEL, className: isStale(row) ? toneText.warning : undefined });
  if (callback)
    parts.push({ key: "callback", text: callback.text, className: callback.due === "late" ? toneText.danger : callback.due === "today" ? toneText.warning : undefined });
  // H14: late is spelled out, not only coloured; "2 עבודות · 1 באיחור" wraps as one unit.
  if (!locked && row.open_jobs) parts.push({ key: "jobs", text: jobsText(row.open_jobs), late: row.late_jobs ? `${formatCount(row.late_jobs)} באיחור` : undefined });

  return (
    <div className="flex min-h-10 items-center gap-2">
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <Link href={clientHref(row)} className={cn("min-w-0 truncate text-[15px] font-medium", tokens.focusRing)}>{row.name}</Link>
          {/* Own rows show nothing (ownership is the normal state, no "שלי" pill); someone else's show the owner in
              muted text; no owner says so in words, never a bare "—". */}
          {row.is_mine ? null : (
            <span className="flex min-w-0 shrink-0 justify-end">
              {row.owner_name ? <OwnerBadge mine={false} name={row.owner_name} /> : <span className="text-[12px] text-muted-foreground">{NO_OWNER_LABEL}</span>}
            </span>
          )}
        </div>
        {/* Every part carries a leading "·"; the wrapper is shifted one separator past the clipped start edge, so
            the separator that opens each (wrapped) line is hidden and no line starts with a stray dot. */}
        <p className="min-w-0 overflow-hidden text-[13px] text-muted-foreground">
          <span className="-ms-4 flex flex-wrap items-center">
            {parts.map((part) => (
              <span key={part.key} className="inline-flex items-center whitespace-nowrap">
                <span aria-hidden className="inline-block w-4 text-center">·</span>
                <span className={part.className}>{part.text}</span>
                {part.late ? <><span aria-hidden className="inline-block w-4 text-center">·</span><span className={toneText.danger}>{part.late}</span></> : null}
              </span>
            ))}
          </span>
        </p>
      </div>
      {canWrite ? (
        <Button asChild variant="ghost" size="icon" className="h-11 w-11 shrink-0">
          <Link href={reportHref(row)} scroll={false} aria-label={`דווח על ${row.name}`}>
            <NotebookPen />
          </Link>
        </Button>
      ) : null}
    </div>
  );
}
