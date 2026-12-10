"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { date as formatDate, daysAgoText, money } from "@/lib/sales/format";
import { ownerOf } from "@/lib/sales/labels";
import type { QuoteView } from "@/lib/sales/data/quotes";
import { QuoteActions } from "@/components/sales/ui/quote-actions";
import { Section } from "@/components/sales/ui/section";
import { EmptyState, SkeletonRows } from "@/components/sales/ui/states";
import { toneText, tokens } from "@/components/sales/ui/tokens";

/**
 * הצעות שמחכות לתשובה (spec §4.7, full mode only): "{יום אחד|יומיים|n ימים} · {סכום} · הצעה {מס׳}" with the three always-visible
 * quote buttons (RP6). A manager sees every rep's quotes on the customer ("של X" on others'). Rows collapse
 * at once and come back if the PATCH fails or is undone.
 */

function QuoteLine({ quote, showOwner }: { quote: QuoteView; showOwner: boolean }) {
  const parts: { key: string; node: ReactNode }[] = [
    { key: "days", node: <span className={cn("tabular-nums", quote.is_stale && toneText.warning)}>{daysAgoText(quote.days_waiting) ?? "—"}</span> },
  ];
  if (quote.amount !== null) parts.push({ key: "amount", node: <span className="tabular-nums">{money(quote.amount, quote.currency)}</span> });
  if (quote.quote_no) parts.push({ key: "no", node: <span>הצעה <bdi dir="ltr">{quote.quote_no}</bdi></span> });
  return (
    <div className="min-w-0 space-y-0.5">
      <p className="flex flex-wrap items-center gap-x-1.5 text-[15px] lg:text-sm">
        {parts.map((part, index) => (
          <span key={part.key} className="inline-flex items-center gap-1.5">
            {index > 0 ? <span aria-hidden className="text-muted-foreground">·</span> : null}
            {part.node}
          </span>
        ))}
      </p>
      <p className="truncate text-[13px] text-muted-foreground" title={quote.description ?? undefined}>
        נשלחה {formatDate(quote.sent_on)}
        {quote.description ? ` · ${quote.description}` : ""}
        {showOwner && quote.is_mine === false && quote.owner_name ? ` · ${ownerOf(quote.owner_name)}` : ""}
      </p>
    </div>
  );
}

export function CustomerQuotesSection({ quotes, loading, refreshing, error, onRetry, onNewQuote, isManager, className }: {
  quotes: QuoteView[] | undefined;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  onRetry: () => void;
  /** Opens רישום הצעה; absent without write access. */
  onNewQuote?: () => void;
  isManager: boolean;
  className?: string;
}) {
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const shown = (quotes ?? []).filter((quote) => !hidden.has(quote.id));

  const hide = (id: string) => setHidden((prev) => new Set(prev).add(id));
  const restore = (id: string) => setHidden((prev) => {
    const next = new Set(prev);
    next.delete(id);
    return next;
  });

  let body;
  if (loading && !quotes) body = <div className={tokens.surface}><SkeletonRows count={2} variant="item" /></div>;
  else if (!shown.length)
    body = (
      <div className={tokens.surface}>
        <EmptyState
          text="אין הצעות שמחכות לתשובה."
          action={onNewQuote ? <Button variant="ghost" className="h-11 lg:h-9" onClick={onNewQuote}>רישום הצעה</Button> : null}
        />
      </div>
    );
  else
    body = (
      <ul className={cn(tokens.surface, tokens.rowDivider)}>
        {shown.map((quote) => (
          <li key={quote.id} className="space-y-2.5 px-3 py-3">
            <QuoteLine quote={quote} showOwner={isManager} />
            <QuoteActions quoteId={quote.id} size="sm" onDone={() => hide(quote.id)} onRestore={() => restore(quote.id)} />
          </li>
        ))}
      </ul>
    );

  return (
    <Section id="quotes" title="הצעות שמחכות לתשובה" count={quotes ? shown.length : null} refreshing={refreshing} error={error} onRetry={onRetry} className={className}>
      {body}
    </Section>
  );
}
