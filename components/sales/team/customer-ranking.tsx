"use client";

import { useState } from "react";
import Link from "next/link";
import { Section } from "@/components/sales/ui/section";
import { IdCell } from "@/components/sales/ui/cells";
import { EmptyState, SkeletonRows } from "@/components/sales/ui/states";
import { tokens } from "@/components/sales/ui/tokens";
import { cn } from "@/lib/utils";
import { count, money } from "@/lib/sales/format";
import { useCustomerRanking, type TeamPeriod } from "./use-team-data";

/**
 * "דירוג לקוחות לפי חשבוניות" (spec §4.8): collapsed section id="ranking", loaded only when opened (lazy).
 * Old /sales/business?kind=ranking|invoices links land on /sales/team#ranking, which opens it (TeamPage).
 * Invoice sums from BINA for the period; never profit.
 */

const SHOWN = 20;

export function CustomerRanking({ period, open, onOpenChange }: { period: TeamPeriod; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [expanded, setExpanded] = useState(false);
  const { data, error, loading, refreshing, refetch } = useCustomerRanking(period, open);
  const rows = data?.rows ?? [];
  const visible = expanded ? rows : rows.slice(0, SHOWN);

  return (
    <Section
      id="ranking"
      title="דירוג לקוחות לפי חשבוניות"
      count={data ? rows.length : undefined}
      collapsible
      open={open}
      onOpenChange={onOpenChange}
      refreshing={refreshing}
      error={error && !data ? "לא הצלחנו לטעון." : null}
      onRetry={refetch}
      action={!expanded && rows.length > SHOWN ? { label: "הכל ←", onClick: () => setExpanded(true) } : undefined}
    >
      {loading && !data ? (
        <div className={tokens.surface}><SkeletonRows count={5} variant="compact" /></div>
      ) : rows.length === 0 ? (
        <div className={tokens.surface}><EmptyState text="אין חשבוניות בתקופה." /></div>
      ) : (
        <ol className={cn(tokens.surface, tokens.rowDivider)}>
          {visible.map((row, index) => {
            const href = row.code !== null ? `/sales/clients/${encodeURIComponent(`bina:${row.code}`)}` : null;
            return (
              <li key={row.key} className="flex min-h-14 items-center gap-3 px-3 py-2 lg:min-h-11">
                <span className="w-6 shrink-0 text-center text-[13px] tabular-nums text-muted-foreground">{index + 1}</span>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5 lg:flex-row lg:items-center lg:gap-2">
                  <span className="flex min-w-0 items-center gap-2">
                    {href ? (
                      <Link href={href} className={cn("truncate text-[15px] font-medium hover:underline lg:text-sm", tokens.focusRing)}>{row.name}</Link>
                    ) : (
                      <span className="truncate text-[15px] font-medium lg:text-sm">{row.name}</span>
                    )}
                    {row.code !== null && row.code !== undefined ? <IdCell value={row.code} className="shrink-0 text-[12px] text-muted-foreground" /> : null}
                  </span>
                  <span className={tokens.meta}>{count(row.count)} חשבוניות</span>
                </div>
                <span className="shrink-0 text-[15px] font-medium tabular-nums lg:text-sm">{money(row.amount, row.currency)}</span>
              </li>
            );
          })}
        </ol>
      )}
    </Section>
  );
}
