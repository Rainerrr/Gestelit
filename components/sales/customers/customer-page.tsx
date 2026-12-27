"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { israelDate } from "@/lib/sales/dates";
import { customerCode, dayKey } from "@/lib/sales/format";
import { useSalesResource } from "@/lib/sales/fetcher";
import { useOverlay } from "@/lib/sales/overlay-links";
import { useUrlFilters, type FilterSchema } from "@/lib/sales/url-state";
import { useSalesSession } from "@/lib/sales/use-sales-session";
import type { ActivityView } from "@/lib/sales/data/activity";
import { getClientProfile } from "@/lib/sales/data/clients";
import { listJobs } from "@/lib/sales/data/jobs";
import { listQuotes } from "@/lib/sales/data/quotes";
import { AppPage } from "@/components/sales/ui/app-page";
import { PageHeader } from "@/components/sales/ui/page-header";
import { EmptyState, InlineError, SkeletonRows } from "@/components/sales/ui/states";
import { useToast } from "@/components/sales/ui/toast";
import { useIsDesktop } from "@/components/sales/ui/use-breakpoint";
import { BACK_TO_CLIENTS, CustomerHeader, type CustomerActions } from "./customer-header";
import { CustomerHistory, HISTORY_PAGE_SIZE } from "./customer-history";
import { CustomerJobsSection } from "./customer-jobs-section";
import { CustomerKpis, jobStats, waitingQuotes, type CustomerSection } from "./customer-kpis";
import { CustomerMoreSections } from "./customer-more-sections";
import { CustomerPhoneSegments } from "./customer-phone-segments";
import { CustomerQuotesSection } from "./customer-quotes-section";
import { FollowUpDialog } from "./follow-up-dialog";
import { LimitedNotice } from "./limited-notice";
import { QuoteDialog } from "./quote-dialog";

/**
 * Customer page (spec §4.7). The server decides the mode:
 * - full (owner or manager): KPIs, history (main, start) + open jobs, quotes and collapsed extras (aside, end);
 *   on phone four sticky segments (?seg=history|jobs|quotes|more).
 * - limited (a rep on another rep's customer): notice line, 2 KPIs and history only. The jobs and quotes endpoints
 *   are never requested in this mode, and no money/jobs/contact block or lock placeholder renders.
 */

const SCHEMA = {
  seg: { kind: "enum", values: ["history", "jobs", "quotes", "more"], default: "history" },
} as const satisfies FilterSchema;

/** Limited mode: entries this calendar year from a bigger history page (the profile skips money in this mode). */
const YEAR_SAMPLE = 200;

function countThisYear(rows: ActivityView[], total: number) {
  const year = israelDate().slice(0, 4);
  const inYear = rows.filter((row) => dayKey(row.at).slice(0, 4) === year).length;
  // Every loaded row is from this year and more exist: the count is a lower bound.
  return { count: inYear, more: inYear === rows.length && rows.length < total };
}

function LoadingState() {
  return (
    <AppPage>
      <div aria-hidden className="space-y-2">
        <span className="block h-4 w-20 animate-pulse rounded bg-muted max-lg:hidden" />
        <span className="block h-7 w-64 max-w-full animate-pulse rounded bg-muted" />
        <span className="block h-4 w-80 max-w-full animate-pulse rounded bg-muted" />
      </div>
      <div aria-hidden className="h-[76px] animate-pulse rounded-lg border bg-muted/40" />
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-7">
          <span className="block h-5 w-24 animate-pulse rounded bg-muted" />
          <div className="rounded-lg border bg-card"><SkeletonRows count={4} variant="item" /></div>
        </div>
        <div className="space-y-6 max-lg:hidden lg:col-span-5">
          <div className="rounded-lg border bg-card"><SkeletonRows count={2} variant="compact" /></div>
          <div className="rounded-lg border bg-card"><SkeletonRows count={2} variant="item" /></div>
        </div>
      </div>
    </AppPage>
  );
}

