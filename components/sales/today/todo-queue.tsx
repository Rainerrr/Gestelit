"use client";

import { useState } from "react";
import Link from "next/link";
import { CircleCheck } from "lucide-react";
import { Section } from "@/components/sales/ui/section";
import { EmptyState, InlineError, SkeletonRows } from "@/components/sales/ui/states";
import { TaskRow } from "@/components/sales/ui/task-row";
import { tokens } from "@/components/sales/ui/tokens";
import { cn } from "@/lib/utils";
import { orderQueue, QUEUE_VISIBLE, useAttentionCount, type QueueItem } from "./use-today-data";

/**
 * "לטיפול עכשיו" / "שלי לטיפול" (spec §4.2, §4.3): follow-ups and stale quotes as TaskRows on one surface.
 * Shows 8 (due-today follow-ups and stale quotes keep up to 2 of them each, see orderQueue), then "הצג הכל ({n})"
 * shows the whole queue grouped by kind (overdue → today → quotes). Empty: the rep gets the check sentence + the dormant link;
 * the manager variant collapses to one muted line.
 */

function RepEmpty() {
  const attention = useAttentionCount(true);
  const n = attention.data?.total ?? 0;
  return (
    <div className={tokens.surface}>
      <EmptyState
        icon={<CircleCheck />}
        text="אין משימות פתוחות להיום"
        action={n > 0 ? (
          <Link href="/sales/clients?view=dormant&bucket=attention" className={cn("inline-flex min-h-11 items-center text-[14px] text-primary hover:underline lg:min-h-9", tokens.focusRing)}>
            {n} לקוחות בלי קשר מעל 3 חודשים ←
          </Link>
        ) : null}
      />
    </div>
  );
}

export function TodoQueue({
  title, items, loading, refreshing, error, onRetry, variant, id,
}: {
  title: string;
  items: QueueItem[];
  loading: boolean;
  refreshing: boolean;
  error: boolean;
  onRetry: () => void;
  variant: "rep" | "manager";
  id?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  // Expanded: the whole queue in kind order (overdue → today → quotes); collapsed: the reserved-slot selection.
  const shown = expanded ? items : orderQueue(items, QUEUE_VISIBLE);
  const hiddenCount = items.length - shown.length;

  const body = () => {
    if (loading) return <div className={tokens.surface}><SkeletonRows count={3} variant="item" /></div>;
    if (!items.length) {
      if (variant === "manager") return <p className={tokens.meta}>אין לך משימות פתוחות היום</p>;
      return <RepEmpty />;
    }
    return (
      <>
        <ul className={cn(tokens.surface, tokens.rowDivider)}>
          {shown.map((entry) => (
            <li key={`${entry.kind}:${entry.item.id}`} className="px-3">
              {entry.kind === "quote" ? <TaskRow kind="quote" item={entry.item} /> : <TaskRow kind="followup" item={entry.item} />}
            </li>
          ))}
        </ul>
        {hiddenCount > 0 ? (
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className={cn("inline-flex min-h-11 items-center text-[14px] text-primary hover:underline lg:min-h-9 lg:text-[13px]", tokens.focusRing)}
          >
            הצג הכל ({items.length})
          </button>
        ) : null}
        {/* One source failed while the other loaded: keep the rows, say what is missing. */}
        {error ? <InlineError onRetry={onRetry} /> : null}
      </>
    );
  };

  return (
    <Section
      id={id}
      title={title}
      count={loading ? null : items.length}
      refreshing={refreshing}
      error={error && !items.length ? "לא הצלחנו לטעון." : null}
      onRetry={onRetry}
    >
      {body()}
    </Section>
  );
}
