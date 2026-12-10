"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { useAdminGuard } from "@/hooks/useAdminGuard";
import { Button } from "@/components/ui/button";
import { count as formatCount, money } from "@/lib/sales/format";
import { pct } from "@/lib/format/display";
import { israelDate } from "@/lib/sales/dates";
import { useSalesResource } from "@/lib/sales/fetcher";
import { useUrlFilters, type FilterSchema } from "@/lib/sales/url-state";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import {
  exportSalesManagementWorkbookApi,
  fetchSalesActivitiesApi,
  fetchSalesClientsApi,
  fetchSalesSummaryApi,
  updateSalesActivityApi,
} from "@/lib/api/sales-daily-log";
import type { SalesActivityLog, SalesClientActivity, SalesSummary } from "@/lib/data/sales-log";
import { SALES_EVENT_TYPES, SALES_STATUSES, type SalesStatus } from "@/lib/data/sales-log-utils";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { ScopeSwitch } from "@/components/kit/page/scope-switch";
import { PageTabs } from "@/components/kit/page/page-tabs";
import { PORTAL_PERIOD_PRESETS, portalPeriodRange, type PortalPeriod } from "@/components/kit/page/period-chips";
import { FigureStrip, type FigureItem } from "@/components/kit/data/figure-strip";
import { EmptyLine } from "@/components/kit/data/states";
import { useToast } from "@/components/kit/feedback/toast";
import { SalesOverview, type ReportsLink } from "./sales-intelligence-dashboard";
import { DEFAULT_SALES_DASHBOARD_FILTERS, rangeLabel, SalesLogActiveChips, SalesLogFilters, STATUS_LABELS, type SalesDashboardFilterState } from "./sales-dashboard-filters";
import { SalesQuickReport } from "./sales-quick-report";
import { SalesReportsTable } from "./sales-reports-table";

/**
 * יומן מכירות (admin spec §5.22): transitional, out of the nav (highlights מכירות › צוות), restyled to the kit until
 * /sales/team reaches parity (decision Q3: keep it for now). R1 order: PageHeader (h1 · range · "דיווח חדש" ·
 * ⤓ ייצוא) → tabs סקירה / דיווחים with the one toolbar at the end of the same row (R11 at 1093) → active chips →
 * FigureStrip (every figure a filter link) → tables.
 * Every filter and the tab live in the URL (R13). No hero, no KPI tiles, no bar+line chart, one date format.
 */

const SCHEMA = {
  tab: { kind: "enum", values: ["overview", "reports"] },
  period: { kind: "enum", values: PORTAL_PERIOD_PRESETS, default: DEFAULT_SALES_DASHBOARD_FILTERS.period },
  from: { kind: "string" },
  to: { kind: "string" },
  rep: { kind: "string" },
  client: { kind: "string" },
  type: { kind: "enum", values: SALES_EVENT_TYPES },
  status: { kind: "enum", values: SALES_STATUSES },
  q: { kind: "string" },
  owner: { kind: "string" },
  group: { kind: "string" },
  dormancy: { kind: "enum", values: ["90", "180"] },
  cur: { kind: "string" },
  page: { kind: "number", default: 1 },
} as const satisfies FilterSchema;

/** The reports ledger loads up to 500 rows per "טען עוד" step, in API-sized chunks (the API caps a read at 200). */
const LEDGER_STEP = 500;
const API_CHUNK = 200;
const SEARCH_DEBOUNCE_MS = 300;

/** Israel-day window → the API's ISO bounds (local midnight to end of day, as before). */
const isoBounds = (from: string, to: string) => ({
  dateFrom: new Date(`${from}T00:00:00`).toISOString(),
  dateTo: new Date(`${to}T23:59:59.999`).toISOString(),
});