export function CustomerPage({ clientRef }: { clientRef: string }) {
  const session = useSalesSession();
  const overlay = useOverlay();
  const { toast } = useToast();
  const isDesktop = useIsDesktop();
  const { values, set } = useUrlFilters(SCHEMA);
  const [followUpOpen, setFollowUpOpen] = useState(false);
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [showShipped, setShowShipped] = useState(false);

  const profile = useSalesResource(`client-profile:${clientRef}`, (signal) => getClientProfile(clientRef, { limit: HISTORY_PAGE_SIZE }, signal));
  const data = profile.data;
  const full = data?.access === "full";
  const limited = data !== undefined && !full;
  const code = data?.client.customer_code ?? null;

  // Money/jobs endpoints are requested only in full mode (spec §4.7, §6).
  const jobs = useSalesResource(full && code !== null ? `client-jobs:${code}:${showShipped ? "all" : "open"}` : null, (signal) =>
    listJobs({ customerCode: code, open: !showShipped, limit: 50 }, signal));
  const quotes = useSalesResource(full ? `client-quotes:${clientRef}` : null, (signal) => listQuotes({ clientRef }, signal));
  const yearSample = useSalesResource(limited ? `client-year:${clientRef}` : null, (signal) => getClientProfile(clientRef, { limit: YEAR_SAMPLE }, signal));

  const waiting = useMemo(() => (quotes.data ? waitingQuotes(quotes.data) : undefined), [quotes.data]);
  const yearTouches = useMemo(
    () => (yearSample.data ? countThisYear(yearSample.data.activities.rows, yearSample.data.activities.count) : null),
    [yearSample.data],
  );

  const segment: CustomerSection = values.seg ?? "history";
  const phone = isDesktop === false;

  const handleSelectSection = useCallback((section: CustomerSection) => {
    if (phone && full) {
      set({ seg: section === "history" ? null : section });
      return;
    }
    document.getElementById(section)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [full, phone, set]);

  const handleEdit = useCallback((row: ActivityView) => overlay.open("report", { edit: row.id, client: clientRef }), [clientRef, overlay]);

  /* ---------- Not found / error before any data ---------- */
  if (!data && profile.error) {
    if (profile.error.status === 404)
      return (
        <AppPage>
          <PageHeader title="הלקוח לא נמצא" back={BACK_TO_CLIENTS} showTitleOnPhone />
          <EmptyState
            text="הלקוח לא נמצא."
            action={<Button asChild variant="outline" className="h-11 lg:h-9"><Link href="/sales/clients"><ArrowRight />לקוחות</Link></Button>}
          />
        </AppPage>
      );
    return (
      <AppPage>
        <PageHeader title="לקוח" back={BACK_TO_CLIENTS} showTitleOnPhone />
        <InlineError text="לא הצלחנו לטעון." onRetry={profile.refetch} />
      </AppPage>
    );
  }
  if (!data) return <LoadingState />;

  const name = data.client.customer_name;
  const reportHref = session.canWrite ? overlay.href("report", { client: clientRef }) : null;
  const codeText = customerCode(code);
  const actions: CustomerActions = {
    reportHref,
    onFollowUp: full && session.canWrite ? () => setFollowUpOpen(true) : undefined,
    onQuote: full && session.canWrite ? () => setQuoteOpen(true) : undefined,
    onCopyCode: codeText
      ? () => {
        navigator.clipboard?.writeText(codeText).then(
          () => toast({ text: "קוד הלקוח הועתק" }),
          () => toast({ text: "לא הצלחנו להעתיק", tone: "danger" }),
        );
      }
      : undefined,
    onAsk: full && session.canAskAi ? () => overlay.open("ask", { client: clientRef }) : undefined,
    activityHref: full ? `/sales/activity?client=${encodeURIComponent(clientRef)}&period=year` : undefined,
  };

  const history = (
    <CustomerHistory
      clientRef={clientRef}
      full={full}
      isManager={session.isManager}
      baseRows={data.activities.rows}
      baseCount={data.activities.count}
      baseLoading={false}
      baseRefreshing={profile.refreshing}
      baseError={profile.error ? profile.error.message : null}
      onRetryBase={profile.refetch}
      reportHref={reportHref}
      onEdit={handleEdit}
    />
  );

  const jobsSection = (variant: "compact" | "item") => (
    <CustomerJobsSection
      customerCode={code}
      hasCode={code !== null}
      rows={jobs.data?.rows}
      truncated={jobs.data?.truncated}
      loading={jobs.loading}
      refreshing={jobs.refreshing}
      error={jobs.error ? jobs.error.message : null}
      onRetry={jobs.refetch}
      showShipped={showShipped}
      onShowShipped={setShowShipped}
      variant={variant}
    />
  );

  const quotesSection = (
    <div className="space-y-3">
    <Button asChild variant="outline" className="w-full text-primary">
      <Link href={code!==null?"/sales/quotes?for=bina:"+code:"/sales/quotes?nameQuery="+encodeURIComponent(name)}>{code!==null?"הצעות מחיר קודמות מבינה":"חיפוש הצעות בבינה לפי שם"}</Link>
    </Button>
    <CustomerQuotesSection
      quotes={waiting}
      loading={quotes.loading}
      refreshing={quotes.refreshing}
      error={quotes.error ? quotes.error.message : null}
      onRetry={quotes.refetch}
      onNewQuote={actions.onQuote}
      isManager={session.isManager}
    />
    </div>
  );

  const kpis = (
    <CustomerKpis
      profile={data}
      jobs={code === null ? [] : jobs.data?.rows}
      jobsUnavailable={Boolean(jobs.error && !jobs.data)}
      quotes={waiting}
      quotesUnavailable={Boolean(quotes.error && !quotes.data)}
      yearTouches={yearTouches}
      onSelect={handleSelectSection}
    />
  );

  // Limited mode keeps a 760px column, but inside the regular 1120px page frame and at its start (right) edge, so
  // the back link and h1 line up with every other page (AppPage `narrow` would centre it instead).
  return (
    <AppPage>
      <div className={cn("space-y-6", limited && "max-w-[760px]")}>
        <CustomerHeader profile={data} actions={actions} />
        {limited ? <LimitedNotice ownerName={data.ownership.accountManager} /> : null}
        {kpis}

        {limited ? history : phone ? (
          <div className="space-y-4">
            <CustomerPhoneSegments
              value={segment}
              onChange={(next) => set({ seg: next === "history" ? null : next })}
              counts={{ jobs: code === null ? 0 : jobs.data ? jobStats(jobs.data.rows).open : null, quotes: waiting?.length ?? null }}
            />
            <div id={`segment-panel-${segment}`} role="tabpanel" aria-labelledby={`segment-${segment}`}>
              {segment === "history" ? history : null}
              {segment === "jobs" ? jobsSection("item") : null}
              {segment === "quotes" ? quotesSection : null}
              {segment === "more" ? <CustomerMoreSections profile={data} defaultOpen /> : null}
            </div>
          </div>
        ) : (
          <div className={cn("grid gap-6 lg:grid-cols-12")}>
            <div className="min-w-0 lg:col-span-7">{history}</div>
            <aside className="min-w-0 space-y-6 lg:col-span-5" aria-label="עבודות והצעות">
              {jobsSection("compact")}
              {quotesSection}
              <CustomerMoreSections profile={data} />
            </aside>
          </div>
        )}

        {full && session.canWrite ? (
          <>
            <FollowUpDialog open={followUpOpen} onOpenChange={setFollowUpOpen} clientRef={clientRef} customerName={name} />
            <QuoteDialog open={quoteOpen} onOpenChange={setQuoteOpen} clientRef={clientRef} customerName={name} />
          </>
        ) : null}
      </div>
    </AppPage>
  );
}
