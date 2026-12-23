"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { LockKeyhole, CloudOff, LoaderCircle, ChevronLeft } from "lucide-react";
import { FloorExceptions } from "./floor-exceptions";
import { DashboardBrief, type Topic } from "./dashboard-brief";
import { PressIcon, PressMark } from "@/components/kit/press-icons";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useAssistantDock } from "@/components/ai/assistant-dock";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { ExportButton } from "@/components/kit/data/export-button";
import { RefreshingHint } from "@/components/kit/data/states";
import { KpiTile } from "@/components/kit/chart/kpi-tile";
import { Sparkline } from "@/components/kit/chart/sparkline";
import { TrendChart } from "@/components/kit/chart/trend-chart";
import { BarList, type BarListRow } from "@/components/kit/chart/bar-list";
import { AgingBars } from "@/components/kit/chart/aging-bars";
import { ChartCard } from "@/components/kit/chart/chart-card";
import { SegmentedSwitch } from "@/components/kit/chart/segmented-switch";
import { tokens } from "@/components/kit/tokens";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import { DASH, date, int, time, money, moneyShort, pct } from "@/lib/format/display";
import { compareText, israelToday, monthLabel, periodTitle, rangeFromParams, rangeQuery, rangeText, type DashboardPeriod } from "@/lib/dashboard/period";
import { completeMonths, type AdminDashboard } from "@/lib/dashboard/types";
import { cn } from "@/lib/utils";
import { useSource } from "../home/use-source";
import { dashboardSourceKey, loadDashboard } from "./dashboard-resource";
import { PeriodControl } from "./period-control";
import {
  agingRows,
  allSheets,
  attentionItems,
  debtSheets,
  exportDetails,
  links,
  ordersSheets,
  purchasingSheets,
  revenueSheets,
  rollingYear,
  salesSheets,
  shareOf,
  trendPoints,
  type AttentionItem,
} from "./dashboard-model";

/**
 * תמונת מצב (/admin): the owner's dashboard. Read top to bottom in five seconds:
 *   1. a selectable brief and five headline tiles (revenue, orders in, overdue customer debt, purchasing, sales activity), each with its
 *      change against the same days of the previous period and a 12-month trend, each a link to its list;
 *   2. revenue, orders or purchasing by month against last year, beside "דורש טיפול היום" (the old היום board, condensed);
 *   3. open orders by production stage · customer debt by age;
 *   4. top customers / suppliers · sales activity by rep.
 * The summary comes from ONE request (GET /api/admin/dashboard/summary → one database call). The period lives in
 * the URL (?period=month|quarter|year|custom&from=&to=). Opening a floor exception loads its own cached queue.
 */

const trends = {
  revenue: { label: "הכנסות", title: "הכנסות לפני מע״מ", link: "לפי נציג", format: money, sheets: revenueSheets },
  orders: { label: "הזמנות", title: "הזמנות שנכנסו", link: "דוח שבועי", format: int, sheets: ordersSheets },
  purchasing: { label: "רכש", title: "הוצאות רכש", link: "לפי ספק", format: money, sheets: purchasingSheets },
};
type Trend = keyof typeof trends;

const TITLE = "תמונת מצב";
const POLL_MS = 5 * 60_000;

const axisMoney = (value: number) => (value === 0 ? "0" : moneyShort(value).replace(/\s*₪$/, ""));
const plural = (n: number, one: string, many: string) => (n === 1 ? one : `${int(n)} ${many}`);

