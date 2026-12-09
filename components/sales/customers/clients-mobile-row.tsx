"use client";

import Link from "next/link";
import { NotebookPen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { daysFromToday, shortDate } from "@/lib/sales/format";
import type { ClientListRow } from "@/lib/sales/data/clients";
import { OwnerBadge } from "@/components/sales/ui/pills";
import { toneText, tokens } from "@/components/sales/ui/tokens";
import { clientHref, isLockedRow, isStale, lastContactText } from "./clients-columns";

/**
 * Phone row of the customer list (spec §4.6, 64px): name + owner badge on the first line,
 * "3 ימים · שיחה 3 · חזרה 12.12 · 2 עבודות" under it, and a 44px report button at the end.
 * Job counts never show on locked rows.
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
  const callbackDiff = row.next_action_date ? daysFromToday(row.next_action_date) : null;
  const parts: { key: string; text: string; className?: string }[] = [];
  parts.push({ key: "contact", text: contact ?? "בלי קשר מתועד", className: isStale(row) ? toneText.warning : undefined });
  if (row.next_action_date)
    parts.push({
      key: "callback",
      text: `חזרה ${shortDate(row.next_action_date)}`,
      className: callbackDiff !== null && callbackDiff < 0 ? toneText.danger : callbackDiff === 0 ? toneText.warning : undefined,
    });
  if (!locked && row.open_jobs) parts.push({ key: "jobs", text: jobsText(row.open_jobs), className: row.late_jobs ? toneText.danger : undefined });

  return (
    <div className="flex min-h-10 items-center gap-2">
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <Link href={clientHref(row)} className={cn("min-w-0 truncate text-[15px] font-medium", tokens.focusRing)}>{row.name}</Link>
          <span className="flex min-w-0 shrink-0 justify-end">
            <OwnerBadge mine={Boolean(row.is_mine)} name={row.owner_name} />
          </span>
        </div>
        <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-[13px] text-muted-foreground">
          {parts.map((part, index) => (
            <span key={part.key} className="inline-flex items-center gap-1.5">
              {index > 0 ? <span aria-hidden>·</span> : null}
              <span className={part.className}>{part.text}</span>
            </span>
          ))}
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
