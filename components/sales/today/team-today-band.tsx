"use client";

import Link from "next/link";
import { KpiStrip, type KpiItem } from "@/components/sales/ui/kpi-strip";
import { InlineError, RefreshingHint } from "@/components/sales/ui/states";
import { tokens } from "@/components/sales/ui/tokens";
import { cn } from "@/lib/utils";
import { count } from "@/lib/sales/format";
import type { ActivityList } from "@/lib/sales/data/activity";
import { activityHref, loggerCounts } from "./use-today-data";

/**
 * "הצוות היום" (spec §4.3 block 1): 4 tiles, each a link to the pre-filtered team activity table for today, and
 * under it a muted one-liner "רוני 9 · משה 7 · שרה 5" (each name → that rep's activity today) + "לכל הצוות ←".
 * Desktop: one strip. Phone: the 2×2 grid (one surface).
 */

const today = (extra: Record<string, string> = {}) => activityHref({ scope: "team", period: "today", ...extra });

export function TeamTodayBand({ data, loading, refreshing, error, onRetry }: {
  data: ActivityList | undefined;
  loading: boolean;
  refreshing: boolean;
  error: boolean;
  onRetry: () => void;
}) {
  const summary = data?.summary;
  const outcome = (key: string) => (summary ? count(summary.byOutcome[key] ?? 0) : "—");
  const items: KpiItem[] = [
    { key: "activities", label: "פעילויות", value: summary ? count(summary.total) : "—", href: today() },
    { key: "meetings", label: "פגישות שנקבעו", value: outcome("meeting_set"), href: today({ outcome: "meeting_set" }) },
    { key: "quotes", label: "הצעות שנשלחו", value: outcome("quote_sent"), href: today({ outcome: "quote_sent" }) },
    { key: "won", label: "נסגרו", value: outcome("won"), href: today({ outcome: "won" }) },
  ];
  const reps = loggerCounts(summary);

  return (
    <section aria-labelledby="team-today-title" className="space-y-2">
      <div className="flex min-h-9 items-center justify-between gap-3">
        <h2 id="team-today-title" className={tokens.sectionTitle}>הצוות היום</h2>
        {refreshing ? <RefreshingHint /> : null}
      </div>
      {error && !data ? (
        <InlineError onRetry={onRetry} />
      ) : (
        <>
          <KpiStrip items={items} variant="grid" loading={loading} ariaLabel="הצוות היום" />
          <p className="flex flex-wrap items-center gap-x-1.5 text-[13px] text-muted-foreground">
            {reps.map((rep, index) => (
              <span key={rep.id ?? rep.name} className="inline-flex items-center gap-1.5">
                {index > 0 ? <span aria-hidden>·</span> : null}
                {rep.id ? (
                  <Link
                    href={today({ logger: rep.id })}
                    className={cn("inline-flex min-h-11 items-center gap-1 hover:text-foreground hover:underline lg:min-h-8", tokens.focusRing)}
                  >
                    {rep.name} <span className="tabular-nums text-foreground">{rep.count}</span>
                  </Link>
                ) : (
                  <span className="inline-flex min-h-11 items-center gap-1 lg:min-h-8">{rep.name} <span className="tabular-nums text-foreground">{rep.count}</span></span>
                )}
              </span>
            ))}
            {reps.length ? <span aria-hidden className="px-1">·</span> : null}
            <Link href="/sales/team?period=today" className={cn("inline-flex min-h-11 items-center text-primary hover:underline lg:min-h-8", tokens.focusRing)}>
              לכל הצוות ←
            </Link>
          </p>
        </>
      )}
    </section>
  );
}