export function DashboardPage() {
  const router = useRouter();
  const pathname = usePathname() || "/admin";
  const params = useSearchParams();
  const today = israelToday();
  const requested = rangeFromParams(params, today);
  const query = rangeQuery(requested);
  const loader = loadDashboard(query);
  // Cached (lib/client-cache): back on /admin the numbers show at once and refresh in the background.
  const source = useSource<AdminDashboard>(loader, dashboardSourceKey(query), { pollMs: POLL_MS });

  // A period switch keeps the old numbers on screen while the new ones load; never label them with the new period.
  const data = source.forbidden ? null : source.data;
  const stale = Boolean(data && (data.range.period !== requested.period || data.range.from !== requested.from || data.range.to !== requested.to));
  // Labels, comparisons and links always describe the numbers on screen (the loaded range); the period control
  // shows what was asked for, and "מרענן…" bridges the two while the new numbers load.
  const range = data ? data.range : requested;
  const loading = source.loading;
  const error = source.error && !data;
  const compare = compareText(range);

  const setPeriod = (next: { period: DashboardPeriod; from?: string; to?: string }) => {
    const q = rangeQuery({ period: next.period, from: next.from ?? requested.from, to: next.to ?? requested.to });
    router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false });
  };

  const [ranking, setRanking] = useState<"customers" | "suppliers">("customers");
  const filename = (area: string) => xlsxFilename(area, { from: range.from, to: range.to });

  /* ---------- Tiles ---------- */
  const tiles = data ? [
      <KpiTile
        key="revenue"
        label="הכנסות לפני מע״מ"
        value={data.revenue.current}
        unit="₪"
        delta={{ current: data.revenue.current, previous: data.revenue.previous, good: "up", compare, formatAbs: (v) => `${int(v)} ₪` }}
        href={links.revenue(range)}
        description={`הכנסות ${periodTitle(range)}: ${money(data.revenue.current)} ב-${plural(data.revenue.invoices, "חשבונית אחת", "חשבוניות")}; ${compare}: ${money(data.revenue.previous)}`}
        visual={<Spark points={data.revenue.months} firstAt={data.revenue.firstAt} today={data.today} title="הכנסות לפי חודש" format={money} />}
      />,
      <KpiTile
        key="orders"
        label="הזמנות שנכנסו"
        value={data.orders.received}
        delta={{ current: data.orders.received, previous: data.orders.prevReceived, good: "up", compare }}
        href={links.orders}
        description={`הזמנות (פק״עות) שנכנסו ל-BINA ${periodTitle(range)}: ${int(data.orders.received)}; ${compare}: ${int(data.orders.prevReceived)}. ${int(data.orders.open)} פתוחות כעת.`}
        visual={<Spark points={data.orders.months} firstAt={data.orders.firstAt} today={data.today} title="הזמנות שנכנסו לפי חודש" format={int} />}
      />,
      <KpiTile
        key="debt"
        label="חוב בפיגור · היום (הערכה)"
        value={data.debt.overdue}
        unit="₪"
        note={
          data.debt.overdue > 0 ? (
            <><span className="text-late">{plural(data.debt.overdueCustomers, "לקוח אחד", "לקוחות")}</span> · מתוך {moneyShort(data.debt.total)}</>
          ) : (
            "אין חוב שעבר את מועד הפירעון"
          )
        }
        href={links.debtOverdue}
        description={`הערכה: ${money(data.debt.overdue)} מחשבוניות לקוח שעבר מועד הפירעון שלהן (${plural(data.debt.overdueDocs, "מסמך אחד", "מסמכים")}), מתוך ${money(data.debt.total)} פתוח. נכון להיום, לא לפי התקופה.`}
        visual={data.debt.total > 0 ? (
          <div className="space-y-1">
            <div className="text-[13px] text-ink-2"><bdi className="num font-medium">{pct(100 * data.debt.overdue / data.debt.total)}</bdi> מהחוב בפיגור</div>
            <div className="h-1.5 overflow-hidden rounded-full bg-sunken" aria-hidden>
              <div className="h-full rounded-full bg-late" style={{ width: Math.max(0, Math.min(100, 100 * data.debt.overdue / data.debt.total)) + "%" }} />
            </div>
          </div>
        ) : null}
      />,
      <KpiTile
        key="purchasing"
        label="רכש"
        value={data.purchasing.current}
        unit="₪"
        delta={{ current: data.purchasing.current, previous: data.purchasing.previous, compare, formatAbs: (v) => `${int(v)} ₪` }}
        href={links.purchasing(range)}
        description={`רכש ${periodTitle(range)}: ${money(data.purchasing.current)} ב-${plural(data.purchasing.invoices, "חשבונית ספק אחת", "חשבוניות ספק")} מ-${plural(data.purchasing.suppliers, "ספק אחד", "ספקים")}; ${compare}: ${money(data.purchasing.previous)}`}
        visual={<Spark points={data.purchasing.months} firstAt={data.purchasing.firstAt} today={data.today} title="רכש לפי חודש" format={money} color="hsl(var(--chart-bar))" />}
      />,
      <KpiTile
        key="sales"
        label="פעילות מכירות"
        value={data.sales.current}
        delta={{ current: data.sales.current, previous: data.sales.previous, good: "up", compare }}
        href={links.sales(range)}
        description={`דיווחי פעילות ביומן המכירות ${periodTitle(range)}: ${int(data.sales.current)} (${int(data.sales.meetings)} פגישות, ${int(data.sales.won)} נסגרו); ${compare}: ${int(data.sales.previous)}`}
        visual={<Spark points={data.sales.months} firstAt={data.sales.firstAt} today={data.today} title="דיווחי פעילות לפי חודש" format={int} />}
      />,
    ] : (
    ["הכנסות לפני מע״מ", "הזמנות שנכנסו", "חוב לקוחות באיחור", "רכש", "פעילות מכירות"].map((label) => (
      <KpiTile key={label} label={label} value={null} loading={loading} unavailable={error ? "לא הצלחנו לטעון" : null} />
    ))
  );

  const [topic, setTopic] = useState<Topic>("production");
  const [stage, setStage] = useState("");
  const chosenStage = topic === "production" && stage && data?.orders.stages.some(row => row.label === stage && row.late > 0) ? stage : "";
  const [trend, setTrend] = useState<Trend>("revenue");
  const metric = trends[trend];
  const trendHref = trend === "orders" ? links.orders : links[trend](range);
  const trendOptions = (Object.keys(trends) as Trend[]).map((value) => ({ value, label: trends[value].label }));
  const year = useMemo(() => data ? rollingYear(data[trend].months, data.today) : null, [data, trend]);
  const points = useMemo(() => {
    if (!data) return [];
    const months = data[trend].months;
    // The headline and the columns must describe the same complete 12 months.
    return trendPoints(year ? months.filter((point) => point.month <= year.to) : months, data.today);
  }, [data, trend, year]);
  const yearChange = year && year.previous > 0 ? ((year.current - year.previous) / year.previous) * 100 : null;

  /* ---------- Rankings ---------- */
  const rankRows: BarListRow[] = !data
    ? []
    : ranking === "customers"
      ? data.revenue.top.slice(0, 7).map((row) => ({
          key: `c${row.code ?? row.name}`,
          label: row.name,
          value: row.amount,
          display: `${int(row.amount)} ₪`,
          aside: pct(shareOf(row, data.revenue.current)),
          sub: plural(row.count, "חשבונית אחת", "חשבוניות"),
          href: row.code !== null ? links.customer(row.code) : undefined,
          description: `${row.name}: ${money(row.amount)}, ${pct(shareOf(row, data.revenue.current))} מההכנסות בתקופה`,
        }))
      : data.purchasing.top.slice(0, 7).map((row) => ({
          key: `s${row.code ?? row.name}`,
          label: row.name,
          value: row.amount,
          display: `${int(row.amount)} ₪`,
          aside: pct(shareOf(row, data.purchasing.current)),
          sub: plural(row.invoices ?? 0, "חשבונית אחת", "חשבוניות"),
          href: row.code !== null ? links.supplier(range, row.code) : undefined,
          description: `${row.name}: ${money(row.amount)}, ${pct(shareOf(row, data.purchasing.current))} מהרכש בתקופה`,
        }));

  const attention = data ? attentionItems(data, money) : [];
  const previousSnapshot = stale || source.error;
  const reportDates = range.period === "custom" ? rangeText(range, today) : periodTitle(range) + " · " + rangeText(range);

  return (
    <AppPage variant="fluid" className="dash space-y-4 lg:px-6 lg:py-5">
      <PageHeader
        title={TITLE}
        context={
          <div className="dashboard-asof">
            {data ? <><bdi>{date(data.today)}</bdi>
              {data.asOf ? <span>עודכן ב־<bdi>{time(data.asOf)}</bdi></span> : null}</> : loading ? "טוען נתונים…" : null}
            {source.refreshing ? <RefreshingHint /> : null}
          </div>
        }
        actions={!data ? [] : [<a key="report" href="#period-report" className="inline-flex items-center gap-1 rounded-lg text-[14px] font-medium text-primary hover:underline"><PressIcon name="trend" className="size-4" />למדדים</a>]}
        showTitleOnPhone
        screen={{
          screen: "today",
          filters: {
            "נושא": topic === "production" ? "הזמנות בבינה" : topic === "revenue" ? "הכנסות" : "גבייה",
            ...(chosenStage && !previousSnapshot ? { "שלב ייצור": chosenStage } : {}),
            "תקופת הדוח": `${date(range.from)}–${date(range.to)}`,
            "מדד בתרשים": metric.title,
          },
          counts: data && !previousSnapshot
            ? { lateBinaOrders: data.orders.late, late: data.attention.lateJobs, dueToday: data.attention.dueTodayJobs, toRelease: data.attention.toRelease, openMalfunctions: data.attention.openMalfunctions, overdueFollowUps: data.sales.overdueFollowUps, salesReadable: 1 }
            : {},
        }}
      />

      {error ? (
        <div role="alert" className="press-stop">
          <ProofSheet state={source.forbidden ? "locked" : "offline"} />
          <div>
            <h2>{source.forbidden ? "אין הרשאה לצפות בנתוני הניהול." : "לא הצלחנו לטעון את תמונת המצב."}</h2>
            <p>{source.forbidden ? "אם התפקיד שלך דורש גישה, יש לבקש ממנהל המערכת הרשאה לנתוני הניהול." : "אין כרגע נתונים להצגה. כדאי לבדוק את החיבור ולנסות שוב."}</p>
            {!source.forbidden && <button type="button" onClick={source.retry}>נסה שוב</button>}
          </div>
        </div>
      ) : <>
      {data && previousSnapshot && !source.refreshing ? (
        <p role="alert" className="dashboard-notice">
          העדכון נכשל. מוצגים הנתונים מהטעינה האחרונה עבור {reportDates}.
          <button type="button" onClick={source.retry}>רענון</button>
        </p>
      ) : null}
      <div className="daily-operations">
        {data ? <DashboardBrief data={data} selected={topic} setSelected={setTopic} stale={previousSnapshot} activeStage={chosenStage} onStageChange={setStage} /> :
          <div className="press-pending" role="status">
            <ProofSheet state="pending" />
            <span>בטעינה · הזמנות, הכנסות וגבייה</span>
          </div>}
        <AttentionCard items={attention} data={data} stale={previousSnapshot} loading={loading} />
      </div>

      <div id="period-report" className="flex scroll-mt-16 flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="text-lg font-semibold">מדדים ומגמות</h2>
          <span className="num text-sm text-muted-foreground">
            {reportDates} · {compare}
          </span>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2 max-sm:w-full max-sm:justify-between">
          {stale ? <span role="status" className="text-sm text-due">{source.refreshing ? "מרענן את התקופה" : "מוצגת התקופה הקודמת"}</span> : null}
          <PeriodControl range={requested} onChange={setPeriod} />
          {data ? <span data-page-export><ExportButton filename={filename(TITLE)} sheets={allSheets(data)} details={exportDetails(data, TITLE)} /></span> : null}
        </div>
      </div>

      {/* 1. Headline tiles */}
      {/* Laid out by the width the page really has (container queries in globals.css), not the window: with the AI panel open a 1366 laptop gets 3 + 2, not 5 squeezed tiles. */}
      <section aria-label="מדדים מרכזיים" className="dash-tiles overflow-hidden border !gap-px bg-border">
        {tiles.map((tile, index) => (
          <div key={index} className="flex min-w-0 bg-card [&>*]:flex-1 max-sm:[&>*]:min-h-0 max-sm:[&>*]:px-3 max-sm:[&>*]:py-3 max-sm:[&_bdi]:text-[clamp(16px,5.4vw,23px)] max-sm:[&_.mt-auto]:hidden [&>*]:rounded-none [&>*]:border-0">{tile}</div>
        ))}
      </section>

      {/* Compare monthly measures and act on open items. */}
      <div className="min-w-0">
        <ChartCard
          id="revenue"
          title={metric.title + " לפי חודש"}
          className="[&>header]:flex-wrap [&>header]:gap-y-2 [&>header>div:last-child]:max-w-full [&>header>div:last-child]:flex-wrap"
          headerAddon={<SegmentedSwitch ariaLabel="מדד להשוואה" value={trend} options={trendOptions} onChange={setTrend} />}
          meaning={
            year ? (
              <>
                {monthLabel(year.from)} עד {monthLabel(year.to)} · <bdi className="num font-semibold text-foreground">{metric.format(year.current)}</bdi>
                {yearChange !== null ? (
                  <span className={cn("num", trend === "purchasing" ? "text-ink-2" : yearChange >= 0 ? "text-ok" : "text-late")}> {yearChange >= 0 ? "▲" : "▼"} {pct(Math.abs(yearChange))}</span>
                ) : null}{" "}
                {yearChange !== null ? "מול השנה הקודמת" : null}
              </>
            ) : (
              points.length ? <>{points[0].title} עד {points[points.length - 1].title} · מול אשתקד</> : "נתוני בינה לפי חודש"
            )
          }
          href={trendHref}
          linkLabel={metric.link}
          loading={loading}
          error={error}
          onRetry={source.retry}
          empty={Boolean(data) && points.every((p) => !p.value && !p.compare)}
          emptyText="אין נתונים למדד הזה בחודשים המוצגים."
          bodyHeight={236}
          exportSlot={data ? <ExportButton filename={filename(metric.title)} sheets={metric.sheets(data)} details={exportDetails(data, metric.title)} iconOnly label="ייצוא ל-Excel" /> : null}
          table={data ? {
            caption: metric.title + " לפי חודש מול אשתקד",
            columns: [
              { key: "m", label: "חודש", value: (p) => p.title },
              { key: "v", label: metric.label, numeric: true, value: (p) => (p.value === null ? null : metric.format(p.value)) },
              { key: "c", label: "אשתקד", numeric: true, value: (p) => (p.compare === null || p.compare === undefined ? null : metric.format(p.compare)) },
              { key: "d", label: "שינוי", numeric: true, value: (p) => (p.value !== null && p.compare ? `${p.value >= p.compare ? "▲" : "▼"} ${pct(Math.abs(((p.value - p.compare) / p.compare) * 100))}` : null) },
            ],
            rows: points,
          } : null}
        >
          <TrendChart key={trend}
            data={points}
            seriesLabel={year ? "12 חודשים מלאים" : "לפי חודש"}
            compareLabel="אשתקד"
            format={metric.format}
            formatAxis={trend === "orders" ? int : axisMoney}
            height={244}
            ariaLabel={`${metric.title} לפי חודש: ${points.map((p) => `${p.title} ${p.value === null ? DASH : metric.format(p.value)}`).join(", ")}`}
          />
        </ChartCard>

      </div>

      {/* 3. Production load · customer debt */}
      <div className="dash-pair">
        <ChartCard
          id="production"
          title="הזמנות פתוחות לפי שלב"
          meaning={data ? <>ב־BINA · <span className="num text-foreground">{int(data.orders.open)}</span> פתוחות{data.orders.late ? <> · <span className="num text-late">{int(data.orders.late)}</span> באיחור</> : null}</> : "ב-BINA, נכון לעכשיו"}
          href={links.jobs}
          linkLabel="עבודות"
          loading={loading}
          error={error}
          onRetry={source.retry}
          skeleton="bars"
          bodyHeight={250}
          empty={Boolean(data) && !data?.orders.stages.length}
          emptyText={data?.orders.open ? "אין פירוט לפי שלב בבינה." : "אין הזמנות פתוחות בבינה."}
          exportSlot={data ? <ExportButton filename={filename("הזמנות פתוחות לפי שלב")} sheets={ordersSheets(data)} details={exportDetails(data, "הזמנות פתוחות לפי שלב")} iconOnly label="ייצוא ל-Excel" /> : null}
          table={data ? {
            caption: "הזמנות פתוחות לפי שלב",
            columns: [
              { key: "s", label: "שלב", value: (r) => r.label },
              { key: "o", label: "פתוחות", numeric: true, value: (r) => int(r.open) },
              { key: "l", label: "באיחור", numeric: true, value: (r) => int(r.late) },
              { key: "w", label: "לאספקה תוך 7 ימים", numeric: true, value: (r) => int(r.dueWeek) },
            ],
            rows: data.orders.stages,
          } : null}
        >
          {data ? (
            <BarList
              ariaLabel="הזמנות פתוחות לפי שלב"
              labelWidth={112}
              legend={[
                { key: "late", label: "עבר מועד האספקה", color: "hsl(var(--chart-late-fill))" },
                { key: "week", label: "לאספקה תוך 7 ימים", color: "hsl(var(--chart-due-fill))" },
                { key: "rest", label: "השאר", color: "hsl(var(--chart-rest))" },
              ]}
              rows={data.orders.stages.map((stage) => ({
                key: stage.code ?? stage.label,
                label: stage.label,
                value: stage.open,
                display: int(stage.open),
                aside: stage.late ? <span className="text-late">{int(stage.late)} באיחור</span> : null,
                description: `${stage.label}: ${int(stage.open)} פתוחות, ${int(stage.late)} באיחור, ${int(stage.dueWeek)} לאספקה תוך 7 ימים`,
                segments: [
                  { key: "late", value: stage.late, color: "hsl(var(--chart-late-fill))" },
                  { key: "week", value: stage.dueWeek, color: "hsl(var(--chart-due-fill))" },
                  { key: "rest", value: Math.max(0, stage.open - stage.late - stage.dueWeek), color: "hsl(var(--chart-rest))" },
                ],
              }))}
            />
          ) : null}
        </ChartCard>

        <ChartCard
          id="debt"
          title="חוב לקוחות באיחור, לפי גיל"
          meaning={data ? <>הערכה להיום: <bdi className="num text-foreground">{money(data.debt.overdue)}</bdi> באיחור מתוך <bdi className="num">{moneyShort(data.debt.total)}</bdi> פתוח</> : "הערכה: חשבוניות לקוח שלא סומנו כשולמו ב-BINA"}
          href={links.debt}
          linkLabel="חשבוניות פתוחות"
          loading={loading}
          error={error}
          onRetry={source.retry}
          skeleton="aging"
          bodyHeight={250}
          empty={Boolean(data) && data?.debt.total === 0}
          emptyText="אין חשבוניות לקוח פתוחות ב-BINA."
          exportSlot={data ? <ExportButton filename={filename("גיול חוב לקוחות")} sheets={debtSheets(data)} details={exportDetails(data, "גיול חוב לקוחות")} iconOnly label="ייצוא ל-Excel" /> : null}
          table={data ? {
            caption: "חוב לקוחות לפי ימים מאז מועד הפירעון",
            columns: [
              { key: "b", label: "ימים מאז הפירעון", value: (r) => r.label },
              { key: "a", label: "סכום פתוח", numeric: true, value: (r) => `${int(r.amount)} ₪` },
              { key: "d", label: "מסמכים", numeric: true, value: (r) => int(r.docs) },
            ],
            rows: agingRows(data.debt),
          } : null}
        >
          {data ? <DebtAging debt={data.debt} /> : null}
        </ChartCard>
      </div>

      {/* 4. Rankings · sales by rep */}
      <div className="dash-pair">
        <ChartCard
          id="ranking"
          title={ranking === "customers" ? "לקוחות מובילים" : "ספקים מובילים"}
          meaning={
            data
              ? ranking === "customers"
                ? <>הכנסות בתקופה לפני מע״מ · <span className="num">{int(data.revenue.customers)}</span> לקוחות קנו</>
                : <>רכש בתקופה בש״ח · <span className="num">{int(data.purchasing.suppliers)}</span> ספקים{data.purchasing.otherCurrency ? ` · ${plural(data.purchasing.otherCurrency, "שורה אחת", "שורות")} במטבע אחר לא בסכום` : ""}</>
              : null
          }
          headerAddon={
            <SegmentedSwitch
              ariaLabel="דירוג"
              value={ranking}
              onChange={setRanking}
              options={[{ value: "customers", label: "לקוחות" }, { value: "suppliers", label: "ספקים" }]}
              className="me-1"
            />
          }
          href={ranking === "customers" ? links.revenue(range) : links.purchasing(range)}
          linkLabel={ranking === "customers" ? "לפי נציג" : "רכש"}
          loading={loading}
          error={error}
          onRetry={source.retry}
          skeleton="list"
          bodyHeight={272}
          empty={Boolean(data) && rankRows.length === 0}
          emptyText={ranking === "customers" ? "אין חשבוניות לקוח בתקופה הזו." : "אין חשבוניות ספק בתקופה הזו."}
          exportSlot={data ? <ExportButton filename={filename(ranking === "customers" ? "לקוחות מובילים" : "ספקים מובילים")} sheets={ranking === "customers" ? revenueSheets(data).slice(1) : purchasingSheets(data)} details={exportDetails(data, ranking === "customers" ? "לקוחות מובילים" : "רכש")} iconOnly label="ייצוא ל-Excel" /> : null}
          table={data ? {
            caption: ranking === "customers" ? "לקוחות מובילים בתקופה" : "ספקים מובילים בתקופה",
            columns: [
              { key: "n", label: ranking === "customers" ? "לקוח" : "ספק", value: (r) => r.label },
              { key: "a", label: "סכום", numeric: true, value: (r) => r.display },
              { key: "s", label: "חלק", numeric: true, value: (r) => r.aside },
            ],
            rows: rankRows,
          } : null}
        >
          <BarList rows={rankRows} ariaLabel={ranking === "customers" ? "לקוחות לפי הכנסות" : "ספקים לפי רכש"} labelWidth={150} />
        </ChartCard>

        <ChartCard
          id="sales"
          title="פעילות מכירות לפי נציג"
          meaning={data ? <>דיווחים ביומן המכירות בתקופה · <span className="num">{int(data.sales.meetings)}</span> פגישות · <span className="num">{int(data.sales.won)}</span> נסגרו</> : "דיווחים ביומן המכירות בתקופה"}
          href={links.sales(range)}
          linkLabel="פעילות"
          loading={loading}
          error={error}
          onRetry={source.retry}
          skeleton="list"
          bodyHeight={272}
          empty={Boolean(data) && !data?.sales.reps.length}
          emptyText="אין דיווחי פעילות בתקופה הזו."
          exportSlot={data ? <ExportButton filename={filename("פעילות מכירות")} sheets={salesSheets(data)} details={exportDetails(data, "פעילות מכירות")} iconOnly label="ייצוא ל-Excel" /> : null}
          table={data ? {
            caption: "פעילות מכירות לפי נציג",
            columns: [
              { key: "n", label: "נציג", value: (r) => r.name },
              { key: "a", label: "דיווחים", numeric: true, value: (r) => int(r.activities) },
              { key: "m", label: "פגישות", numeric: true, value: (r) => int(r.meetings) },
              { key: "w", label: "נסגרו", numeric: true, value: (r) => int(r.won) },
              { key: "o", label: "פולואפים באיחור", numeric: true, value: (r) => int(r.overdue) },
            ],
            rows: data.sales.reps,
          } : null}
        >
          {data ? (
            <BarList
              ariaLabel="דיווחי פעילות לפי נציג"
              labelWidth={150}
              color="hsl(var(--chart-current))"
              rows={data.sales.reps.slice(0, 7).map((rep) => ({
                key: rep.id ?? rep.name,
                label: rep.name,
                value: rep.activities,
                display: int(rep.activities),
                sub: `${int(rep.meetings)} פגישות · ${int(rep.won)} נסגרו`,
                aside: rep.overdue ? <span className="text-due" title="פולואפים שמועד החזרה שלהם עבר">{int(rep.overdue)} באיחור</span> : null,
                href: rep.id ? links.rep(range, rep.id) : undefined,
                description: `${rep.name}: ${int(rep.activities)} דיווחים, ${int(rep.meetings)} פגישות, ${int(rep.won)} נסגרו, ${int(rep.overdue)} פולואפים באיחור`,
              }))}
            />
          ) : null}
        </ChartCard>
      </div>
      </>}
    </AppPage>
  );
}

