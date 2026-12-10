"use client";

import { useMemo, type ReactNode } from "react";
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
import { Delta, Duration, IdCell, Money, Num, Pct, Qty } from "@/components/kit/data/cells";
import { StatusMark } from "@/components/kit/data/status-mark";
import { EmptyLine, Footnote, InlineError, SkeletonRows } from "@/components/kit/data/states";
import { ExportButton, sheetFromColumns } from "@/components/kit/data/export-button";
import { ChartFrame } from "@/components/kit/data/chart-frame";
import { InCellBar } from "@/components/kit/data/in-cell-bar";
import { useBinaFreshness } from "@/components/kit/shell/freshness-chip";
import { AskChip } from "@/components/ai/ask-chip";
import { usePortal } from "@/contexts/PortalContext";
import { headerChipsForScreen } from "@/lib/ai/screen-registry";
import { israelDate } from "@/lib/manufacturing/overview";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import { DASH, binaStatus, date, freshness, int, money, shortDate, time, toneTextClass, weekdayDate } from "@/lib/format/display";
import type { WeeklyOrder, WeeklySnapshot, WeeklyStation } from "@/lib/bina/weekly";
import { cn } from "@/lib/utils";
import { getJson, useSource } from "./use-source";
import { addIsraelDays, israelDayOf } from "./today-data";
import {
  elapsedDays,
  dueState,
  invoicedInWeek,
  invoicesInWeek,
  isClosedStatus,
  isDueSoon,
  isPastDue,
  parseWeekParam,
  parseWeeklyFilter,
  pctChange,
  peakDay,
  releasesInWeek,
  stationsFromSessions,
  weekFigures,
  weekNumber,
  weekStartOf,
  type InvoiceLite,
  type SessionLite,
  type StationWeek,
  type WeeklyFilter,
} from "./weekly-data";

/**
 * השבוע (admin spec §5.3 / §6.8): PageHeader (week ‹ › · השבוע · ⤓) → FigureStrip with deltas vs last week →
 * intake chart (140px, time left→right) → the full incoming list → stations this week (floor shifts) → the expected
 * load per station from the incoming routes. Week, filter and sort live in the URL (?week= ?show= ?sort=).
 */

type JobsPayload = { jobs?: Array<{ job: { job_number: string; created_at?: string | null; customer_name?: string | null; description?: string | null; due_date?: string | null }; plannedQuantity?: number | null }> };
/** A Gestelit job (released to the floor when it was created), for the "שחרורים לרצפה" figure and its list. */
type ReleasedJob = { number: string; at: string | null; customer: string | null; title: string | null; due: string | null; planned: number | null };
type SessionsPayload = { sessions?: SessionLite[] };

const loadWeek = (start: string) => (signal: AbortSignal) => getJson<WeeklySnapshot>(`/api/admin/bina/weekly?start=${start}`, signal);
const loadReleased = async (signal: AbortSignal): Promise<ReleasedJob[]> => {
  const payload = await getJson<JobsPayload>("/api/admin/jobs?status=all", signal);
  return (payload.jobs ?? []).map((row) => ({
    number: String(row.job.job_number),
    at: row.job.created_at ?? null,
    customer: row.job.customer_name ?? null,
    title: row.job.description ?? null,
    due: row.job.due_date ?? null,
    planned: row.plannedQuantity ? row.plannedQuantity : null,
  }));
};
/**
 * Customer invoices issued from the previous week's Sunday to this week's Saturday (one paged call for both weeks),
 * for the "invoiced ₪" figure and its delta. Admin only: the production role sees no ₪ (§5.3, Q1).
 */
