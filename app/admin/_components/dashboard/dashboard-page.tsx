"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpLeft, ChevronLeft, Sparkles } from "lucide-react";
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
import { AgingBars, AgingStripMini } from "@/components/kit/chart/aging-bars";
import { ChartCard } from "@/components/kit/chart/chart-card";
import { SegmentedSwitch } from "@/components/kit/chart/segmented-switch";
import { tokens } from "@/components/kit/tokens";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import { DASH, date, int, money, moneyShort, pct } from "@/lib/format/display";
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
 * Everything comes from ONE request (GET /api/admin/dashboard/summary → one database call). The period lives in
 * the URL (?period=month|quarter|year|custom&from=&to=).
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
  const loader = useMemo(() => loadDashboard(query), [query]);
  // Cached (lib/client-cache): back on /admin the numbers show at once and refresh in the background.
  const source = useSource<AdminDashboard>(loader, dashboardSourceKey(query), { pollMs: POLL_MS });

  // A period switch keeps the old numbers on screen while the new ones load; never label them with the new period.
  const data = source.data;
  const stale = Boolean(data && (data.range.from !== requested.from || data.range.to !== requested.to));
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
        label="חוב לקוחות באיחור"
        value={data.debt.overdue}
        unit="₪"
        note={
          data.debt.overdue > 0 ? (
            <><span className="text-late">{plural(data.debt.overdueCustomers, "לקוח אחד", "לקוחות")}</span> · מתוך {moneyShort(data.debt.total)} פתוח</>
          ) : (
            "אין חוב שעבר את מועד הפירעון"
          )
        }
        href={links.debtOverdue}
        description={`הערכה: ${money(data.debt.overdue)} מחשבוניות לקוח שעבר מועד הפירעון שלהן (${plural(data.debt.overdueDocs, "מסמך אחד", "מסמכים")}), מתוך ${money(data.debt.total)} פתוח. נכון להיום, לא לפי התקופה.`}
        visual={<AgingStripMini buckets={data.debt.buckets.map((b) => ({ key: b.key, value: b.amount }))} label={`גיול: ${agingRows(data.debt).map((r) => `${r.label} ${moneyShort(r.amount)}`).join(" · ")}`} />}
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

  const dock = useAssistantDock();
  const [trend, setTrend] = useState<Trend>("revenue");
  const metric = trends[trend];
  const trendHref = trend === "orders" ? links.orders : links[trend](range);
  const trendOptions = (Object.keys(trends) as Trend[]).map((value) => ({ value, label: trends[value].label }));
  const points = useMemo(() => (data ? trendPoints(data[trend].months, data.today) : []), [data, trend]);
  const year = data ? rollingYear(data[trend].months, data.today) : null;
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
  const focus = data && !stale && !source.error ? data : null;

  return (
    <AppPage variant="fluid" className="dash space-y-4 lg:px-6 lg:py-5 [&_section]:rounded-xl">
      <PageHeader
        title={TITLE}
        context={
          <span className="num">
            {periodTitle(range)}
            {range.period !== "custom" ? <> · {rangeText(range)}</> : null}
            <span className="text-ink-3"> · {compare}</span>
            {source.refreshing || stale ? <RefreshingHint className="ms-2 align-middle" /> : null}
          </span>
        }
        actions={[<PeriodControl key="period" range={requested} onChange={setPeriod} />]}
        exportSlot={data ? <ExportButton filename={filename(TITLE)} sheets={allSheets(data)} details={exportDetails(data, TITLE)} /> : undefined}
        showTitleOnPhone
        screen={{
          screen: "today",
          filters: { "תקופה": `${date(range.from)}–${date(range.to)}`, "מדד": metric.title },
          counts: data
            ? { late: data.attention.lateJobs, dueToday: data.attention.dueTodayJobs, toRelease: data.attention.toRelease, openMalfunctions: data.attention.openMalfunctions, overdueFollowUps: data.sales.overdueFollowUps, salesReadable: 1 }
            : {},
        }}
      />

      {focus && dock.available ? <DashboardBrief data={focus} /> : null}
      {source.error && data ? (
        <p role="alert" className="text-sm text-due">
          העדכון נכשל. מוצגים הנתונים מהטעינה האחרונה.{" "}
          <button type="button" className="underline" onClick={source.retry}>רענון</button>
        </p>
      ) : null}

      {/* 1. Headline tiles */}
      {/* Laid out by the width the page really has (container queries in globals.css), not the window: with the AI panel open a 1366 laptop gets 3 + 2, not 5 squeezed tiles. */}
      <section aria-label="מדדים מרכזיים" className="dash-tiles overflow-hidden border !gap-px bg-border">
        {tiles.map((tile, index) => (
          <div key={index} className="flex min-w-0 bg-card [&>*]:flex-1 max-sm:[&>*]:min-h-0 max-sm:[&>*]:px-3 max-sm:[&>*]:py-2 max-sm:[&_bdi]:text-[clamp(16px,5.4vw,23px)] max-sm:[&_.mt-auto]:hidden [&>*]:rounded-none [&>*]:border-0">{tile}</div>
        ))}
      </section>

      {/* Compare monthly measures and act on open items. */}
      <div className="dash-main">
        <ChartCard
          id="revenue"
          title={metric.title + " לפי חודש"}
          className="[&>header]:flex-wrap [&>header]:gap-y-2 [&>header>div:last-child]:max-w-full [&>header>div:last-child]:flex-wrap"
          headerAddon={<SegmentedSwitch ariaLabel="מדד להשוואה" value={trend} options={trendOptions} onChange={setTrend} />}
          meaning={
            year ? (
              <>
                {monthLabel(year.from, { short: true })} – {monthLabel(year.to, { short: true })} · <bdi className="num font-medium text-foreground">{metric.format(year.current)}</bdi>
                {yearChange !== null ? (
                  <span className={cn("num", trend === "purchasing" ? "text-ink-2" : yearChange >= 0 ? "text-ok" : "text-late")}> {yearChange >= 0 ? "▲" : "▼"} {pct(Math.abs(yearChange))}</span>
                ) : null}{" "}
                {yearChange !== null ? "מול השנה הקודמת" : null}
              </>
            ) : (
              "נתוני בינה מול החודש המקביל אשתקד"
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
          <TrendChart
            data={points}
            seriesLabel={points.length ? `12 החודשים עד ${monthLabel(points[points.length - 1].key)}` : "השנה"}
            compareLabel="אשתקד"
            format={metric.format}
            formatAxis={trend === "orders" ? int : axisMoney}
            height={208}
            ariaLabel={`${metric.title} לפי חודש: ${points.map((p) => `${p.title} ${p.value === null ? DASH : metric.format(p.value)}`).join(", ")}`}
          />
        </ChartCard>

        <AttentionCard items={attention} loading={loading} error={error} onRetry={source.retry} />
      </div>

      {/* 3. Production load · customer debt */}
      <div className="dash-pair">
        <ChartCard
          id="production"
          title="הזמנות פתוחות לפי שלב"
          meaning={data ? <>ב-BINA, נכון לעכשיו: <span className="num text-foreground">{int(data.orders.open)}</span> פתוחות{data.orders.late ? <> · <span className="num text-late">{int(data.orders.late)}</span> באיחור</> : null}</> : "ב-BINA, נכון לעכשיו"}
          href={links.jobs}
          linkLabel="עבודות"
          loading={loading}
          error={error}
          onRetry={source.retry}
          skeleton="bars"
          bodyHeight={250}
          empty={Boolean(data) && !data?.orders.stages.length}
          emptyText="אין הזמנות פתוחות ב-BINA."
          exportSlot={data ? <ExportButton filename={filename("הזמנות פתוחות לפי שלב")} sheets={ordersSheets(data)} details={exportDetails(data, "הזמנות פתוחות לפי שלב")} iconOnly label="ייצוא ל-Excel" /> : null}
          table={data ? {
            caption: "הזמנות פתוחות לפי שלב",
            columns: [
              { key: "s", label: "שלב", value: (r) => r.label },
              { key: "o", label: "פתוחות", numeric: true, value: (r) => int(r.open) },
              { key: "l", label: "באיחור", numeric: true, value: (r) => int(r.late) },
              { key: "w", label: "לאספקה השבוע", numeric: true, value: (r) => int(r.dueWeek) },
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
                description: `${stage.label}: ${int(stage.open)} פתוחות, ${int(stage.late)} באיחור, ${int(stage.dueWeek)} לאספקה השבוע`,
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
  return <Sparkline values={values} label={label} color={color} />;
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

function AttentionCard({ items, loading, error, onRetry }: { items: AttentionItem[]; loading: boolean; error: boolean; onRetry: () => void }) {
  const dock = useAssistantDock();
  return (
    <ChartCard
      id="attention"
      title="דורש טיפול היום"
      meaning="לפי דחיפות · נכון להיום"
      href={links.today}
      linkLabel="לוח היום"
      loading={loading}
      error={error}
      onRetry={onRetry}
      skeleton="list"
      bodyHeight={236}
      empty={!loading && !error && items.length === 0}
      emptyText="אין כרגע דבר דחוף: אין עבודות באיחור, תקלות פתוחות, פולואפים באיחור או פק״עות שממתינות לשחרור."
    >
      <ul className="-mx-2 divide-y divide-border">
        {items.map((item) => (
          <li key={item.key} className="group flex items-center gap-1 rounded-md hover:bg-sunken">
            <Link href={item.href} className={cn("flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-md px-2", tokens.focusRing)}>
              <bdi className={cn("num flex min-h-7 min-w-8 shrink-0 items-center justify-center rounded-md bg-sunken px-1.5 text-[15px] font-semibold", item.tone === "late" ? "bg-late/10 text-late" : item.tone === "due" ? "bg-due/10 text-due" : "text-foreground")}>{int(item.count)}</bdi>
              <span className="min-w-0 flex-1 text-[13px]">
                {item.text}
                {item.detail ? <span className="text-ink-3"> · <bdi className="num">{item.detail}</bdi></span> : null}
              </span>
              <ChevronLeft aria-hidden className="h-4 w-4 shrink-0 text-ink-3 opacity-0 transition-opacity group-hover:opacity-100" />
            </Link>
            {dock.available ? (
              <button
                type="button"
                aria-label={`בירור עם העוזר על ${item.text}`}
                title="בירור עם העוזר"
                className={cn("inline-flex size-10 shrink-0 items-center justify-center rounded-md text-ink-3 hover:bg-primary-tint hover:text-primary", tokens.focusRing)}
                onClick={() => dock.open({ prefill: `בלוח היום מופיעות ${item.count} רשומות בנושא ${item.text}. בדוק את המצב העדכני, הצג את הפריטים הדחופים עם מקורות ותאריכים והצע סדר טיפול.` })}
              >
                <Sparkles className="size-4" aria-hidden />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </ChartCard>
  );
}

/** Highlights are computed from the loaded dashboard. Only an explicit question starts an AI request. */
function DashboardBrief({ data }: { data: AdminDashboard }) {
  const dock = useAssistantDock();
  const [selected, setSelected] = useState<"production" | "revenue" | "debt">("production");
  const { orders, revenue, debt, range } = data;
  const stage = orders.stages.reduce<(typeof orders.stages)[number] | undefined>(
    (highest, row) => !highest || row.late > highest.late ? row : highest, undefined,
  );
  const difference = revenue.current - revenue.previous;
  const briefs = {
    production: {
      headline: orders.late ? `${int(orders.late)} מתוך ${int(orders.open)} הזמנות פתוחות באיחור` : "אין הזמנות פתוחות באיחור",
      detail: stage && stage.late > 0
        ? `השלב עם הכי הרבה איחורים הוא ${stage.label} (${int(stage.late)}).`
        : `${int(orders.dueWeek)} הזמנות לאספקה בשבעת הימים הקרובים.`,
      action: "תעדוף הייצור",
      question: "בדוק את ההזמנות הפתוחות בבינה לפי שלב ומועד אספקה. אילו הזמנות דורשות טיפול קודם ולמה? צרף מספרי פק״ע ותאריכים והפרד בין הזמנות בבינה לעבודות שכבר שוחררו לייצור.",
    },
    revenue: {
      headline: difference === 0 ? "ההכנסות זהות לתקופה הקודמת" : `ההכנסות ${difference > 0 ? "עלו" : "ירדו"} ב־${money(Math.abs(difference))}`,
      detail: `${int(revenue.invoices)} חשבוניות בתקופה שנבחרה מול ${int(revenue.prevInvoices)} בתקופה הקודמת.`,
      action: "ניתוח ההכנסות",
      question: `השווה הכנסות לפני מע״מ לפי לקוח מ־${date(range.from)} עד ${date(range.to)} מול ${date(range.prevFrom)} עד ${date(range.prevTo)}. מי הלקוחות שתרמו הכי הרבה לשינוי? הצג סכומים ומקורות.`,
    },
    debt: {
      headline: debt.overdue > 0 ? `${money(debt.overdue)} בחוב לקוחות באיחור לפי הערכה` : "אין חוב לקוחות באיחור לפי ההערכה",
      detail: `${int(debt.overdueDocs)} חשבוניות בפיגור אצל ${int(debt.overdueCustomers)} לקוחות.`,
      action: "תעדוף הגבייה",
      question: "דרג את חובות הלקוחות בפיגור לפי גיל החוב והסכום. ציין אילו יתרות הן הערכה, צרף מקורות והצע סדר פנייה ללקוחות.",
    },
  };
  const brief = briefs[selected];
  return (
    <section aria-label="תובנות מהנתונים" className="flex flex-wrap items-center gap-x-5 gap-y-3 border border-primary/15 bg-primary-tint px-4 py-3">
      <div className="flex min-w-0 flex-1 basis-80 items-center gap-3" aria-live="polite">
        <Sparkles className="size-5 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold leading-6">{brief.headline}</h2>
          <p className="text-[13px] leading-5 text-ink-2">{brief.detail}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:justify-between">
        <SegmentedSwitch
          ariaLabel="נושא לבדיקה"
          options={[{ label: "ייצור", value: "production" }, { label: "הכנסות", value: "revenue" }, { label: "גבייה", value: "debt" }]}
          value={selected}
          onChange={setSelected}
          className="bg-transparent max-sm:[&_button]:px-2 max-sm:[&_button]:h-9"
        />
        <button type="button" onClick={() => dock.open({ prefill: brief.question })}
          className={cn("flex min-h-10 items-center gap-2 rounded-lg bg-primary-fill px-3 max-sm:px-2 text-[13px] font-medium text-primary-fill-foreground hover:brightness-110", tokens.focusRing)}>
          {brief.action}<ArrowUpLeft className="size-4" aria-hidden />
        </button>
      </div>
    </section>
  );
}