/** A KPI spark of the last 12 complete months, with a sentence for screen readers (first, last and peak). */
function Spark({ points, firstAt, today, title, format, color }: { points: AdminDashboard["revenue"]["months"]; firstAt: string | null; today: string; title: string; format: (v: number) => string; color?: string }) {
  const { months, values } = completeMonths(points, today, firstAt);
  if (!months.length) return null;
  const known = months.filter((_, index) => values[index] !== null);
  const peak = known.reduce((best, point) => (point.value > best.value ? point : best), known[0] ?? months[0]);
  const first = known[0] ?? months[0];
  const last = months[months.length - 1];
  const label = `${title}, ${months.length} חודשים שהסתיימו: ${monthLabel(first.month)} ${format(first.value)} עד ${monthLabel(last.month)} ${format(last.value)}, שיא ${monthLabel(peak.month)} ${format(peak.value)}`;
  if (!known.length) return null;
  return (
    <>
      <Sparkline values={values} label={label} color={color} />
      <span className="spark-dates"><bdi>{monthLabel(first.month, { short: true })}</bdi><span>חודשים מלאים</span><bdi>{monthLabel(last.month, { short: true })}</bdi></span>
    </>
  );
}

/**
 * Overdue debt by age: the four overdue bands as columns (one red hue, darker with age), and the money that is not
 * yet due as one quiet line under them; a "not yet due" column would dwarf the overdue ones and hide their shape.
 */