const loadInvoices = (from: string, to: string) => async (signal: AbortSignal) => {
  type Page = { rows?: InvoiceLite[]; count?: number | null };
  const page = (offset: number) =>
    getJson<Page>(`/api/admin/bina/finance?kind=customer_invoice&dateFrom=${from}&dateTo=${to}T23:59:59%2B02:00&limit=200&offset=${offset}`, signal);
  // Page 1 gives the count; the other pages (up to 2,000 rows) load in parallel, not one after another (perf).
  const first = await page(0);
  const docs: InvoiceLite[] = [...(first.rows ?? [])];
  if (docs.length >= 200) {
    if (typeof first.count === "number") {
      const offsets: number[] = [];
      for (let offset = 200; offset < Math.min(first.count, 2000); offset += 200) offsets.push(offset);
      for (const next of await Promise.all(offsets.map(page))) docs.push(...(next.rows ?? []));
    } else {
      for (let offset = 200; offset < 2000; offset += 200) {
        const rows = (await page(offset)).rows ?? [];
        docs.push(...rows);
        if (rows.length < 200) break;
      }
    }
  }
  return { from, docs };
};
const loadSessions = (start: string) => (signal: AbortSignal) => {
  const end = addIsraelDays(start, 7);
  return getJson<SessionsPayload>(`/api/admin/dashboard/recent-sessions?since=${start}T00:00:00%2B02:00&until=${end}T00:00:00%2B02:00&limit=2000`, signal);
};

type IncomingRow = WeeklyOrder & { releasedAt: string | null | undefined };

/** The delivery cell's tone: red once the date has passed, amber within 7 days; closed orders stay plain. */
const DUE_TONE: Record<string, string | undefined> = { late: "text-late", soon: "text-due" };

const FILTER_LABELS: Record<Exclude<WeeklyFilter, "all">, string> = { late: "עבר תאריך אספקה", due_soon: "לאספקה תוך 7 ימים", not_released: "לא שוחררו", released: "שוחררו לרצפה", invoiced: "חשבוניות ללקוח" };

/** A date range isolated left-to-right (LRI…PDI), so "6.12–12.12" never flips to "12.12–6.12" in the RTL line. */
const ltr = (text: string) => `\u2066${text}\u2069`;

