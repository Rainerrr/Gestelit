"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { Section } from "@/components/kit/page/section";
import { ActiveFilterChips } from "@/components/kit/page/active-filter-chips";
import { FigureStrip, type FigureItem } from "@/components/kit/data/figure-strip";
import { DataTable, type DataColumn, type SortState } from "@/components/kit/data/data-table";
import { Delta, Duration, IdCell, Num, Pct, Qty } from "@/components/kit/data/cells";
import { StatusMark } from "@/components/kit/data/status-mark";
import { EmptyLine, Footnote, InlineError, SkeletonRows } from "@/components/kit/data/states";
import { ExportButton, sheetFromColumns } from "@/components/kit/data/export-button";
import { ChartFrame } from "@/components/kit/data/chart-frame";
import { InCellBar } from "@/components/kit/data/in-cell-bar";
import { AskChip } from "@/components/ai/ask-chip";
import { israelDate } from "@/lib/manufacturing/overview";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import { DASH, binaStatus, date, int, shortDate, time, weekdayDate } from "@/lib/format/display";
import type { WeeklyOrder, WeeklySnapshot } from "@/lib/bina/weekly";
import { cn } from "@/lib/utils";
import { getJson, useSource } from "./use-source";
import { addIsraelDays, israelDayOf } from "./today-data";
import {
  elapsedDays,
  isClosedStatus,
  isDueSoon,
  parseWeekParam,
  parseWeeklyFilter,
  pctChange,
  peakDay,
  stationsFromSessions,
  weekFigures,
  weekNumber,
  weekStartOf,
  type SessionLite,
  type StationWeek,
  type WeeklyFilter,
} from "./weekly-data";

/**
 * השבוע (admin spec §5.3 / §6.8): PageHeader (week ‹ › · השבוע · ⤓) → FigureStrip with deltas vs last week →
 * intake chart (140px, time left→right) → the full incoming list → stations this week (floor shifts) → the expected
 * load per station from the incoming routes. Week, filter and sort live in the URL (?week= ?show= ?sort=).
 */

type JobsPayload = { jobs?: Array<{ job: { job_number: string; created_at?: string | null } }> };
type SessionsPayload = { sessions?: SessionLite[] };

const loadWeek = (start: string) => (signal: AbortSignal) => getJson<WeeklySnapshot>(`/api/admin/bina/weekly?start=${start}`, signal);
const loadReleased = async (signal: AbortSignal) => {
  const payload = await getJson<JobsPayload>("/api/admin/jobs?status=all", signal);
  return new Map((payload.jobs ?? []).map((row) => [String(row.job.job_number), row.job.created_at ?? null]));
};
const loadSessions = (start: string) => (signal: AbortSignal) => {
  const end = addIsraelDays(start, 7);
  return getJson<SessionsPayload>(`/api/admin/dashboard/recent-sessions?since=${start}T00:00:00%2B02:00&until=${end}T00:00:00%2B02:00&limit=2000`, signal);
};

type IncomingRow = WeeklyOrder & { releasedAt: string | null | undefined };

const FILTER_LABELS: Record<Exclude<WeeklyFilter, "all">, string> = { due_soon: "לאספקה תוך 7 ימים", not_released: "לא שוחררו" };