function DebtAging({ debt }: { debt: AdminDashboard["debt"] }) {
  const rows = agingRows(debt);
  const current = rows.find((row) => row.key === "current");
  const overdueRows = rows.filter((row) => row.key !== "current");
  return (
    <div className="flex h-full flex-col">
      {debt.overdue > 0 ? (
        <AgingBars
          ariaLabel="חוב באיחור לפי ימים מאז מועד הפירעון"
          height={150}
          buckets={overdueRows.map((row, index) => ({
            key: row.key,
            label: row.key === "1-30" ? "1–30 ימים" : `${row.label} ימים`,
            value: row.amount,
            display: row.amount ? moneyShort(row.amount) : "0",
            sub: plural(row.docs, "מסמך", "מס׳"),
            color: `hsl(var(--chart-age-${index + 1}))`,
            href: links.debtBucket(row.key),
            description: `${row.label} ימים באיחור: ${money(row.amount)} ב-${plural(row.docs, "מסמך אחד", "מסמכים")}`,
          }))}
        />
      ) : (
        <p className="flex min-h-[180px] items-center text-[13px] text-ink-3">אין חוב שעבר את מועד הפירעון.</p>
      )}
      <div className="mt-auto space-y-1 border-t pt-2.5 text-[12px] text-ink-2">
        {current ? (
          <Link href={links.debtBucket("current")} className={cn("flex items-center justify-between gap-3 rounded hover:text-foreground", tokens.focusRing)}>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-[3px]" style={{ background: "hsl(var(--chart-age-0))" }} />
              עוד לא הגיע מועד הפירעון
            </span>
            <span className="num">
              <bdi className="font-medium text-foreground">{money(current.amount)}</bdi> · {plural(current.docs, "מסמך אחד", "מסמכים")}
            </span>
          </Link>
        ) : null}
        {debt.undatedDocs || debt.badDates ? (
          <p className="text-[11px] text-ink-3">
            {debt.undatedDocs ? `${plural(debt.undatedDocs, "מסמך אחד", "מסמכים")} בלי מועד פירעון (${moneyShort(debt.undated)}) בסה״כ ולא בעמודות. ` : null}
            {debt.badDates ? `${plural(debt.badDates, "מסמך אחד", "מסמכים")} עם תאריך חשוד מחוץ לחישוב.` : null}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function AttentionCard({ items, loading, data, stale }: { items: AttentionItem[]; loading: boolean; data: AdminDashboard | null; stale: boolean }) {
  const dock = useAssistantDock();
  const [expanded, setExpanded] = useState(false);
  const [selected, select] = useState<string | null>(null);
  const focusFloor = !stale && (selected === "lateJobs" || selected === "dueToday") && items.some(item => item.key === selected);
  return (
    <ChartCard
      id="attention"
      title="לטיפול היום"
      href={links.today}
      linkLabel="לוח היום"
      loading={loading}
      skeleton="list"
      bodyHeight={236}
      meaning={data && !data.attention.lateJobs ? <>אין עבודות באיחור ברצפת הייצור · {int(data.attention.openJobs)} פתוחות</> : null}
      empty={!loading && items.length === 0}
      emptyText="אין משימות דחופות בלוח היום."
    >
      <ul id="urgent-items" data-floor={focusFloor} className="divide-y divide-border" data-expanded={expanded}>
        {items.map((item) => (
          <li key={item.key} hidden={focusFloor && selected !== item.key} data-task={item.key} data-tone={item.tone}>
            <button type="button" aria-expanded={selected === item.key} aria-controls={"urgent-" + item.key}
              className={cn("flex min-h-14 w-full items-center gap-3 rounded-xl px-2 py-2 text-start hover:bg-sunken", tokens.focusRing)}
              onClick={() => select(selected === item.key ? null : item.key)}>
              <bdi className={cn("urgent-count", item.tone === "late" && "text-late")}>{int(item.count)}</bdi>
              <span className="min-w-0 flex-1 font-medium">
                {item.text}
                {item.key === "lateJobs" && data ? (
                  <small className="block font-normal text-muted-foreground">
                    {data.attention.openJobs >= item.count ? <>מתוך {int(data.attention.openJobs)} פתוחות</> : "סך הפתוחות לא זמין"}
                    {data.orders.late > 0 ? " · החפיפה עם בינה לא ידועה" : null}
                  </small>
                ) : null}
                {item.detail ? <bdi className="num block text-right text-sm font-normal text-muted-foreground">{item.detail}</bdi> : null}
              </span>
              <span className="task-symbol"><PressIcon name={item.key} className="size-5" /></span>
              <ChevronLeft aria-hidden className={cn("size-4 shrink-0 text-ink-3 motion-safe:transition-transform",selected === item.key ? "rotate-90" : "-rotate-90")} />
            </button>
            <div id={"urgent-" + item.key} className="urgent-options" hidden={selected !== item.key}>
              {selected === item.key && data && !stale && (item.key === "lateJobs" || item.key === "dueToday") && (
                <FloorExceptions today={data.today} late={item.key === "lateJobs"} summaryCount={item.count}/>
              )}
              <Link href={item.href} className={cn("flex min-h-11 flex-1 items-center justify-center gap-1 rounded-lg bg-primary-fill px-2 text-sm font-medium text-primary-fill-foreground",tokens.focusRing)}>
                לפתיחת הרשימה<ChevronLeft className="size-4" aria-hidden />
              </Link>
              {dock.available && !stale ? (
                <button
                  type="button"
                  aria-label={`בירור עם העוזר על ${item.text}`}
                  className={cn("flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-lg bg-primary-tint px-2 text-sm font-medium text-primary", tokens.focusRing)}
                  onClick={() => dock.open({ prefill: `בלוח היום מופיעות ${item.count} רשומות בנושא ${item.text}. בדוק את המצב העדכני, הצג את הפריטים הדחופים עם מקורות ותאריכים והצע סדר טיפול.` })}
                >
                  <PressMark className="size-5" />בירור עם העוזר
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {focusFloor ? (
        <button type="button" className="floor-return" onClick={event => {
          const target = event.currentTarget.closest("section")?.querySelector<HTMLButtonElement>("#urgent-items [aria-expanded=true]");
          select(null);
          target?.focus();
        }}>חזרה לכל הנושאים</button>
      ) : items.length > 4 ? (
        <button type="button" className="mt-1 flex min-h-11 w-full items-center justify-center gap-2 border-t text-sm font-medium text-primary"
          aria-controls="urgent-items" aria-expanded={expanded} onClick={() => { setExpanded(!expanded); select(null); }}>
          {expanded ? "הצגת פחות נושאים" : `כל הנושאים (${items.length})`}
          <ChevronLeft aria-hidden className={cn("size-4 motion-safe:transition-transform", expanded ? "rotate-90" : "-rotate-90")} />
        </button>
      ) : null}
    </ChartCard>
  );
}

function ProofSheet({ state }: { state: "locked" | "offline" | "pending" }) {
  const Icon = state === "locked" ? LockKeyhole : state === "offline" ? CloudOff : LoaderCircle;
  return <span className="grid size-14 place-items-center rounded-2xl bg-primary-tint text-primary" aria-hidden>
    <Icon size={28} className={state === "pending" ? "motion-safe:animate-spin" : ""} />
  </span>;
}