export function WeeklyView() {
  const router = useRouter();
  const { user } = usePortal();
  const role = user?.portal_role ?? null;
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
  const invoices = useSource(role === "admin" ? loadInvoices(prevStart, addIsraelDays(start, 6)) : null, `invoices:${start}:${role ?? ""}`);
  const sessions = useSource(loadSessions(start), `sessions:${start}`);

  // A week change keeps the old data while it loads; never label last week's numbers with the new week.
  const snap = current.data?.start === start ? current.data : null;
  const syncLatest = useBinaFreshness();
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
  const releasedJobs = released.data;
  const releasedMap = useMemo(() => (releasedJobs ? new Map(releasedJobs.map((job) => [job.number, job.at])) : undefined), [releasedJobs]);
  const rowsAll: IncomingRow[] = (snap?.orders ?? []).map((order) => ({ ...order, releasedAt: releasedMap ? releasedMap.get(String(order.id)) ?? null : undefined }));
  // Open orders only (closed = shipped/cancelled/done); past-due ones are late, never "due soon". Each figure equals
  // the rows its filter shows and the cells the table tones.
  const dueSoon = rowsAll.filter((row) => isDueSoon(row, today)).length;
  const pastDue = rowsAll.filter((row) => isPastDue(row, today)).length;
  const releasesNow = releasedMap ? releasesInWeek(releasedMap.values(), start, days) : null;
  const releasesBefore = releasedMap ? releasesInWeek(releasedMap.values(), prevStart, days) : null;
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

  // ₪ invoiced to customers (spec §5.3), same days as the comparison; admin only, hidden when the call fails.
  const invoiceDocs = invoices.data?.from === prevStart ? invoices.data.docs : null;
  const invoicedNow = invoiceDocs ? invoicedInWeek(invoiceDocs, start, days) : null;
  const invoicedBefore = invoiceDocs ? invoicedInWeek(invoiceDocs, prevStart, days) : null;
  const invoicedFigure: FigureItem[] = role === "admin" && !invoices.error && !invoices.forbidden
    ? [{
        key: "invoiced",
        label: "חשבוניות ללקוח",
        value: invoicedNow ? money(invoicedNow.amount) : DASH,
        title: invoicedNow && invoicedBefore ? `${int(invoicedNow.count)} חשבוניות · ${compareLabel}: ${money(invoicedBefore.amount)} (${int(invoicedBefore.count)})` : "חשבוניות לקוח לפי תאריך המסמך ב-BINA",
        // Like every other figure, it filters this page: the invoices it sums, as their own list.
        href: invoicedNow ? filterHref("invoiced") : undefined,
        active: filter === "invoiced",
        spark: invoicedNow && invoicedBefore && (invoicedNow.amount > 0 || invoicedBefore.amount > 0)
          ? (() => {
              const change = pctChange(invoicedNow.amount, invoicedBefore.amount);
              const title = `${compareLabel}: ${money(invoicedBefore.amount)}`;
              // No base, or a near-empty one (▲ 9270%): no arrow; the title still carries last week's ₪.
              return change === null || Math.abs(change) > 999 ? undefined : <Delta value={change} title={title} />;
            })()
          : undefined,
      }]
    : [];

  const figureList: FigureItem[] = [
    // Short one-line labels and the Δ on the value line (the kit's spark slot): the strip stays one 56px row at 1093.
    { key: "orders", label: "נכנסו", value: now ? int(now.orders) : DASH, spark: deltaOf("orders"), title: "עבודות שנכנסו ב-BINA לפי תאריך קבלה", href: filterHref("all") },
    ...invoicedFigure,
    ...(pastDue > 0 || filter === "late"
      ? [{ key: "late", label: "באיחור", value: snap ? int(pastDue) : DASH, tone: pastDue > 0 ? ("late" as const) : undefined, title: "עבודות פתוחות שנכנסו בשבוע ותאריך האספקה שלהן עבר", href: filterHref("late"), active: filter === "late" }]
      : []),
    { key: "dueSoon", label: "אספקה ב-7 ימים", value: snap ? int(dueSoon) : DASH, tone: dueSoon > 0 ? "due" : undefined, title: "עבודות פתוחות שתאריך האספקה שלהן בשבוע הקרוב (בלי שנשלחו או בוטלו)", href: filterHref("due_soon"), active: filter === "due_soon" },
    {
      key: "notReleased",
      label: "לא שוחררו",
      value: notReleased === null ? DASH : int(notReleased),
      title: notReleased === null ? "רשימת העבודות ברצפה לא נטענה" : "פק״עות פתוחות ב-BINA שעוד לא שוחררו",
      href: notReleased === null ? undefined : filterHref("not_released"),
      active: filter === "not_released",
    },
    {
      key: "releases",
      label: "שוחררו לרצפה",
      value: releasesNow === null ? DASH : int(releasesNow),
      title: releasesNow === null ? "רשימת העבודות ברצפה לא נטענה" : "עבודות שנפתחו ברצפה בימים האלה",
      spark: releasesNow !== null && releasesBefore !== null && (releasesNow > 0 || releasesBefore > 0)
        ? (() => {
            const change = pctChange(releasesNow, releasesBefore);
            const title = `${compareLabel}: ${int(releasesBefore)}`;
            return change === null ? <Delta value={releasesNow - releasesBefore} kind="abs" title={title} /> : <Delta value={change} title={title} />;
          })()
        : undefined,
      // Its own list on this page (the jobs released in these days), so the figure equals the rows it opens.
      href: releasesNow === null ? undefined : filterHref("released"),
      active: filter === "released",
    },
    // Customers and suppliers stay in the screen context and the export; the strip keeps ≤6 figures (§3.1).
    ...(purchasesKnown && now
      ? [{ key: "purchases", label: "מסמכי רכש", value: int(now.purchases), spark: deltaOf("purchases"), href: `/purchasing?period=custom&${purchasingRange}` }]
      : []),
  ];
  // ≤6 figures (§3.1): with all seven, "לא שוחררו" gives way (the table's שחרור column still marks each one).
  const figures = figureList.length > 6 && filter !== "not_released" ? figureList.filter((item) => item.key !== "notReleased") : figureList.slice(0, 6);

  /* ---------- Incoming table ---------- */
  // "שוחררו לרצפה": the Gestelit jobs released in these days (with the BINA order's dates when it came in this week).
  const releasedRows: IncomingRow[] = (() => {
    if (filter !== "released" || !releasedJobs) return [];
    const end = addIsraelDays(start, days);
    const orders = new Map(rowsAll.map((row) => [String(row.id), row]));
    return releasedJobs
      .filter((job) => { const day = israelDayOf(job.at); return Boolean(day && day >= start && day < end); })
      .map((job) => orders.get(job.number) ?? {
        id: Number(job.number) || 0, customer: job.customer ?? "", title: job.title ?? "", received: "", due: job.due, quantity: job.planned,
        status: "", syncedAt: "", releasedAt: job.at,
      })
      .sort((a, b) => String(b.releasedAt ?? "").localeCompare(String(a.releasedAt ?? "")));
  })();
  const rows = filter === "released" ? (() => {
    const sorted = [...releasedRows];
    if (sort.key === "due") sorted.sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || b.id - a.id);
    else if (sort.key === "quantity") sorted.sort((a, b) => (b.quantity ?? -1) - (a.quantity ?? -1));
    return sorted;
  })() : (() => {
    const filtered = rowsAll.filter((row) =>
      filter === "late" ? isPastDue(row, today) : filter === "due_soon" ? isDueSoon(row, today) : filter === "not_released" ? row.releasedAt === null && !isClosedStatus(row.status) : true,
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
    // One date format per table (both date columns): "3.12.2026".
    // Dropped first when the table is narrow (the ✦ dock at 1093): the chart above already shows the intake day, and
    // שחרור (the floor manager's question) then stays on screen.
    { key: "received", header: "התקבלה", width: 104, sortable: true, hideBelow: "lg", cell: (row) => (row.received ? <span className="num">{date(row.received)}</span> : <span className="text-ink-3" title="הפק״ע לא נכנסה ב-BINA בשבוע הזה">{DASH}</span>), exportType: "date", exportValue: (row) => row.received },
    // 104px: a full "28.12.2026" in the due tone (font-medium) never truncates (§6: date cells never cut).
    { key: "due", header: "אספקה", width: 104, sortable: true, cell: (row) => (row.due ? <span className={cn("num", DUE_TONE[dueState(row, today) ?? "none"])} title={dueState(row, today) === "late" ? "תאריך האספקה עבר" : undefined}>{date(row.due)}</span> : <span className="text-ink-3" title="לא צוין תאריך אספקה ב-BINA">{DASH}</span>), exportType: "date", exportValue: (row) => row.due },
    { key: "status", header: "סטטוס BINA", width: 120, hideBelow: "lg", cell: (row) => <span className="block truncate text-muted-foreground">{binaStatus(row.status) || DASH}</span>, exportValue: (row) => binaStatus(row.status) || null },
    {
      key: "released",
      header: "שחרור",
      width: 108,
      cell: (row) => row.releasedAt === undefined
        ? <span className="text-ink-3" title="רשימת העבודות ברצפה לא נטענה">{DASH}</span>
        : row.releasedAt
          ? <span className="num text-muted-foreground" title="שוחררה לרצפה">{date(row.releasedAt)}</span>
          : isClosedStatus(row.status) ? <span className="text-ink-3" title="נשלחה או בוטלה ב-BINA: לא לשחרור">{DASH}</span> : <StatusMark text="לא שוחרר" tone="due" />,
      exportLabel: "שוחרר לרצפה",
      exportType: "date",
      exportValue: (row) => (row.releasedAt ? israelDayOf(row.releasedAt) : null),
    },
  ];

  /* ---------- "חשבוניות ללקוח" (?show=invoiced): the invoices the figure sums ---------- */
  const invoiceRows = filter === "invoiced" && invoiceDocs ? invoicesInWeek(invoiceDocs, start, days) : [];
  const invoiceColumns: DataColumn<InvoiceLite>[] = [
    { key: "party", header: "לקוח", cell: (doc) => <bdi className="block truncate font-medium">{doc.party_name?.trim() || DASH}</bdi>, exportValue: (doc) => doc.party_name?.trim() || null },
    { key: "document_no", header: "חשבונית", width: 104, cell: (doc) => (doc.document_no ? <IdCell value={doc.document_no} /> : <span className="text-ink-3">{DASH}</span>), exportType: "id", exportValue: (doc) => (doc.document_no ? String(doc.document_no) : null) },
    { key: "document_at", header: "תאריך", width: 104, cell: (doc) => <span className="num">{date(doc.document_at)}</span>, exportType: "date", exportValue: (doc) => doc.document_at },
    { key: "pka", header: "פק״ע", width: 92, hideBelow: "lg", cell: (doc) => (doc.related_work_order_id ? <IdCell value={doc.related_work_order_id} /> : null), exportType: "id", exportValue: (doc) => (doc.related_work_order_id ? String(doc.related_work_order_id) : null) },
    { key: "paid", header: "תשלום", width: 88, hideBelow: "lg", cell: (doc) => (doc.paid_status === "paid" ? <span className="text-muted-foreground">שולמה</span> : <span className="text-muted-foreground">פתוחה</span>), exportLabel: "סטטוס (לפי סימון 'שולם' בבינה)", exportValue: (doc) => (doc.paid_status === "paid" ? "שולמה" : "פתוחה") },
    { key: "amount", header: "סכום (₪)", width: 128, numeric: true, sum: true, value: (doc) => Number(doc.total_amount), formatTotal: (total) => <Money value={total} />, cell: (doc) => <Money value={Number(doc.total_amount)} />, exportType: "money" },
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
  // The stations chip names the stations that lead the visible "תחנות השבוע" table (floor shifts, never hard-coded);
  // its prompt asks the floor tool (get_production_table) for the same days. No shifts yet: the BINA routes.
  const floorStations = (stationRows ?? []).filter((row) => row.station !== "תחנה לא מצוינת").map((row) => row.station);
  const topStations = (floorStations.length >= 2 ? floorStations : routeStations.map((station) => station.name)).slice(0, 3);
  const stationsFromFloor = floorStations.length >= 2;
  const routeColumns: DataColumn<WeeklyStation>[] = [
    { key: "name", header: "תחנה (BINA)", cell: (row) => <bdi className="block truncate">{row.name}</bdi>, exportValue: (row) => row.name },
    { key: "jobs", header: "עבודות", width: 128, numeric: true, value: (row) => row.distinctOrderCount, cell: (row) => <InCellBar value={row.distinctOrderCount} max={maxRoute}>{int(row.distinctOrderCount)}</InCellBar>, exportType: "integer", exportValue: (row) => row.distinctOrderCount },
    { key: "rows", header: "שורות מסלול", width: 120, numeric: true, sum: true, value: (row) => row.rows, cell: (row) => <Num value={row.rows} />, exportType: "integer" },
    { key: "done", header: "הושלמו בתקופה", width: 128, numeric: true, sum: true, value: (row) => row.datedCompleteRows, cell: (row) => <Num value={row.datedCompleteRows} />, exportType: "integer", exportValue: (row) => row.datedCompleteRows },
  ];

  /* ---------- Header ---------- */
  const end = addIsraelDays(start, 6);
  const rangeText = ltr(`${shortDate(start)}–${shortDate(end)}`);
  // One freshness source for every screen and the top-bar chip: /api/admin/bina/sync-status (§5.2), not the snapshot.
  const latestSync = syncLatest ?? null;
  const fresh = latestSync ? freshness(latestSync) : null;
  const context: ReactNode = (
    <span className="num">
      שבוע {weekNumber(start)} · {rangeText}
      {isCurrent && days < 7 ? ` · עד יום ${weekdayDate(today).split(" ")[0]}` : ""}
      {syncLatest !== undefined ? (
        <>
          {" · "}
          {/* Toned like the top-bar chip and חשבוניות פתוחות: amber after 2h, red after 6h. */}
          <span className={cn(fresh && fresh.tone !== "neutral" && toneTextClass[fresh.tone], !latestSync && "text-late")} title={fresh?.text}>
            BINA {latestSync ? `עודכן ${israelDayOf(latestSync) === today ? time(latestSync) : `${shortDate(latestSync)} ${time(latestSync)}`}` : "לא מסונכרן"}
          </span>
        </>
      ) : null}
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
    const sheets = filter === "invoiced" ? [sheetFromColumns("חשבוניות ללקוח", invoiceColumns, invoiceRows)] : [sheetFromColumns("עבודות שנכנסו", columns, rows)];
    if (stationRows?.length) sheets.push(sheetFromColumns("סיכום לפי תחנה", stationColumns, stationRows));
    if (routeStations.length) sheets.push(sheetFromColumns("תחנות במסלולים", routeColumns, routeStations));
    return sheets;
  };

  const counts: Record<string, number> = {};
  if (now) Object.assign(counts, { incoming: now.orders, customers: now.customers, dueSoon, late: pastDue, rows: rows.length });
  if (typeof notReleased === "number") counts.notReleased = notReleased;
  if (peak) counts.peakDayCount = peak.orders;

  // "מה נכנס השבוע ומה להכין" answers about the rows this page lists (the BINA weekly snapshot by received date), not
  // the release candidates: the prompt names the tool, the period, and each order's floor state as the page shows it,
  // so the answer never says a released job "was not imported" (round-4 AI review).
  const incomingLines = rowsAll.slice(0, 30).map((row) => {
    const state = row.releasedAt ? `שוחררה לרצפה ${date(row.releasedAt)}` : row.releasedAt === null ? (isClosedStatus(row.status) ? binaStatus(row.status) || "סגורה" : "לא שוחררה") : "מצב השחרור לא נטען";
    return `${row.id} (${row.customer || "ללא לקוח"}, אספקה ${row.due ? date(row.due) : "לא צוינה"}, ${state})`;
  });
  const incomingPrompt = [
    `אילו עבודות התקבלו ב-BINA בתקופה ${periodText} ומה להכין קודם? השתמש ב-get_bina_weekly_snapshot (start ${start}) ולא ברשימת המועמדים לשחרור.`,
    incomingLines.length ? `העבודות שבמסך (${int(rowsAll.length)}): ${incomingLines.join("; ")}.` : null,
    "טבלה אחת של העבודות האלה בלבד: פק״ע, לקוח, מוצר, כמות, תאריך אספקה, שחרור לרצפה, ממוינת לפי תאריך אספקה. שמות התחנות כמו ברצפה. כותרת קצרה ועד 3 הערות.",
  ].filter(Boolean).join(" ");

  // ✦ the registry's chip set for השבוע (same labels and order as search and the dock); the prompts here name the
  // exact period on screen.
  const chipPrompts: Record<string, string> = {
    "week-incoming": incomingPrompt,
    "week-vs-last": `השווה את התקופה ${periodText} לאותם ימים בשבוע שקדם לה: עבודות שנכנסו, לקוחות ורכש. טבלה עם שתי התקופות וההפרש.`,
    "week-stations": stationsFromFloor
      ? `השווה בין התחנות ${topStations.join(", ")} ברצפה בתקופה ${periodText} (get_production_table, view scrap, מ-${start} עד ${addIsraelDays(start, days - 1)}): משמרות, יחידות תקינות ופסולים לכל תחנה. טבלה.`
      : `לגבי עבודות BINA שהתקבלו בתקופה ${periodText}, השווה בין התחנות ${topStations.join(", ")}: מספר עבודות, שורות מסלול ותאריכי סיום מתועדים בתקופה. טבלה.`,
  };
  // §4.2: one ✦ chip on the page (the caption row); "השבוע מול שבוע שעבר" and the station comparison are in the dock.
  const chips = role
    ? headerChipsForScreen("weekly", { role, counts, filters: topStations.length >= 2 ? { topStations: topStations.join(", ") } : {} })
    : [];
  // No header nudge here: its question is the first ✦ chip below and its numbers are the strip and the chart; one ✦
  // entry per question keeps the page to ≤5 purple accents (§8.1) and the header on one line with the dock open.

  return (
    <AppPage variant="fluid" className="space-y-3">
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
              generatedBy: user?.full_name || user?.email || null,
              filters: filter === "all" ? undefined : { "סינון": FILTER_LABELS[filter] },
              source: "BINA (עבודות לפי תאריך קבלה) · Gestelit (משמרות שהסתיימו)",
              freshness: latestSync ? `BINA עודכן ${date(latestSync)} ${time(latestSync)}` : "BINA לא מסונכרן",
              caveats: ["כיסוי BINA חלקי: רשומות ללא תאריך קבלה אינן משויכות לשבוע."],
            }}
          />
        }
        screen={{ screen: "weekly", filters: { "שבוע": rangeText, ...(filter === "all" ? {} : { "סינון": FILTER_LABELS[filter] }) }, counts, freshness: latestSync ?? undefined }}
      />

      {current.error && !snap ? (
        <InlineError text="לא הצלחנו לטעון את נתוני השבוע." onRetry={current.retry} />
      ) : (
        <FigureStrip
          items={figures}
          loading={!snap}
          // Two short lines that truncate with an ellipsis (full text in the title) when the dock narrows the strip.
          note={snap && !purchasesKnown ? <span className="flex min-w-0 flex-col leading-4" title="השינויים מול אותם ימים בשבוע שעבר · רכש: לא מסונכרן"><span className="truncate">מול שבוע שעבר</span><span className="truncate">רכש: לא מסונכרן</span></span> : "מול שבוע שעבר"}
        />
      )}

      {/* The chart's 13px caption shares its row with the ✦ chips (no row of their own: §6.8 budget at 1093). The
          chips scroll inside their strip, faded at the end, instead of wrapping or being cut mid-word. */}
      <section aria-label="כניסת עבודות לפי יום" className="space-y-1">
        <div className="flex min-h-8 items-center gap-3">
          <h2 className="shrink-0 text-[13px] font-semibold">כניסת עבודות לפי יום</h2>
          {chips.length ? (
            <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto pe-1 [mask-image:linear-gradient(to_left,#000_calc(100%_-_24px),transparent)] [scrollbar-width:none] max-md:hidden">
              {chips.map((chip) => (
                <AskChip
                  key={chip.id}
                  label={chip.label}
                  prompt={chipPrompts[chip.id] ?? chip.prompt}
                  requires={chip.id === "week-stations" && stationsFromFloor ? "get_production_table" : chip.requires}
                  roles={chip.roles}
                  className="min-h-7 shrink-0 py-0.5"
                />
              ))}
            </div>
          ) : null}
        </div>
        {snap ? (
          <ChartFrame kind="column" title="כניסת עבודות לפי יום" data={chartData} height={120} />
        ) : current.error ? null : (
          <SkeletonRows count={1} variant="line" className="h-[120px]" />
        )}
      </section>

      <Section
        id="incoming"
        title={filter === "all" ? "עבודות שנכנסו" : filter === "released" ? "שוחררו לרצפה בימים האלה" : filter === "invoiced" ? "חשבוניות ללקוח בימים האלה" : `עבודות שנכנסו · ${FILTER_LABELS[filter]}`}
        count={filter === "invoiced" ? (invoiceDocs ? invoiceRows.length : null) : snap ? rows.length : null}
        refreshing={(current.refreshing || released.refreshing) && Boolean(snap)}
      >
        {filter !== "all" ? <ActiveFilterChips chips={[{ key: "show", label: FILTER_LABELS[filter], onRemove: () => setParam("show", null) }]} onClearAll={() => setParam("show", null)} /> : null}
        {filter === "invoiced" ? (
          <DataTable<InvoiceLite>
            caption="חשבוניות ללקוח בשבוע"
            density="compact"
            columns={invoiceColumns}
            rows={invoiceRows}
            rowKey={(doc) => String(doc.bina_id ?? `${doc.document_no}-${doc.document_at}`)}
            // Open invoices have a drawer in חשבוניות פתוחות; paid ones have no page of their own.
            rowHref={(doc) => (doc.paid_status !== "paid" && doc.bina_id ? `/purchasing/finance?tab=docs&doc=${encodeURIComponent(doc.bina_id)}` : undefined)}
            totals={{ label: `סה״כ (${int(invoiceRows.length)} חשבוניות)` }}
            loading={!invoiceDocs && !invoices.error}
            error={invoices.error && !invoiceDocs ? "לא הצלחנו לטעון את החשבוניות." : null}
            onRetry={invoices.retry}
            empty={<EmptyLine text="לא הופקו חשבוניות לקוח בש״ח בימים האלה (לפי תאריך המסמך ב-BINA)." />}
            mobileRow={(doc) => (
              <div className="min-w-0">
                <div className="flex items-baseline justify-between gap-3 text-[15px]">
                  <bdi className="min-w-0 truncate font-medium">{doc.party_name?.trim() || DASH}</bdi>
                  <Money value={Number(doc.total_amount)} className="shrink-0" />
                </div>
                <div className="mt-0.5 truncate text-[13px] text-muted-foreground">
                  חשבונית <bdi dir="ltr" className="num">{doc.document_no ?? DASH}</bdi> · <span className="num">{date(doc.document_at)}</span>
                </div>
              </div>
            )}
            screenContext={{ kind: "open_debts", params: { source: "bina_weekly_invoices", week: start }, rowCount: invoiceRows.length }}
          />
        ) : (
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
                <span className={cn("shrink-0 num text-[13px]", DUE_TONE[dueState(row, today) ?? "none"])}>{row.due ? date(row.due) : DASH}</span>
              </div>
              <div className="mt-0.5 truncate text-[13px] text-muted-foreground">
                {[row.title, row.quantity !== null ? int(row.quantity) : null, binaStatus(row.status), row.releasedAt === null && !isClosedStatus(row.status) ? "לא שוחרר" : null].filter(Boolean).join(" · ")}
              </div>
            </div>
          )}
          screenContext={{ kind: "analytics", params: { source: "bina_weekly", week: start, show: filter } }}
        />
        )}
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
          {/* The kit table (sticky header, totals); its rows go to the page's Excel as "תחנות במסלולים". */}
          <DataTable
            caption="תחנות במסלולי העבודות שנכנסו"
            density="compact"
            columns={routeColumns}
            rows={routeStations}
            rowKey={(row) => row.name}
            totals
            loading={!snap && !current.error}
            error={current.error && !snap ? "לא הצלחנו לטעון." : null}
            onRetry={current.retry}
            empty={<EmptyLine text={`ל-${int(snap?.orderCount ?? 0)} העבודות שנכנסו אין עדיין שורות מסלול ב-BINA.`} />}
          />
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
