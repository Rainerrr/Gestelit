"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { AppPage } from "@/components/sales/ui/app-page";
import { PageHeader } from "@/components/sales/ui/page-header";
import { PeriodChips, type PeriodChange } from "@/components/sales/ui/period-chips";
import { Section } from "@/components/sales/ui/section";
import { Footnote } from "@/components/sales/ui/states";
import { useToast } from "@/components/sales/ui/toast";
import { useIsDesktop } from "@/components/sales/ui/use-breakpoint";
import { count, date as fullDate, shortDate } from "@/lib/sales/format";
import { periodBounds } from "@/lib/sales/data/activity";
import { SalesApiError } from "@/lib/sales/fetcher";
import { TEAM_PERIOD_PRESETS } from "@/lib/sales/labels";
import { useOverlay } from "@/lib/sales/overlay-links";
import { useUrlFilters } from "@/lib/sales/url-state";
import { useSalesSession } from "@/lib/sales/use-sales-session";
import { CustomerRanking } from "./customer-ranking";
import { DormantByRepRow } from "./dormant-by-rep-row";
import { NoActivityNote, RepTable } from "./rep-table";
import { TeamKpis } from "./team-kpis";
import { TeamStaleQuotes } from "./team-stale-quotes";
import { downloadTeamExport, TEAM_FILTER_SCHEMA, useTeamQuotes, useTeamSummary, type TeamPeriod } from "./use-team-data";

/**
 * צוות (spec §4.8), managers only. PageHeader (no filled button; ✦ שאלו על הצוות outline + ⤓ ייצוא ghost on desktop, the same label as /sales/activity)
 * → period chips → KPI strip → נציגים (rep table / phone rows) → לקוחות בלי קשר החודש → הצעות בלי תגובה →
 * collapsed ranking (#ranking) → footnote. Phone: export is the last element. Reps are sent to /sales.
 */

const RANKING_HASH = "#ranking";

export function TeamPage() {
  const router = useRouter();
  const session = useSalesSession();
  const overlay = useOverlay();
  const isDesktop = useIsDesktop();
  const { toast } = useToast();
  const filters = useUrlFilters(TEAM_FILTER_SCHEMA);
  const period: TeamPeriod = {
    period: filters.values.period ?? "week",
    from: filters.values.from ?? null,
    to: filters.values.to ?? null,
  };

  const isManager = session.isManager;
  const summary = useTeamSummary(period, isManager);
  const quotes = useTeamQuotes(isManager);
  const [rankingOpen, setRankingOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  // Reps never see team scope (§6): the route sends them to Today. A 403 from the API does the same.
  const forbidden = summary.error instanceof SalesApiError && summary.error.status === 403;
  const isRep = !session.loading && Boolean(session.user) && !isManager;
  useEffect(() => {
    if (isRep || forbidden) router.replace("/sales");
  }, [isRep, forbidden, router]);

  // Old ranking links land on #ranking: open the section and bring it into view.
  useEffect(() => {
    const syncHash = () => {
      if (window.location.hash !== RANKING_HASH) return;
      setRankingOpen(true);
      requestAnimationFrame(() => document.getElementById("ranking")?.scrollIntoView({ block: "start" }));
    };
    syncHash();
    window.addEventListener("hashchange", syncHash);
    return () => window.removeEventListener("hashchange", syncHash);
  }, []);

  const handlePeriod = (change: PeriodChange) =>
    filters.set(change.period === "custom" ? { period: "custom", from: change.from ?? null, to: change.to ?? null } : { period: change.period, from: null, to: null });

  const handleExport = async () => {
    setExporting(true);
    try {
      await downloadTeamExport(period);
    } catch (error) {
      toast({ text: error instanceof SalesApiError && error.message ? error.message : "הפעולה נכשלה. נסו שוב.", tone: "danger" });
    } finally {
      setExporting(false);
    }
  };

  const handleAsk = () => overlay.open("ask", { scope: "team" });

  const data = summary.data;
  const loading = session.loading || (isManager && summary.loading);
  const noActivity = data !== undefined && data.totals.activities === 0 && data.reps.length > 0;
  const canExport = session.canExport;

  const askButton = (
    <Button key="ask" type="button" variant="outline" className="h-9 gap-1.5" onClick={handleAsk}>
      <span aria-hidden className="text-primary">✦</span>
      שאלו על הצוות
    </Button>
  );
  const exportButton = (
    <Button key="export" type="button" variant="ghost" className="h-9 gap-1.5" disabled={exporting} onClick={() => void handleExport()}>
      <span aria-hidden>⤓</span>
      ייצוא
    </Button>
  );
  const headerActions = isDesktop ? [...(session.canAskAi ? [askButton] : []), ...(canExport ? [exportButton] : [])] : [];

  // Header context (R1): the date window of the figures, "4.12–10.12.2026".
  const bounds = periodBounds(period.period, period.from, period.to);
  const rangeContext = bounds ? <span className="num">{bounds.from === bounds.to ? fullDate(bounds.to) : `${shortDate(bounds.from)}–${fullDate(bounds.to)}`}</span> : undefined;

  if (isRep || forbidden) return <AppPage><PageHeader title="צוות" /></AppPage>;

  return (
    // R11 rhythm on desktop: 8px top padding, 12px between blocks, so the rep table starts near the fold at 1093.
    <AppPage className="lg:space-y-3 lg:pt-2">
      <PageHeader title="צוות" context={rangeContext} actions={headerActions} />

      <PeriodChips value={period.period} presets={TEAM_PERIOD_PRESETS} from={period.from} to={period.to} onChange={handlePeriod} />

      <TeamKpis data={data} period={period} loading={loading} />

      <Section title="נציגים" count={data ? data.reps.length : undefined} refreshing={summary.refreshing}>
        {noActivity ? (
          <NoActivityNote showMonth={period.period !== "month"} onMonth={() => handlePeriod({ period: "month" })} />
        ) : null}
        <RepTable
          data={data}
          period={period}
          loading={loading}
          error={summary.error && !forbidden ? "לא הצלחנו לטעון." : null}
          onRetry={summary.refetch}
          emptyAction={period.period !== "month" ? (
            <Button type="button" variant="outline" onClick={() => handlePeriod({ period: "month" })}>חודש</Button>
          ) : undefined}
        />
        <DormantByRepRow data={data} />
      </Section>

      <TeamStaleQuotes resource={quotes} />

      <CustomerRanking period={period} open={rankingOpen} onOpenChange={setRankingOpen} />

      <div className="space-y-1">
        <Footnote>פעילות = מה שדווח באפליקציה. חשבוניות מ-BINA. רווחיות אינה זמינה.</Footnote>
        {data && !data.complete && data.countedFrom ? (
          <p className="ps-5 text-[12px] text-muted-foreground">מחושב מ-{count(data.countedFrom)} דיווחים</p>
        ) : null}
      </div>

      {canExport && isDesktop === false ? (
        <Button type="button" variant="ghost" className="h-11 gap-1.5" disabled={exporting} onClick={() => void handleExport()}>
          <span aria-hidden>⤓</span>
          ייצוא
        </Button>
      ) : null}
    </AppPage>
  );
}
