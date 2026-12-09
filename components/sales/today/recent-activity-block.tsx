"use client";

import { Button } from "@/components/ui/button";
import { ActivityList } from "@/components/sales/ui/activity-row";
import { Section } from "@/components/sales/ui/section";
import { EmptyState } from "@/components/sales/ui/states";
import type { ActivityView } from "@/lib/sales/data/activity";
import { useOverlay } from "@/lib/sales/overlay-links";
import { useSalesSession } from "@/lib/sales/use-sales-session";

/**
 * "הפעילות האחרונה שלי" (rep) / "הפעילות האחרונה בצוות" (manager, with the logger) (spec §4.2, §4.3):
 * five compact ActivityRows on one surface, "לכל הפעילות ←" to the matching activity table.
 */

export function RecentActivityBlock({ variant, rows, loading, refreshing, error, onRetry }: {
  variant: "mine" | "team";
  rows: ActivityView[];
  loading: boolean;
  refreshing: boolean;
  error: boolean;
  onRetry: () => void;
}) {
  const overlay = useOverlay();
  const session = useSalesSession();
  const team = variant === "team";
  const handleReport = () => overlay.open("report");

  const empty = team ? (
    <EmptyState text="עדיין אין פעילות בצוות." />
  ) : (
    <EmptyState
      text="עדיין אין דיווחים שלך."
      action={session.canWrite ? <Button type="button" variant="ghost" className="h-11 text-primary lg:h-9" onClick={handleReport}>דיווח מהיר</Button> : null}
    />
  );

  return (
    <Section
      title={team ? "הפעילות האחרונה בצוות" : "הפעילות האחרונה שלי"}
      action={{ label: "לכל הפעילות ←", href: team ? "/sales/activity?scope=team" : "/sales/activity?scope=mine" }}
      refreshing={refreshing}
      error={error && !rows.length ? "לא הצלחנו לטעון." : null}
      onRetry={onRetry}
    >
      <ActivityList rows={rows.slice(0, 5)} variant="compact" loading={loading} empty={empty} showLogger={team} />
    </Section>
  );
}