export function WeeklyView() {
  const router = useRouter();
  const pathname = usePathname() || "/admin/weekly";
  const params = useSearchParams();
  const today = israelDate();
  const thisWeek = weekStartOf(today);
  const start = parseWeekParam(params?.get("week"), today);
  const prevStart = addIsraelDays(start, -7);
  const isCurrent = start === thisWeek;
  const days = elapsedDays(start, today);
  const filter = parseWeeklyFilter(params?.get("show"));
  const sortParam = params?.get("sort");
  const sort: SortState = sortParam === "due" ? { key: "due", dir: "asc" } : sortParam === "quantity" ? { key: "quantity", dir: "desc" } : { key: "received", dir: "desc" };

  const current = useSource(loadWeek(start), `week:${start}`);
  const previous = useSource(loadWeek(prevStart), `week:${prevStart}`);
  const released = useSource(loadReleased, "released");
  const sessions = useSource(loadSessions(start), `sessions:${start}`);

  // A week change keeps the old data while it loads; never label last week's numbers with the new week.
  const snap = current.data?.start === start ? current.data : null;
  const prev = previous.data?.start === prevStart ? previous.data : null;
  const shifts = sessions.data && current.data?.start === start ? sessions.data.sessions ?? [] : null;

  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params?.toString() ?? "");
    if (value === null) next.delete(key);
    else next.set(key, value);
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };
  const weekHref = (week: string) => {
    const next = new URLSearchParams(params?.toString() ?? "");
    if (week === thisWeek) next.delete("week");
    else next.set("week", week);
    next.delete("show");
    const query = next.toString();
    return query ? `${pathname}?${query}` : pathname;
  };

  /* ---------- Figures ---------- */
  const now = snap ? weekFigures(snap, days) : null;
  const before = prev ? weekFigures(prev, days) : null;
  const releasedMap = released.data;
  const rowsAll: IncomingRow[] = (snap?.orders ?? []).map((order) => ({ ...order, releasedAt: releasedMap ? releasedMap.get(String(order.id)) ?? null : undefined }));
  const dueSoon = rowsAll.filter((row) => isDueSoon(row, today)).length;
  const notReleased = releasedMap ? rowsAll.filter((row) => row.releasedAt === null && !isClosedStatus(row.status)).length : null;
  const purchasesKnown = Boolean(now && before && (now.purchases > 0 || before.purchases > 0));
  const compareLabel = isCurrent && days < 7 ? `מול שבוע שעבר עד יום ${weekdayDate(addIsraelDays(prevStart, days - 1)).split(" ")[0]}` : "מול שבוע שעבר";

  const deltaOf = (key: keyof NonNullable<typeof now>) => {
    if (!now || !before) return undefined;
    const change = pctChange(now[key], before[key]);
    return change === null ? <Delta value={now[key] - before[key]} kind="abs" title={`${compareLabel}: ${int(before[key])}`} /> : <Delta value={change} title={`${compareLabel}: ${int(before[key])}`} />;
  };
  const filterHref = (show: WeeklyFilter) => {
    const next = new URLSearchParams(params?.toString() ?? "");
    if (show === "all") next.delete("show");
    else next.set("show", show);
    const query = next.toString();
    return query ? `${pathname}?${query}` : pathname;
  };
  const purchasingRange = `from=${start}&to=${addIsraelDays(start, days - 1)}`;

  const figures: FigureItem[] = [
    { key: "orders", label: "עבודות שנכנסו", value: now ? int(now.orders) : DASH, delta: deltaOf("orders"), href: filterHref("all"), active: filter === "all" && Boolean(now) },
    { key: "customers", label: "לקוחות", value: now ? int(now.customers) : DASH, delta: deltaOf("customers") },
    { key: "dueSoon", label: "לאספקה תוך 7 ימים", value: snap ? int(dueSoon) : DASH, tone: dueSoon > 0 ? "due" : undefined, href: filterHref("due_soon"), active: filter === "due_soon" },
    {
      key: "notReleased",
      label: "לא שוחררו לרצפה",
      value: notReleased === null ? DASH : int(notReleased),
      title: notReleased === null ? "רשימת העבודות ברצפה לא נטענה" : "פק״עות פתוחות ב-BINA שעוד לא שוחררו",
      href: notReleased === null ? undefined : filterHref("not_released"),
      active: filter === "not_released",
    },
    ...(purchasesKnown && now
      ? [
          { key: "purchases", label: "מסמכי רכש", value: int(now.purchases), delta: deltaOf("purchases"), href: `/purchasing?period=custom&${purchasingRange}` },
          { key: "suppliers", label: "ספקים ברכש", value: int(now.suppliers), delta: deltaOf("suppliers") },
        ]
      : []),
  ];

  /* ---------- Incoming table ---------- */
  const rows = (() => {
    const filtered = rowsAll.filter((row) =>
      filter === "due_soon" ? isDueSoon(row, today) : filter === "not_released" ? row.releasedAt === null && !isClosedStatus(row.status) : true,
    );
    const sorted = [...filtered];
    if (sort.key === "due") sorted.sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || b.id - a.id);
    else if (sort.key === "quantity") sorted.sort((a, b) => (b.quantity ?? -1) - (a.quantity ?? -1));
    return sorted;
  })();

  const columns: DataColumn<IncomingRow>[] = [
    { key: "id", header: "פק״ע", width: 84, cell: (row) => <IdCell value={row.id} />, exportType: "id", exportValue: (row) => String(row.id) },
    { key: "customer", header: "לקוח", cell: (row) => <bdi className="block truncate">{row.customer || DASH}</bdi>, exportValue: (row) => row.customer || null },
    { key: "title", header: "מוצר", hideBelow: "xl", cell: (row) => <bdi className="block truncate text-muted-foreground">{row.title || DASH}</bdi>, exportValue: (row) => row.title || null },
    { key: "quantity", header: "כמות", width: 92, numeric: true, sortable: true, value: (row) => row.quantity, cell: (row) => <Qty value={row.quantity} reason="לא צוינה כמות ב-BINA" />, exportType: "integer" },
    { key: "received", header: "התקבלה", width: 92, sortable: true, cell: (row) => <span className="num">{weekdayDate(row.received)}</span>, exportType: "date", exportValue: (row) => row.received },
    { key: "due", header: "אספקה", width: 96, sortable: true, cell: (row) => (row.due ? <span className={cn("num", isDueSoon(row, today) && !isClosedStatus(row.status) && "font-medium text-due")}>{date(row.due)}</span> : <span className="text-ink-3" title="לא צוין תאריך אספקה ב-BINA">{DASH}</span>), exportType: "date", exportValue: (row) => row.due },
    { key: "status", header: "סטטוס BINA", width: 120, hideBelow: "lg", cell: (row) => <span className="block truncate text-muted-foreground">{binaStatus(row.status) || DASH}</span>, exportValue: (row) => binaStatus(row.status) || null },
    {
      key: "released",
      header: "שחרור",
      width: 108,
      cell: (row) => row.releasedAt === undefined
        ? <span className="text-ink-3" title="רשימת העבודות ברצפה לא נטענה">{DASH}</span>
        : row.releasedAt
          ? <span className="num text-muted-foreground" title="שוחררה לרצפה">{shortDate(row.releasedAt)}</span>
          : isClosedStatus(row.status) ? null : <StatusMark text="לא שוחרר" tone="due" />,
      exportLabel: "שוחרר לרצפה",
      exportType: "date",
      exportValue: (row) => (row.releasedAt ? israelDayOf(row.releasedAt) : null),
    },
  ];

  /* ---------- Stations ---------- */
  const stationRows = shifts ? stationsFromSessions(shifts) : null;
  const maxGood = Math.max(1, ...(stationRows ?? []).map((row) => row.good));
  const stationColumns: DataColumn<StationWeek>[] = [
    { key: "station", header: "תחנה", cell: (row) => <bdi className="block truncate">{row.station}</bdi>, exportValue: (row) => row.station },
    { key: "shifts", header: "משמרות", width: 88, numeric: true, sum: true, value: (row) => row.shifts, cell: (row) => <Num value={row.shifts} />, exportType: "integer" },
    { key: "jobs", header: "עבודות", width: 88, numeric: true, value: (row) => row.jobs, cell: (row) => <Num value={row.jobs} />, exportType: "integer" },
    { key: "good", header: "יחידות תקינות", width: 128, numeric: true, sum: true, value: (row) => row.good, cell: (row) => <InCellBar value={row.good} max={maxGood}>{int(row.good)}</InCellBar>, exportType: "integer" },
    { key: "scrap", header: "פסולים", width: 88, numeric: true, sum: true, value: (row) => row.scrap, cell: (row) => <Num value={row.scrap} />, exportType: "integer" },
    { key: "scrapPct", header: "פסולים %", width: 88, numeric: true, value: (row) => row.scrapPct, cell: (row) => <Pct value={row.scrapPct} />, exportType: "percent", exportValue: (row) => (row.scrapPct === null ? null : row.scrapPct / 100) },
    { key: "downtime", header: "השבתה (ש:ד)", width: 104, numeric: true, sum: true, value: (row) => row.downtimeMin, formatTotal: (total) => <Duration minutes={total} />, cell: (row) => <Duration minutes={row.downtimeMin} />, exportLabel: "השבתה (שעות)", exportType: "hours", exportValue: (row) => Number((row.downtimeMin / 60).toFixed(2)) },
  ];

  const routeStations = snap?.stations ?? [];
  const maxRoute = Math.max(1, ...routeStations.map((station) => station.distinctOrderCount));
  // The chip's tool (weekly snapshot) reads the BINA routes, so the names come from there (never hard-coded).
  const topStations = routeStations.map((station) => station.name).slice(0, 3);

  /* ---------- Header ---------- */
  const end = addIsraelDays(start, 6);
  const rangeText = `${shortDate(start)}–${shortDate(end)}`;
  const latestSync = snap?.latestSync ?? null;
  const context: ReactNode = (
    <span className="num">
      שבוע {weekNumber(start)} · {rangeText}
      {isCurrent && days < 7 ? ` · עד יום ${weekdayDate(today).split(" ")[0]}` : ""}
      {snap ? ` · BINA ${latestSync ? (israelDayOf(latestSync) === today ? time(latestSync) : `${shortDate(latestSync)} ${time(latestSync)}`) : "לא מסונכרן"}` : ""}
    </span>
  );
  const peak = snap ? peakDay(snap.daily) : null;
  const periodText = `${date(start)}–${date(isCurrent ? today : end)}`;

  const chartData = (snap?.daily ?? []).map((day, index) => ({
    key: day.date,
    label: weekdayDate(day.date),
    value: index < days ? day.orders : null,
    highlight: isCurrent && day.date === today,
  }));

  const exportSheets = () => {
    const sheets = [sheetFromColumns("עבודות שנכנסו", columns, rows)];
    if (stationRows?.length) sheets.push(sheetFromColumns("סיכום לפי תחנה", stationColumns, stationRows));
    return sheets;
  };

  const counts: Record<string, number> = {};
  if (now) Object.assign(counts, { incoming: now.orders, customers: now.customers, dueSoon, rows: rows.length });
  if (typeof notReleased === "number") counts.notReleased = notReleased;
  if (peak) counts.peakDayCount = peak.orders;

  return (
    <AppPage variant="fluid" className="space-y-5">
      <PageHeader
        title="השבוע"
        context={context}
        actions={[
          <div key="nav" className="flex items-center gap-1" role="group" aria-label="בחירת שבוע">
            <Button asChild variant="outline" size="icon" className="h-9 w-9">
              <Link href={weekHref(prevStart)} aria-label="השבוע הקודם" scroll={false}><ChevronRight /></Link>
            </Button>
            {isCurrent ? (
              <Button variant="outline" size="icon" className="h-9 w-9" disabled aria-label="השבוע הבא"><ChevronLeft /></Button>
            ) : (
              <Button asChild variant="outline" size="icon" className="h-9 w-9">
                <Link href={weekHref(addIsraelDays(start, 7))} aria-label="השבוע הבא" scroll={false}><ChevronLeft /></Link>
              </Button>
            )}
          </div>,
          ...(isCurrent ? [] : [<Button key="this" asChild variant="outline" size="sm"><Link href={weekHref(thisWeek)} scroll={false}>השבוע</Link></Button>]),
        ]}
        exportSlot={
          <ExportButton
            filename={xlsxFilename("השבוע", { from: start, to: isCurrent ? today : end })}
            sheets={snap ? exportSheets() : []}
            disabled={!snap}
            details={{
              title: `השבוע · עבודות שנכנסו ותחנות`,
              range: periodText,
              filters: filter === "all" ? undefined : { "סינון": FILTER_LABELS[filter] },
              source: "BINA (עבודות לפי תאריך קבלה) · Gestelit (משמרות שהסתיימו)",
              freshness: latestSync ? `BINA עודכן ${date(latestSync)} ${time(latestSync)}` : "BINA לא מסונכרן",
              caveats: ["כיסוי BINA חלקי: רשומות ללא תאריך קבלה אינן משויכות לשבוע."],
            }}
          />
        }
        nudge={
          snap && now && now.orders > 0 && peak ? (
            <AskChip
              variant="nudge"
              label={`${int(now.orders)} עבודות נכנסו ${isCurrent ? "השבוע" : "בשבוע הזה"}, ${int(peak.orders)} ביום ${weekdayDate(peak.date).split(" ")[0]}. מה להכין? ›`}
              prompt={`אילו עבודות התקבלו ב-BINA בתקופה ${periodText}? מה להכין קודם לפי תאריכי האספקה? טבלה עם פק״ע, לקוח, מוצר, כמות ותאריך אספקה.`}
              requires="get_bina_weekly_snapshot"
            />
          ) : null
        }
        screen={{ screen: "weekly", filters: { "שבוע": rangeText, ...(filter === "all" ? {} : { "סינון": FILTER_LABELS[filter] }) }, counts, freshness: latestSync ?? undefined }}
      />

      {current.error && !snap ? (
        <InlineError text="לא הצלחנו לטעון את נתוני השבוע." onRetry={current.retry} />
      ) : (
        <FigureStrip items={figures} loading={!snap} note={snap && !purchasesKnown ? "רכש: לא מסונכרן לתקופה" : isCurrent && days < 7 ? compareLabel : "מול שבוע שעבר"} />
      )}

      <div className="flex flex-wrap items-center gap-2">
        <AskChip label="מה נכנס השבוע ומה להכין" prompt={`מה נכנס ב-BINA בתקופה ${periodText} ומה צריך להכין קודם? סכם לפי תאריכי אספקה, עם טבלה.`} requires="get_bina_weekly_snapshot" />
        <AskChip label="השבוע מול שבוע שעבר" prompt={`השווה את התקופה ${periodText} לאותם ימים בשבוע שקדם לה: עבודות שנכנסו, לקוחות ורכש. טבלה עם שתי התקופות וההפרש.`} requires="get_bina_weekly_snapshot" />
        {topStations.length >= 2 ? (
          <AskChip label={`השוואת תחנות: ${topStations.join(", ")}`} prompt={`לגבי עבודות BINA שהתקבלו בתקופה ${periodText}, השווה בין התחנות ${topStations.join(", ")}: מספר עבודות, שורות מסלול ותאריכי סיום מתועדים בתקופה. טבלה.`} requires="get_bina_weekly_snapshot" />
        ) : null}
      </div>

      <Section title="כניסת עבודות לפי יום" refreshing={current.refreshing && Boolean(snap)}>
        {snap ? (
          <ChartFrame kind="column" title="עבודות שנכנסו לפי יום" data={chartData} height={140} />
        ) : current.error ? null : (
          <SkeletonRows count={1} variant="line" className="h-[140px]" />
        )}
      </Section>

      <Section
        id="incoming"
        title={filter === "all" ? "עבודות שנכנסו" : `עבודות שנכנסו · ${FILTER_LABELS[filter]}`}
        count={snap ? rows.length : null}
        refreshing={(current.refreshing || released.refreshing) && Boolean(snap)}
      >
        {filter !== "all" ? <ActiveFilterChips chips={[{ key: "show", label: FILTER_LABELS[filter], onRemove: () => setParam("show", null) }]} onClearAll={() => setParam("show", null)} /> : null}
        <DataTable
          caption="עבודות שנכנסו בשבוע"
          density="compact"
          columns={columns}
          rows={rows}
          rowKey={(row) => String(row.id)}
          rowHref={(row) => (row.releasedAt ? `/admin/jobs?job=${encodeURIComponent(String(row.id))}` : `/admin/release?q=${encodeURIComponent(String(row.id))}`)}
          sort={sort}
          onSortChange={(next) => setParam("sort", next.key === "received" ? null : next.key)}
          loading={!snap && !current.error}
          error={current.error && !snap ? "לא הצלחנו לטעון." : null}
          onRetry={current.retry}
          empty={
            <EmptyLine
              text={filter === "all" ? `לא נכנסו עבודות ב-BINA ב${isCurrent ? "שבוע הזה עד עכשיו" : "שבוע הזה"} (לפי תאריך קבלה).` : `אין עבודות ${FILTER_LABELS[filter]} מבין אלה שנכנסו.`}
            />
          }
          mobileRow={(row) => (
            <div className="min-w-0">
              <div className="flex items-baseline justify-between gap-3 text-[15px]">
                <span className="min-w-0 truncate"><IdCell value={row.id} className="font-medium" /> · <bdi>{row.customer || DASH}</bdi></span>
                <span className="shrink-0 num text-[13px]">{row.due ? date(row.due) : DASH}</span>
              </div>
              <div className="mt-0.5 truncate text-[13px] text-muted-foreground">
                {[row.title, row.quantity !== null ? int(row.quantity) : null, binaStatus(row.status), row.releasedAt === null && !isClosedStatus(row.status) ? "לא שוחרר" : null].filter(Boolean).join(" · ")}
              </div>
            </div>
          )}
          screenContext={{ kind: "analytics", params: { source: "bina_weekly", week: start, show: filter } }}
        />
      </Section>

      <div className="hidden space-y-5 md:block">
        <Section title="תחנות השבוע" count={stationRows ? stationRows.length : null} refreshing={sessions.refreshing && Boolean(stationRows)}>
          <DataTable
            caption="תחנות השבוע לפי משמרות שהסתיימו"
            density="compact"
            columns={stationColumns}
            rows={stationRows ?? []}
            rowKey={(row) => row.station}
            totals
            loading={!stationRows && !sessions.error}
            error={sessions.error && !stationRows ? "לא הצלחנו לטעון את המשמרות." : null}
            onRetry={sessions.retry}
            empty={<EmptyLine text="הרצפה לא דיווחה משמרות בשבוע הזה. התחנות במסלולי העבודות שנכנסו מופיעות למטה." />}
          />
        </Section>

        <Section title="תחנות במסלולי העבודות שנכנסו" count={snap ? routeStations.length : null} collapsible defaultOpen={false}>
          {snap ? (
            routeStations.length ? (
              <div className="rounded-lg border bg-card">
                <table className="w-full table-fixed text-[13px]">
                  <caption className="sr-only">תחנות במסלולי העבודות שנכנסו</caption>
                  <thead className="bg-sunken">
                    <tr className="border-b border-rule-strong text-[12px] text-muted-foreground">
                      <th className="h-9 px-3 text-start font-semibold">תחנה (BINA)</th>
                      <th className="h-9 w-32 px-3 text-end font-semibold">עבודות</th>
                      <th className="h-9 w-32 px-3 text-end font-semibold">שורות מסלול</th>
                      <th className="h-9 w-40 px-3 text-end font-semibold">הושלמו בתקופה</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {routeStations.map((station) => (
                      <tr key={station.name} className="h-9">
                        <td className="truncate px-3"><bdi>{station.name}</bdi></td>
                        <td className="px-3 text-end"><InCellBar value={station.distinctOrderCount} max={maxRoute}>{int(station.distinctOrderCount)}</InCellBar></td>
                        <td className="num px-3 text-end">{int(station.rows)}</td>
                        <td className="num px-3 text-end">{int(station.datedCompleteRows)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyLine text={`ל-${int(snap.orderCount)} העבודות שנכנסו אין עדיין שורות מסלול ב-BINA.`} />
            )
          ) : (
            <SkeletonRows count={4} variant="row" />
          )}
        </Section>
      </div>

      <Footnote
        info={
          <>
            עבודות נספרות לפי תאריך הקבלה ב-BINA ורכש לפי תאריך המסמך. התחנות למעלה הן משמרות שהסתיימו ברצפה בשבוע; התחנות במסלולים הן מסלולי
            העבודות שנכנסו, ולא תפוקה.
            {snap && snap.missingReceivedDateCount > 0 ? ` ${int(snap.missingReceivedDateCount)} רשומות ללא תאריך קבלה אינן משויכות לאף שבוע.` : ""}
          </>
        }
      >
        כיסוי BINA חלקי · עבודות לפי תאריך קבלה
      </Footnote>
    </AppPage>
  );
}
