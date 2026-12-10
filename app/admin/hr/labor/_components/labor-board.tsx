"use client";

import { useEffect, useMemo } from "react";
import Link from "next/link";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { PeriodChips, PORTAL_PERIODS, portalPeriodRange, type PortalPeriod } from "@/components/kit/page/period-chips";
import { ActiveFilterChips, type ActiveChip } from "@/components/kit/page/active-filter-chips";
import { Section } from "@/components/kit/page/section";
import { DataTable, type DataColumn, type SortState } from "@/components/kit/data/data-table";
import { FigureStrip, type FigureItem } from "@/components/kit/data/figure-strip";
import { Dash, Duration, IdCell, Money, Num, Pct } from "@/components/kit/data/cells";
import { StatusMark } from "@/components/kit/data/status-mark";
import { InCellBar } from "@/components/kit/data/in-cell-bar";
import { EmptyLine, Footnote, InlineError, RefreshingHint } from "@/components/kit/data/states";
import { ExportButton, sheetFromColumns } from "@/components/kit/data/export-button";
import { AskChip } from "@/components/ai/ask-chip";
import { hm, int, money, money2 } from "@/lib/format/display";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import type { XlsxSheet } from "@/lib/export/xlsx";
import type { JobLaborSummary, RankedReason, WorkerComparisonRow } from "@/lib/data/labor-report";
import { daysBetween, isDayKey, MAX_RANGE_DAYS, rangeLabel, useJson, useUrlParams } from "./hr-data";
import { StandardBar } from "./standard-bar";

type Tab = "jobs" | "workers";
type JobsResponse = { includeCost: boolean; jobs: JobLaborSummary[] };
type CompareResponse = { lowOutputPct: number; rows: WorkerComparisonRow[]; reasons: RankedReason[] };

/** The labour API reads at most 93 days, so the year presets are left out here. */
const LABOUR_PRESETS: readonly PortalPeriod[] = ["today", "7d", "month", "quarter", "custom"];
const MACHINE_STATE = { setup: "הכנה", stoppage: "עצירה" } as const;
const CHECK_UNITS_PCT = 5;
/** "טווח" instead of "טווח תאריכים" so the five chips fit the header row at 1093. */
const LABOUR_PERIOD_LABELS: Record<PortalPeriod, string> = { ...PORTAL_PERIODS, custom: "טווח" };

const minutes = (seconds: number | null | undefined) => (seconds === null || seconds === undefined ? null : seconds / 60);
const hours2 = (seconds: number | null | undefined) => (seconds === null || seconds === undefined ? null : Math.round(seconds / 36) / 100);
const unitCost = (job: JobLaborSummary) => (job.cost && job.goodUnits > 0 ? job.cost.amount / job.goodUnits : null);
const perProductionHour = (job: JobLaborSummary) => (job.productionSeconds > 0 ? job.goodUnits / (job.productionSeconds / 3600) : null);

type Pareto = RankedReason & { share: number; cumulative: number };
const paretoOf = (reasons: RankedReason[]): Pareto[] => {
  const sorted = [...reasons].sort((a, b) => b.seconds - a.seconds);
  const total = sorted.reduce((sum, reason) => sum + reason.seconds, 0);
  let running = 0;
  return sorted.map((reason) => {
    running += reason.seconds;
    return { ...reason, share: total ? (reason.seconds / total) * 100 : 0, cumulative: total ? (running / total) * 100 : 0 };
  });
};

const SORT_KEYS: Record<string, (job: JobLaborSummary) => number> = {
  cost: (job) => job.cost?.amount ?? -1,
  hours: (job) => job.totalSeconds,
  units: (job) => job.goodUnits,
  unit: (job) => unitCost(job) ?? -1,
};

