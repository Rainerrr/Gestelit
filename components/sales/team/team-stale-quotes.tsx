"use client";

import { useMemo, useState } from "react";
import { Section } from "@/components/sales/ui/section";
import { TaskRow } from "@/components/sales/ui/task-row";
import { EmptyState, SkeletonRows } from "@/components/sales/ui/states";
import { tokens } from "@/components/sales/ui/tokens";
import { cn } from "@/lib/utils";
import type { QuoteView } from "@/lib/sales/data/quotes";
import type { SalesResource } from "@/lib/sales/fetcher";
import type { TeamQuotesResponse } from "@/lib/api/sales-work";

/**
 * "הצעות בלי תגובה" (spec §4.8): team stale quotes, oldest first, 5 shown; "הכל ←" expands in place.
 * Rows are TaskRow quotes with the rep name; one visible action ("נכנסה עבודה") and the rest in ⋯ (H4), so a
 * manager scanning the list sees one action per row (managers may act on any rep's quote).
 * A decided row collapses itself; the PATCH invalidates sales data, so the list and count refetch (undo brings it back).
 */

const SHOWN = 5;

export function TeamStaleQuotes({ resource }: { resource: SalesResource<TeamQuotesResponse> }) {
  const [expanded, setExpanded] = useState(false);
  const { data, error, loading, refreshing, refetch } = resource;

  const quotes = useMemo<QuoteView[]>(
    () => [...(data?.stale ?? [])].sort((a, b) => b.days_waiting - a.days_waiting),
    [data],
  );
  const visible = expanded ? quotes : quotes.slice(0, SHOWN);

  return (
    <Section
      id="quotes"
      title="הצעות בלי תגובה"
      count={data ? quotes.length : undefined}
      refreshing={refreshing}
      error={error && !data ? "לא הצלחנו לטעון." : null}
      onRetry={refetch}
      action={!expanded && quotes.length > SHOWN ? { label: "הכל ←", onClick: () => setExpanded(true) } : undefined}
    >
      {loading && !data ? (
        <div className={tokens.surface}><SkeletonRows count={3} variant="item" /></div>
      ) : quotes.length === 0 ? (
        <div className={tokens.surface}><EmptyState text="כל ההצעות קיבלו תגובה." /></div>
      ) : (
        <ul className={cn(tokens.surface, tokens.rowDivider)}>
          {visible.map((quote) => (
            <li key={quote.id} className="px-3">
              <TaskRow kind="quote" item={quote} showRep quoteActions="menu" />
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
