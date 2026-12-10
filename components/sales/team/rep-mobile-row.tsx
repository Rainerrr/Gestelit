"use client";

import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { toneDot, toneText, tokens } from "@/components/sales/ui/tokens";
import { cn } from "@/lib/utils";
import { count } from "@/lib/sales/format";
import { activityHref, type MetricKey, type TeamColumns, type TeamPeriod, type TeamRep } from "./use-team-data";

/**
 * Phone rep row (spec §4.8 phone, 64–76px): the name line links to the rep's activity; under it
 * "52 פעילויות · 8 הצעות · 3 נסגרו · 3 באיחור●", each number its own tap target (≥44px high). The numbers line
 * tucks 8px under the name line (only its links take taps there), so the row is 76px with the two lines close.
 */

type Part = { metric: MetricKey; noun: string; value: number | null };

export function RepMobileRow({ rep, period, columns }: { rep: TeamRep; period: TeamPeriod; columns: TeamColumns }) {
  const parts: Part[] = [
    { metric: "activities", noun: "פעילויות", value: rep.activities },
    ...(columns.outcomes ? [
      { metric: "quote_sent" as const, noun: "הצעות", value: rep.quote_sent },
      { metric: "won" as const, noun: "נסגרו", value: rep.won },
    ] : []),
    ...(columns.overdue ? [{ metric: "overdue" as const, noun: "באיחור", value: rep.overdue }] : []),
  ];

  const name = rep.id ? (
    <Link href={activityHref(period, rep.id)} className={cn("flex min-h-10 items-end justify-between gap-2 pb-0.5", tokens.focusRing)}>
      <span className="truncate text-[15px] font-medium">{rep.name}</span>
      <ChevronLeft className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  ) : (
    <span className="flex min-h-10 items-end truncate pb-0.5 text-[15px] font-medium">{rep.name}</span>
  );

  return (
    <div className="min-h-[72px] px-3">
      {name}
      <p className="pointer-events-none relative -mt-2 flex flex-wrap items-center gap-x-1 text-[13px] text-muted-foreground">
        {parts.map((part, index) => {
          const late = part.metric === "overdue" && (part.value ?? 0) > 0;
          const text = (
            <>
              <span className={cn("font-medium tabular-nums text-foreground", late && toneText.danger)}>{count(part.value)}</span>
              <span className={cn(late && toneText.danger)}>{part.noun}</span>
              {late ? <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", toneDot.danger)} /> : null}
            </>
          );
          return (
            <span key={part.metric} className="inline-flex items-center gap-1">
              {index > 0 ? <span aria-hidden>·</span> : null}
              {rep.id && part.value !== null ? (
                <Link
                  href={activityHref(period, rep.id, part.metric)}
                  aria-label={`${count(part.value)} ${part.noun} של ${rep.name}`}
                  className={cn("pointer-events-auto inline-flex min-h-11 items-center gap-1 underline-offset-2 hover:underline", tokens.focusRing)}
                >
                  {text}
                </Link>
              ) : (
                <span className="inline-flex min-h-11 items-center gap-1">{text}</span>
              )}
            </span>
          );
        })}
      </p>
    </div>
  );
}