export function LaborBoard() {
  const url = useUrlParams();
  const rawTab = url.get("tab");
  // "worker" (singular) is a common hand-typed alias. Any other unknown value falls back to לפי פק״ע.
  const tab: Tab = rawTab === "workers" || rawTab === "worker" ? "workers" : "jobs";
  // Normalise an unknown ?tab= in the URL so exactly one PageTab is underlined (R13: the URL names the view shown).
  const { set: setUrl } = url;
  useEffect(() => {
    if (rawTab !== null && rawTab !== "workers") setUrl({ tab: tab === "workers" ? "workers" : null });
  }, [rawTab, tab, setUrl]);
  const periodParam = url.get("period");
  const period: PortalPeriod = (LABOUR_PRESETS as readonly string[]).includes(periodParam ?? "") ? (periodParam as PortalPeriod) : "month";
  const customFrom = url.get("from");
  const customTo = url.get("to");
  const range = period === "custom" && isDayKey(customFrom)
    ? { from: customFrom, to: isDayKey(customTo) && customTo >= customFrom ? customTo : customFrom }
    : portalPeriodRange(period === "custom" ? "month" : period);
  const tooLong = daysBetween(range.from, range.to) > MAX_RANGE_DAYS;
  const below = url.get("below") === "1";
  const sortParam = url.get("sort");
  const sort: SortState = sortParam && SORT_KEYS[sortParam.replace(/^-/, "")] ? { key: sortParam.replace(/^-/, ""), dir: sortParam.startsWith("-") ? "asc" : "desc" } : { key: "cost", dir: "desc" };

  const query = `from=${range.from}&to=${range.to}`;
  const jobs = useJson<JobsResponse>(tab === "jobs" && !tooLong ? `/api/admin/labor/jobs?${query}` : null);
  const compare = useJson<CompareResponse>(tab === "workers" && !tooLong ? `/api/admin/labor/compare?${query}` : null);

  /* ---------- Jobs ---------- */
  const includeCost = jobs.data?.includeCost === true;
  const jobRows = useMemo(() => {
    const list = [...(jobs.data?.jobs ?? [])];
    const by = SORT_KEYS[sort.key] ?? SORT_KEYS.cost;
    list.sort((a, b) => (sort.dir === "desc" ? by(b) - by(a) : by(a) - by(b)) || b.totalSeconds - a.totalSeconds);
    return list;
  }, [jobs.data, sort.key, sort.dir]);
  const jobTotals = useMemo(() => {
    const totals = { seconds: 0, cost: 0, uncosted: 0 };
    for (const job of jobRows) {
      totals.seconds += job.totalSeconds;
      totals.cost += job.cost?.amount ?? 0;
      totals.uncosted += job.cost?.uncostedSeconds ?? 0;
    }
    return totals;
  }, [jobRows]);

  const jobColumns: DataColumn<JobLaborSummary>[] = [
    { key: "job", header: "פק״ע", width: 80, exportType: "id", exportValue: (job) => job.jobNumber, cell: (job) => <Link href={`/admin/jobs?job=${encodeURIComponent(job.jobNumber)}`} className="hover:underline"><IdCell value={job.jobNumber} /></Link> },
    { key: "customer", header: "לקוח", exportValue: (job) => job.customerName ?? "", cell: (job) => job.customerName ?? <Dash reason="אין לקוח בפק״ע" /> },
    { key: "workers", header: "עובדים", width: 64, numeric: true, hideBelow: "xl", exportType: "integer", value: (job) => job.workerCount, cell: (job) => <Num value={job.workerCount} /> },
    { key: "hours", header: "שעות (ש:ד)", width: 84, numeric: true, sortable: true, sum: true, value: (job) => job.totalSeconds / 60, formatTotal: (total) => hm(total), exportLabel: "שעות", exportType: "hours", exportValue: (job) => hours2(job.totalSeconds), cell: (job) => <Duration minutes={job.totalSeconds / 60} /> },
    { key: "production", header: "ייצור (ש:ד)", width: 84, numeric: true, hideBelow: "lg", sum: true, value: (job) => job.productionSeconds / 60, formatTotal: (total) => hm(total), exportLabel: "שעות ייצור", exportType: "hours", exportValue: (job) => hours2(job.productionSeconds), cell: (job) => <Duration minutes={job.productionSeconds / 60} /> },
    ...(includeCost ? [{
      key: "cost",
      header: "עלות עבודה",
      width: 112,
      numeric: true,
      sortable: true,
      sum: true,
      value: (job: JobLaborSummary) => job.cost?.amount ?? null,
      formatTotal: (total: number) => money(total),
      exportLabel: "עלות עבודה",
      exportType: "money",
      cell: (job: JobLaborSummary) => (
        <span className="inline-flex items-center gap-1">
          {job.cost && job.cost.uncostedSeconds > 0 ? <span title={`${hm(job.cost.uncostedSeconds / 60)} שעות של עובד בלי תעריף לא מתומחרות`} aria-label="חלק מהשעות בלי תעריף" className="h-1.5 w-1.5 rounded-full bg-due" /> : null}
          <Money value={job.cost?.amount ?? null} reason="אין תעריף" />
        </span>
      ),
    } satisfies DataColumn<JobLaborSummary>] : []),
    { key: "units", header: "יח׳ טובות", width: 84, numeric: true, sortable: true, exportType: "integer", value: (job) => job.goodUnits, cell: (job) => <Num value={job.goodUnits || null} reason="לא דווחו יחידות" /> },
    ...(includeCost ? [{ key: "unit", header: "עלות ליחידה", width: 92, numeric: true, sortable: true, exportType: "unit_price", value: unitCost, cell: (job: JobLaborSummary) => <Money value={unitCost(job)} precision="line" reason="אין יחידות או תעריף" /> } satisfies DataColumn<JobLaborSummary>] : []),
    { key: "perHour", header: "יח׳ לשעת ייצור", width: 96, numeric: true, hideBelow: "xl", exportType: "decimal", value: perProductionHour, cell: (job) => <Num value={perProductionHour(job)} /> },
  ];

  const jobFigures: FigureItem[] = [
    // Every figure is a link (§3.1): hours and cost re-sort the table by that figure; the count jumps to the table.
    { key: "hours", label: "שעות בפק״עות (ש:ד)", value: hm(jobTotals.seconds / 60), href: url.hrefWith({ sort: "hours" }), active: sortParam === "hours" },
    ...(includeCost ? [{ key: "cost", label: "עלות עבודה", value: <Money value={jobTotals.cost} />, href: url.hrefWith({ sort: null }) } satisfies FigureItem] : []),
    { key: "jobs", label: "פק״עות", value: int(jobRows.length), href: "#labor-jobs" },
    ...(includeCost && jobTotals.uncosted > 0 ? [{ key: "uncosted", label: "שעות בלי תעריף (ש:ד)", value: hm(jobTotals.uncosted / 60), tone: "due", href: "/admin/hr/attendance?settings=1", title: "עובדים בלי תעריף שעה: השעות שלהם לא מתומחרות. הגדרת תעריף ›" } satisfies FigureItem] : []),
    // A figure slot like the others (label above, value below), not a bare sentence: the value says why it is empty.
    { key: "bina-price", label: "מחיר מכירה (BINA)", value: <span className="text-[15px] font-normal text-muted-foreground">לא מסונכרן</span>, title: "מחיר המכירה מ-BINA לא מסונכרן עדיין, ולכן אין עמודת אחוז מהמחיר." },
  ];

  /* ---------- Workers ---------- */
  const lowPct = compare.data?.lowOutputPct ?? 80;
  const isCheckUnits = (row: WorkerComparisonRow) => row.pctOfRated !== null && row.pctOfRated < CHECK_UNITS_PCT;
  const workerAll = useMemo(
    () => [...(compare.data?.rows ?? [])].sort((a, b) => (a.pctOfRated ?? Infinity) - (b.pctOfRated ?? Infinity) || b.productionSeconds - a.productionSeconds),
    [compare.data],
  );
  const lowCount = workerAll.filter((row) => row.pctOfRated !== null && row.pctOfRated < lowPct).length;
  const workerRows = below ? workerAll.filter((row) => row.pctOfRated !== null && row.pctOfRated < lowPct) : workerAll;
  const pareto = useMemo(() => paretoOf(compare.data?.reasons ?? []), [compare.data]);
  const paretoMax = pareto[0]?.seconds ?? 0;
  const workerSeconds = workerAll.reduce((sum, row) => sum + row.productionSeconds, 0);
  const lostSeconds = workerAll.reduce((sum, row) => sum + row.setupSeconds + row.stoppageSeconds, 0);
  const noStandard = workerAll.length > 0 && workerAll.every((row) => row.ratedUnitsPerHour === null);

  const workerColumns: DataColumn<WorkerComparisonRow>[] = [
    {
      key: "worker",
      header: "עובד",
      width: 168,
      exportValue: (row) => row.workerName,
      cell: (row) => (
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className="truncate font-medium">{row.workerName}</span>
          <IdCell value={row.workerCode} className="shrink-0 text-[12px] text-muted-foreground" />
        </span>
      ),
    },
    { key: "station", header: "תחנה", exportValue: (row) => row.stationName ?? "", cell: (row) => row.stationName ?? <Dash reason="בלי תחנה" /> },
    { key: "production", header: "שעות ייצור (ש:ד)", width: 104, numeric: true, sum: true, value: (row) => row.productionSeconds / 60, formatTotal: (total) => hm(total), exportLabel: "שעות ייצור", exportType: "hours", exportValue: (row) => hours2(row.productionSeconds), cell: (row) => <Duration minutes={row.productionSeconds / 60} /> },
    { key: "units", header: "יח׳ טובות", width: 80, numeric: true, exportType: "integer", value: (row) => row.goodUnits, cell: (row) => <Num value={row.goodUnits} /> },
    { key: "rate", header: "יח׳ לשעה", width: 72, numeric: true, exportType: "decimal", value: (row) => row.unitsPerHour, cell: (row) => <Num value={row.unitsPerHour} /> },
    { key: "standard", header: "תקן (יח׳/שעה)", width: 96, numeric: true, hideBelow: "lg", exportType: "decimal", value: (row) => row.ratedUnitsPerHour, cell: (row) => <Num value={row.ratedUnitsPerHour} reason="לתחנה אין קצב מדורג" /> },
    {
      key: "pct",
      header: <span title={`תקן = הקצב המדורג של התחנה (הגדרות תחנה). הקו השחור = ${lowPct}%.`}>% מהתקן</span>,
      exportLabel: "% מהתקן",
      width: 168,
      exportType: "percent",
      exportValue: (row) => (row.pctOfRated === null ? null : row.pctOfRated / 100),
      value: (row) => row.pctOfRated,
      cell: (row) => {
        if (row.pctOfRated === null) return <Dash reason="לתחנה אין קצב מדורג" />;
        if (isCheckUnits(row)) return <StatusMark text="בדוק יחידות" tone="due" title={`${Math.round(row.pctOfRated)}% מהתקן: כנראה לא דווחו יחידות`} />;
        const low = row.pctOfRated < lowPct;
        return (
          <span className="inline-flex items-center gap-2">
            <StandardBar pct={row.pctOfRated} lowPct={lowPct} />
            <Pct value={row.pctOfRated} className={low ? "font-medium text-due" : undefined} />
          </span>
        );
      },
    },
    { key: "setup", header: "הכנה (ש:ד)", width: 80, numeric: true, hideBelow: "xl", sum: true, value: (row) => row.setupSeconds / 60, formatTotal: (total) => hm(total), exportLabel: "שעות הכנה", exportType: "hours", exportValue: (row) => hours2(row.setupSeconds), cell: (row) => <Duration minutes={row.setupSeconds / 60} /> },
    { key: "stoppage", header: "עצירה (ש:ד)", width: 80, numeric: true, hideBelow: "xl", sum: true, value: (row) => row.stoppageSeconds / 60, formatTotal: (total) => hm(total), exportLabel: "שעות עצירה", exportType: "hours", exportValue: (row) => hours2(row.stoppageSeconds), cell: (row) => <Duration minutes={row.stoppageSeconds / 60} /> },
  ];

  const paretoColumns: DataColumn<Pareto>[] = [
    { key: "label", header: "סיבה", exportValue: (r) => r.label, cell: (r) => r.label },
    { key: "state", header: "סוג", width: 72, exportValue: (r) => MACHINE_STATE[r.machineState], cell: (r) => MACHINE_STATE[r.machineState] },
    { key: "time", header: "זמן (ש:ד)", width: 96, numeric: true, sum: true, value: (r) => r.seconds / 60, formatTotal: (total) => hm(total), exportLabel: "זמן (שעות)", exportType: "hours", exportValue: (r) => hours2(r.seconds), cell: (r) => <InCellBar value={r.seconds} max={paretoMax}>{hm(r.seconds / 60)}</InCellBar> },
    { key: "count", header: "פעמים", width: 64, numeric: true, sum: true, exportType: "integer", value: (r) => r.eventCount, cell: (r) => <Num value={r.eventCount} /> },
    { key: "share", header: "%", width: 56, numeric: true, exportType: "percent", exportValue: (r) => r.share / 100, cell: (r) => <Pct value={r.share} /> },
    { key: "cumulative", header: "% מצטבר", width: 72, numeric: true, exportType: "percent", exportValue: (r) => r.cumulative / 100, cell: (r) => <Pct value={r.cumulative} /> },
  ];

  const workerFigures: FigureItem[] = [
    { key: "workers", label: "עובד ותחנה", value: int(workerAll.length), href: url.hrefWith({ below: null }) },
    { key: "below", label: `מתחת ל-${lowPct}% מהתקן`, value: int(lowCount), tone: lowCount ? "due" : "neutral", href: url.hrefWith({ below: "1" }), active: below },
    { key: "production", label: "שעות ייצור (ש:ד)", value: hm(workerSeconds / 60) },
    { key: "lost", label: "הכנה ועצירה (ש:ד)", value: hm(lostSeconds / 60), href: "#reasons" },
  ];

  /* ---------- Export ---------- */
  const periodText = rangeLabel(range.from, range.to);
  const exportSheets: XlsxSheet[] = tab === "jobs"
    ? [
        sheetFromColumns("פירוט", jobColumns, jobRows),
        {
          name: "לפי עובד ותחנה",
          columns: [
            { key: "job", label: "פק״ע", type: "id" },
            { key: "station", label: "תחנה", type: "text" },
            { key: "worker", label: "עובד", type: "text" },
            { key: "code", label: "מספר עובד", type: "id" },
            { key: "hours", label: "שעות", type: "hours", sum: true },
            { key: "production", label: "שעות ייצור", type: "hours", sum: true },
            { key: "setup", label: "שעות הכנה", type: "hours", sum: true },
            { key: "stoppage", label: "שעות עצירה", type: "hours", sum: true },
            { key: "units", label: "יח׳ טובות", type: "integer" },
          ],
          rows: jobRows.flatMap((job) => job.lines.map((line) => ({
            job: job.jobNumber, station: line.stationName ?? "", worker: line.workerName, code: line.workerCode,
            hours: hours2(line.totalSeconds), production: hours2(line.productionSeconds), setup: hours2(line.setupSeconds), stoppage: hours2(line.stoppageSeconds), units: line.goodUnits,
          }))),
        },
      ]
    : [sheetFromColumns("פירוט", workerColumns, workerRows), sheetFromColumns("סיבות הכנה ועצירה", paretoColumns, pareto)];
  const exportRows = tab === "jobs" ? jobRows.length : workerRows.length;

  const active = tab === "jobs" ? jobs : compare;
  const setPeriod = (change: { period: PortalPeriod; from?: string | null; to?: string | null }) =>
    url.set({ period: change.period === "month" ? null : change.period, from: change.period === "custom" ? change.from ?? null : null, to: change.period === "custom" ? change.to ?? null : null });

  const periodControl = (
    <PeriodChips value={period} presets={LABOUR_PRESETS} labels={LABOUR_PERIOD_LABELS} from={range.from} to={range.to} onChange={setPeriod} size="compact" />
  );
  const chips: ActiveChip[] = below ? [{ key: "below", label: `מתחת ל-${lowPct}% מהתקן`, onRemove: () => url.set({ below: null }) }] : [];

  return (
    <AppPage variant="fluid" className="space-y-2 lg:pt-2">
      <PageHeader
        title="עלות עבודה"
        showTitleOnPhone
        context={<span className="num whitespace-nowrap">{periodText}</span>}
        actions={[<span key="period" className="contents max-lg:hidden">{periodControl}</span>]}
        exportSlot={
          <ExportButton
            filename={xlsxFilename(tab === "jobs" ? "עלות עבודה לפי פקע" : "תפוקה לפי עובד", { from: range.from, to: range.to })}
            sheets={exportSheets}
            disabled={!exportRows}
            details={{
              title: tab === "jobs" ? "עלות עבודה לפי פק״ע" : "תפוקה מול תקן לפי עובד",
              range: periodText,
              filters: below ? [["סינון", `מתחת ל-${lowPct}% מהתקן`]] : undefined,
              source: "משמרות בתחנות ותעריפי השעה",
              caveats: tab === "jobs"
                ? ["עלות = שעות בפק״ע כפול תעריף השעה של העובד באותו יום. שעות של עובד בלי תעריף לא מתומחרות.", "יחידות של תחנות שונות לא מסוכמות זו עם זו.", "מחיר מכירה מ-BINA לא מסונכרן עדיין, ולכן אין עמודת אחוז מהמחיר."]
                : [`תקן = הקצב המדורג של התחנה. מתחת ל-${lowPct}% מסומן; מתחת ל-${CHECK_UNITS_PCT}% כנראה לא דווחו יחידות.`],
            }}
          />
        }
        overflow={[
          { label: "נוכחות ושעות", href: `/admin/hr/attendance?week=${range.to}` },
          { label: "תעריפים ומזהים", href: "/admin/hr/attendance?settings=1" },
        ]}
        nudge={
          tab === "workers" && lowCount > 0 ? (
            <AskChip variant="nudge" requires="get_labour_table" label={`${lowCount} מתחת ל-${lowPct}% · למה? ›`} prompt={`טבלה של עובדים מתחת ל-${lowPct}% מהתקן בתקופה ${periodText}: עובד, תחנה, שעות ייצור, יחידות, אחוז מהתקן וסיבות ההכנה והעצירה המובילות.`} />
          ) : undefined
        }
        tabs={{ tabs: [{ id: "jobs", label: "לפי פק״ע" }, { id: "workers", label: "לפי עובד" }], ariaLabel: "תצוגת עלות עבודה" }}
        screen={{
          screen: "labor",
          tab,
          filters: { תקופה: periodText, ...(below ? { סינון: `מתחת ל-${lowPct}% מהתקן` } : {}) },
          counts: tab === "jobs" ? { rows: jobRows.length } : { rows: workerRows.length, belowStandard: lowCount },
        }}
      />

      {tooLong ? null : <FigureStrip items={tab === "jobs" ? jobFigures : workerFigures} loading={active.loading} note={tab === "jobs" ? undefined : noStandard ? "לתחנות אין קצב מדורג" : undefined} ariaLabel="סיכום התקופה" />}

      {/* Desktop: the period sits in the header and "מתחת ל-80%" is the figure above (a filter), so no toolbar row
          is spent unless a filter is on (its chip) or a refresh is running. Phone: the chips scroll under the strip. */}
      <div className="lg:hidden">{periodControl}</div>
      {chips.length || active.refreshing ? (
        <div className="flex flex-wrap items-center gap-2">
          <ActiveFilterChips chips={chips} onClearAll={() => url.set({ below: null })} />
          {active.refreshing ? <RefreshingHint /> : null}
        </div>
      ) : null}

      {tooLong ? (
        <InlineError text={`אפשר להציג עד ${MAX_RANGE_DAYS} ימים. בחרו טווח קצר יותר.`} />
      ) : tab === "jobs" ? (
        <div id="labor-jobs" className="scroll-mt-20">
        <DataTable
          density="compact"
          scrollX
          totals
          caption="עלות עבודה לפי פק״ע"
          columns={jobColumns}
          rows={jobRows}
          rowKey={(job) => job.jobId}
          sort={sort}
          onSortChange={(next) => url.set({ sort: next.key === "cost" && next.dir === "desc" ? null : `${next.dir === "asc" ? "-" : ""}${next.key}` })}
          loading={jobs.loading}
          refreshing={jobs.refreshing}
          error={jobs.error}
          onRetry={jobs.retry}
          screenContext={{ kind: "labour_job_cost", params: { from: range.from, to: range.to, sort: sortParam ?? "cost" } }}
          expandable={(job) => (
            <div className="space-y-2">
              <table className="w-full max-w-3xl text-[13px]">
                <caption className="sr-only">פירוט {job.jobNumber} לפי עובד ותחנה</caption>
                <thead className="text-[12px] text-muted-foreground">
                  <tr className="border-b">
                    <th scope="col" className="py-1 text-start font-semibold">תחנה</th>
                    <th scope="col" className="py-1 text-start font-semibold">עובד</th>
                    <th scope="col" className="py-1 text-end font-semibold">שעות (ש:ד)</th>
                    <th scope="col" className="py-1 text-end font-semibold">ייצור</th>
                    <th scope="col" className="py-1 text-end font-semibold">הכנה</th>
                    <th scope="col" className="py-1 text-end font-semibold">עצירה</th>
                    <th scope="col" className="py-1 text-end font-semibold">יח׳ טובות</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {job.lines.map((line) => (
                    <tr key={`${line.workerCode}-${line.stationName}`} className="h-8">
                      <td>{line.stationName ?? "—"}</td>
                      <td>{line.workerName}</td>
                      <td className="text-end"><Duration minutes={minutes(line.totalSeconds)} /></td>
                      <td className="text-end"><Duration minutes={minutes(line.productionSeconds)} /></td>
                      <td className="text-end"><Duration minutes={minutes(line.setupSeconds)} /></td>
                      <td className="text-end"><Duration minutes={minutes(line.stoppageSeconds)} /></td>
                      <td className="text-end"><Num value={line.goodUnits} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {job.reasons.length ? (
                <p className="text-[12px] text-muted-foreground">
                  סיבות מובילות: {job.reasons.slice(0, 3).map((r) => `${r.label} (${MACHINE_STATE[r.machineState]}, ${hm(r.seconds / 60)})`).join(" · ")}
                </p>
              ) : null}
            </div>
          )}
          mobileRow={(job) => (
            <div className="min-w-0">
              <div className="flex items-baseline justify-between gap-3 text-[15px]">
                <span className="truncate"><IdCell value={job.jobNumber} className="font-medium" /> · {job.customerName ?? "—"}</span>
                <span className="shrink-0">{job.cost ? <Money value={job.cost.amount} /> : <span className="num">{hm(job.totalSeconds / 60)}</span>}</span>
              </div>
              <div className="mt-0.5 text-[13px] text-muted-foreground num">
                {hm(job.totalSeconds / 60)} שעות · {int(job.goodUnits)} יח׳{unitCost(job) !== null ? ` · ${money2(unitCost(job))} ליחידה` : ""}
              </div>
            </div>
          )}
          empty={<EmptyLine text={`לא דווחה עבודה על פק״עות ב${periodText}. שעות נספרות רק ממשמרות בתחנות.`} />}
        />
        </div>
      ) : (
        <>
          <DataTable
            density="compact"
            scrollX
            totals
            caption="תפוקה מול תקן לפי עובד"
            columns={workerColumns}
            rows={workerRows}
            rowKey={(row) => `${row.workerId}-${row.stationId ?? "none"}`}
            loading={compare.loading}
            refreshing={compare.refreshing}
            error={compare.error}
            onRetry={compare.retry}
            screenContext={{ kind: "labour_day", params: { from: range.from, to: range.to, view: "output_vs_standard", below: below || undefined } }}
            mobileRow={(row) => (
              <div className="min-w-0">
                <div className="flex items-baseline justify-between gap-3 text-[15px]">
                  <span className="truncate font-medium">{row.workerName}</span>
                  <span className="shrink-0">{row.pctOfRated === null ? <Dash reason="לתחנה אין קצב מדורג" /> : isCheckUnits(row) ? <StatusMark text="בדוק יחידות" tone="due" /> : <Pct value={row.pctOfRated} className={row.pctOfRated < lowPct ? "text-due" : undefined} />}</span>
                </div>
                <div className="mt-0.5 text-[13px] text-muted-foreground num">{row.stationName ?? "—"} · {hm(row.productionSeconds / 60)} ייצור · {int(row.goodUnits)} יח׳</div>
              </div>
            )}
            empty={<EmptyLine text={below ? `אין עובדים מתחת ל-${lowPct}% מהתקן ב${periodText}.` : `אין זמני ייצור ב${periodText}.`} />}
          />
          <Section id="reasons" title="סיבות הכנה ועצירה" count={pareto.length || null}>
            <DataTable
              density="compact"
              totals
              caption="סיבות הכנה ועצירה"
              columns={paretoColumns}
              rows={pareto}
              rowKey={(r) => `${r.machineState}-${r.label}`}
              loading={compare.loading}
              mobileRow={(r) => (
                <div className="flex items-baseline justify-between gap-3 text-[14px]">
                  <span className="truncate">{r.label} <span className="text-muted-foreground">· {MACHINE_STATE[r.machineState]}</span></span>
                  <span className="num shrink-0">{hm(r.seconds / 60)} · <Pct value={r.cumulative} /></span>
                </div>
              )}
              empty={<EmptyLine text="לא דווחו סיבות הכנה או עצירה בתקופה." />}
            />
          </Section>
        </>
      )}

      <Footnote info="שעות בפק״ע הן סכום זמני העבודה בתחנות עבור הפק״ע. העלות היא השעות כפול תעריף השעה של כל עובד באותו יום. התקן הוא הקצב המדורג שהוגדר לתחנה.">
        {tab === "jobs" ? "עלות = שעות בתחנות × תעריף העובד. שעות בלי תעריף לא מתומחרות." : `הקו השחור בעמודה = ${lowPct}% מהתקן.`}
      </Footnote>
    </AppPage>
  );
}