export function SalesDailyLogDashboard() {
  const { hasAccess } = useAdminGuard();
  const { values, set, clear, hrefFor } = useUrlFilters(SCHEMA);
  const { toast } = useToast();
  const [sheetOpen, setSheetOpen] = useState(false);

  const tab = values.tab ?? "overview";
  const period = (values.period ?? DEFAULT_SALES_DASHBOARD_FILTERS.period) as PortalPeriod;
  const today = israelDate();
  const range = useMemo(
    () => portalPeriodRange(period, new Date(`${today}T12:00:00`), { from: values.from ?? null, to: values.to ?? null }),
    [period, today, values.from, values.to],
  );
  const filters: SalesDashboardFilterState = {
    period,
    dateFrom: period === "custom" ? range.from : "",
    dateTo: period === "custom" ? range.to : "",
    salesperson: values.rep ?? "",
    client: values.client ?? "",
    eventType: values.type ?? "",
    status: values.status ?? "",
  };
  const advanced = { owner: values.owner ?? "", group: values.group ?? "", dormancy: (values.dormancy ?? "") as "" | "90" | "180" };
  const q = values.q?.trim() ?? "";
  const page = Math.max(1, values.page ?? 1);

  const serverFilters = useMemo(() => ({
    ...isoBounds(range.from, range.to),
    salesperson: values.rep || undefined,
    client: values.client || undefined,
    eventType: values.type || undefined,
    status: values.status || undefined,
    accountManager: values.owner || undefined,
    customerGroup: values.group || undefined,
    dormancyBucket: values.dormancy === "90" ? "attention" : values.dormancy === "180" ? "dormant" : undefined,
  }), [range.from, range.to, values.rep, values.client, values.type, values.status, values.owner, values.group, values.dormancy]);
  const filterKey = JSON.stringify(serverFilters);
  const ready = hasAccess === true;

  /* ---------- Data (GETs only, R14) ---------- */
  const summary = useSalesResource<SalesSummary>(ready ? `sales-log:summary:${filterKey}` : null, () => fetchSalesSummaryApi(serverFilters) as Promise<SalesSummary>);
  const wantsFollowUps = !values.status || values.status === "follow_up";
  const followUps = useSalesResource<SalesActivityLog[]>(
    ready && wantsFollowUps ? `sales-log:followups:${filterKey}:${today}` : null,
    async () => ((await fetchSalesActivitiesApi({ ...serverFilters, status: "follow_up", nextActionTo: today, limit: 50 })) as { rows: SalesActivityLog[] }).rows,
  );
  const reports = useSalesResource<{ rows: SalesActivityLog[]; count: number | null }>(
    ready && tab === "reports" ? `sales-log:reports:${filterKey}:${q}:${page}` : null,
    async () => {
      // Rows 1…page×500 (a ledger, not a pager): chunks until the step is full or the filtered set ends.
      const want = page * LEDGER_STEP;
      const rows: SalesActivityLog[] = [];
      let count: number | null = null;
      while (rows.length < want) {
        const chunk = (await fetchSalesActivitiesApi({ ...serverFilters, search: q || undefined, limit: Math.min(API_CHUNK, want - rows.length), offset: rows.length })) as { rows: SalesActivityLog[]; count: number | null };
        rows.push(...chunk.rows);
        count = chunk.count ?? count;
        if (chunk.rows.length === 0 || (count !== null && rows.length >= count)) break;
      }
      return { rows, count };
    },
  );
  const clientOptions = useSalesResource<SalesClientActivity[]>(
    ready ? "sales-log:clients" : null,
    async () => ((await fetchSalesClientsApi({ limit: 200 })) as { rows: SalesClientActivity[] }).rows,
  );

  const refetchAll = useCallback(() => {
    summary.refetch();
    followUps.refetch();
    reports.refetch();
  }, [summary, followUps, reports]);

  /* ---------- Search (debounced into ?q=; searching opens the reports list) ---------- */
  const [text, setText] = useState(values.q ?? "");
  const lastCommitted = useRef(values.q ?? "");
  useEffect(() => {
    if ((values.q ?? "") !== lastCommitted.current) {
      lastCommitted.current = values.q ?? "";
      setText(values.q ?? "");
    }
  }, [values.q]);
  useEffect(() => {
    if (text.trim() === (values.q ?? "").trim()) return;
    const timer = setTimeout(() => {
      lastCommitted.current = text.trim();
      set({ q: text.trim() || null, ...(text.trim() ? { tab: "reports" as const } : {}) });
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [set, text, values.q]);

  /* ---------- Derived ---------- */
  const analytics = summary.data?.analytics;
  const currencies = analytics?.currencies.map((row) => row.currency) ?? [];
  const currency = values.cur && currencies.includes(values.cur) ? values.cur : currencies.includes("ILS") || !currencies.length ? "ILS" : currencies[0];
  const currencyRow = analytics?.currencies.find((row) => row.currency === currency);
  const funnel = analytics?.funnel;
  const rateReliable = Boolean(analytics && funnel && (analytics.dataQuality.lostOutcomeCount > 0 || funnel.won === 0));
  const salespeople = useMemo(() => Array.from(new Set((analytics?.reps ?? []).map((row) => row.salesperson))).sort((a, b) => a.localeCompare(b, "he")), [analytics?.reps]);
  const clientNames = useMemo(() => Array.from(new Set((clientOptions.data ?? []).map((client) => client.customer_name))).filter(Boolean), [clientOptions.data]);
  const groups = useMemo(() => Array.from(new Set((clientOptions.data ?? []).map((client) => client.customer_group).filter((value): value is string => Boolean(value)))).sort((a, b) => a.localeCompare(b, "he")), [clientOptions.data]);
  const followUpRows = followUps.data ?? [];
  const dueFollowUps = wantsFollowUps ? followUpRows.length : 0;
  const overdueFollowUps = followUpRows.filter((row) => row.next_action_date && row.next_action_date < today).length;

  const reportsLink: ReportsLink = useCallback((patch) => hrefFor({
    tab: "reports",
    ...(patch.status !== undefined ? { status: patch.status as SalesStatus } : {}),
    ...(patch.type !== undefined ? { type: patch.type as (typeof SALES_EVENT_TYPES)[number] } : {}),
    ...(patch.client !== undefined ? { client: patch.client } : {}),
    ...(patch.rep !== undefined ? { rep: patch.rep } : {}),
  }), [hrefFor]);

  const moneyValue = (value: number | null | undefined) => (value === null || value === undefined ? "—" : money(value, currency));
  const figures: FigureItem[] = [
    { key: "reports", label: "דיווחים בתקופה", value: analytics ? formatCount(analytics.filteredCount) : "—", href: hrefFor({ tab: "reports", status: null }) },
    {
      key: "followups",
      // The meta goes in the label (one 56px strip row, R11) rather than a sub-line under the value.
      label: overdueFollowUps ? `לחזור היום · ${formatCount(overdueFollowUps)} באיחור` : "לחזור היום",
      value: followUps.data ? formatCount(dueFollowUps) : "—",
      tone: overdueFollowUps ? "late" : dueFollowUps ? "due" : "neutral",
      href: hrefFor({ tab: "reports", status: "follow_up" }),
      active: values.status === "follow_up",
    },
    {
      key: "open",
      label: currencyRow ? `פתוחות · ${formatCount(currencyRow.openCount)}` : "עסקאות פתוחות",
      value: currencyRow ? moneyValue(currencyRow.estimatedPipeline) : "—",
      href: hrefFor({ tab: "reports", status: "open" }),
      active: values.status === "open",
    },
    {
      key: "won",
      label: currencyRow ? `נסגרו · ${formatCount(currencyRow.wonCount)}` : "נסגרו",
      value: currencyRow ? moneyValue(currencyRow.wonRevenue) : "—",
      href: hrefFor({ tab: "reports", status: "won" }),
      active: values.status === "won",
    },
    {
      key: "rate",
      label: funnel ? `אחוז סגירה (${formatCount(funnel.won)}/${formatCount(funnel.won + funnel.lost)})` : "אחוז סגירה",
      value: funnel && rateReliable && funnel.won + funnel.lost > 0 ? pct(funnel.winRate * 100) : "—",
      // A ratio, not a set of reports: no link (the "נסגרו" figure next to it opens the won reports).
      title: rateReliable ? undefined : "דווחו עסקאות שנסגרו אבל לא עסקאות שלא נסגרו: אין עדיין אחוז אמיתי.",
    },
  ];

  /* ---------- Actions ---------- */
  const handleMarkStatus = async (activity: SalesActivityLog, status: SalesStatus) => {
    try {
      await updateSalesActivityApi(activity.id, { status });
      toast({ text: `${activity.customer_name}: ${STATUS_LABELS[status] ?? status}` });
      refetchAll();
    } catch {
      toast({ text: "העדכון לא נשמר. נסו שוב.", tone: "danger" });
    }
  };

  const [exporting, setExporting] = useState(false);
  const handleExport = async () => {
    setExporting(true);
    try {
      const blob = await exportSalesManagementWorkbookApi(serverFilters);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = xlsxFilename("יומן מכירות", { search: values.rep || values.client || null, from: range.from, to: range.to });
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch {
      toast({ text: "לא הצלחנו להפיק את קובץ האקסל. נסו שוב.", tone: "danger" });
    } finally {
      setExporting(false);
    }
  };

  const handleFilters = (patch: Partial<SalesDashboardFilterState>) => {
    const next: { -readonly [K in keyof Parameters<typeof set>[0]]: Parameters<typeof set>[0][K] } = {};
    if (patch.period !== undefined) {
      next.period = patch.period;
      next.from = patch.period === "custom" ? patch.dateFrom || null : null;
      next.to = patch.period === "custom" ? patch.dateTo || null : null;
    }
    if (patch.salesperson !== undefined) next.rep = patch.salesperson || null;
    if (patch.client !== undefined) next.client = patch.client || null;
    if (patch.eventType !== undefined) next.type = (patch.eventType || null) as (typeof SALES_EVENT_TYPES)[number] | null;
    if (patch.status !== undefined) next.status = (patch.status || null) as SalesStatus | null;
    set(next);
  };

  const handleAdvanced = (patch: Partial<typeof advanced>) => set({
    ...(patch.owner !== undefined ? { owner: patch.owner || null } : {}),
    ...(patch.group !== undefined ? { group: patch.group || null } : {}),
    ...(patch.dormancy !== undefined ? { dormancy: patch.dormancy || null } : {}),
  });
  const handleClearAll = () => {
    setText("");
    clear(["rep", "client", "type", "status", "q", "owner", "group", "dormancy", "page"]);
  };

  const errorText = (resource: { error: unknown }, what: string) => (resource.error ? `לא הצלחנו לטעון ${what}.` : null);
  const reportsTotal = reports.data?.count ?? null;
  const hasFilters = Boolean(values.rep || values.client || values.type || values.status || values.owner || values.group || values.dormancy || q);

  return (
    <AppPage variant="fluid" className="space-y-2 lg:pt-2">
      <PageHeader
        title="יומן מכירות"
        context={(
          <span className="num whitespace-nowrap">
            {rangeLabel(range.from, range.to)}
            {/* BINA sales are not filtered by the log's filters, so they sit in the header, not among the figures. */}
            {summary.data ? <span title="חשבוניות BINA מתחילת החודש, לכל הלקוחות (לא לפי הסינון)."> · מכירות BINA החודש {money(summary.data.binaMonthRevenue, "ILS")}</span> : null}
          </span>
        )}
        primary={<Button onClick={() => setSheetOpen(true)}><Plus aria-hidden />דיווח חדש</Button>}
        overflow={[{ label: "לקוחות לשיוך", href: "/sales/clients?view=unassigned" }]}
        exportSlot={(
          <Button variant="ghost" size="sm" className="gap-1.5" disabled={exporting} onClick={() => void handleExport()}>
            <span aria-hidden>⤓</span>
            {exporting ? "מכין קובץ…" : "ייצוא"}
          </Button>
        )}
        screen={{
          screen: "salesTeam",
          tab,
          filters: Object.fromEntries(Object.entries({ "תקופה": rangeLabel(range.from, range.to), "איש מכירות": values.rep, "לקוח": values.client, "מצב": values.status ? STATUS_LABELS[values.status] : undefined, "חיפוש": q || undefined }).filter((entry): entry is [string, string] => Boolean(entry[1]))),
          // `due` feeds the ✦ chip "למי לחזור היום (n)" (§4.4 Sales, admin viewing).
          counts: analytics ? { rows: analytics.filteredCount, due: dueFollowUps, dueFollowUps, overdueFollowUps } : {},
        }}
      />

      {/* R11 at 1093×700: the toolbar shares the tab row (tabs at the start, filters at the end), so the first row of
          "למי לחזור היום" starts within 310px. On phone the toolbar (search · סינון) sits under the tabs. */}
      <div className="space-y-2 lg:flex lg:items-center lg:gap-4 lg:space-y-0 lg:border-b">
        <PageTabs
          tabs={[
            { id: "overview", label: "סקירה" },
            { id: "reports", label: "דיווחים", count: analytics?.filteredCount ?? null },
          ]}
          value={tab}
          onChange={(id) => set({ tab: id === "overview" ? null : (id as "reports") }, { resetKeys: [] })}
          ariaLabel="תצוגת יומן המכירות"
          className="lg:flex-none lg:border-b-0"
        />
        <SalesLogFilters
          className="min-w-0 lg:flex-1 lg:[&>div:first-child]:justify-end"
          showChips={false}
          value={filters}
          advanced={advanced}
          search={text}
          onSearch={setText}
          onChange={handleFilters}
          onAdvancedChange={handleAdvanced}
          onClearAll={handleClearAll}
          salespeople={salespeople}
          clients={clientNames}
          groups={groups}
          refreshing={summary.refreshing || reports.refreshing}
        />
      </div>
      <SalesLogActiveChips value={filters} advanced={advanced} onChange={handleFilters} onAdvancedChange={handleAdvanced} onClearAll={handleClearAll} />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <FigureStrip items={figures} loading={summary.loading} className="min-w-0 flex-1" ariaLabel="מספרי המכירות בתקופה" />
        {currencies.length > 1 ? (
          <ScopeSwitch size="sm" ariaLabel="מטבע" options={currencies.map((value) => ({ value, label: value === "ILS" ? "₪" : value }))} value={currency} onChange={(cur) => set({ cur: cur === "ILS" ? null : cur }, { resetKeys: [] })} />
        ) : null}
      </div>

      {tab === "reports" ? (
        <SalesReportsTable
          rows={reports.data?.rows ?? []}
          paging={reportsTotal !== null && reportsTotal > LEDGER_STEP ? { mode: "more", page, pageSize: LEDGER_STEP, total: reportsTotal, onPage: (next) => set({ page: next }, { resetKeys: [] }) } : undefined}
          loading={!ready || reports.loading}
          refreshing={reports.refreshing}
          error={errorText(reports, "את הדיווחים")}
          onRetry={reports.refetch}
          onMarkStatus={(row, status) => void handleMarkStatus(row, status)}
          empty={<EmptyLine text={q ? `אין דיווח שמכיל '${q}' בתקופה הזאת.` : hasFilters ? "אין דיווחים לפי הסינון. נסו להסיר מסנן או תקופה ארוכה יותר." : "לא דווח דבר בתקופה הזאת."} />}
        />
      ) : (
        <SalesOverview
          summary={summary.data ?? null}
          followUps={wantsFollowUps ? followUpRows : []}
          currency={currency}
          loading={!ready || summary.loading || (wantsFollowUps && followUps.loading)}
          error={errorText(summary, "את נתוני המכירות")}
          onRetry={refetchAll}
          onMarkStatus={(row, status) => void handleMarkStatus(row, status)}
          reportsLink={reportsLink}
        />
      )}

      <SalesQuickReport
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        onSaved={(message) => {
          toast({ text: message });
          refetchAll();
        }}
      />
    </AppPage>
  );
}
