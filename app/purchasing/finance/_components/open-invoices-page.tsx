"use client";

import { useCallback, useEffect, useMemo, useState, type MouseEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { PageTabs } from "@/components/kit/page/page-tabs";
import { ActiveFilterChips, type ActiveChip } from "@/components/kit/page/active-filter-chips";
import { FigureStrip, type FigureItem } from "@/components/kit/data/figure-strip";
import { AgingStrip } from "@/components/kit/data/aging-strip";
import { DataTable, type DataColumn, type SortState } from "@/components/kit/data/data-table";
import { ExportButton } from "@/components/kit/data/export-button";
import { EmptyLine, Footnote, InlineError, RefreshingHint, SkeletonRows } from "@/components/kit/data/states";
import { IdCell, Money } from "@/components/kit/data/cells";
import { AskChip } from "@/components/ai/ask-chip";
import { useIsMdUp } from "@/components/kit/use-breakpoint";
import { useBinaFreshness } from "@/components/kit/shell/freshness-chip";
import { usePortal } from "@/contexts/PortalContext";
import { date, daysFromToday, freshness, int, money, money2, moneyShort, shortDate, time, toneTextClass } from "@/lib/format/display";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import { cn } from "@/lib/utils";
import {
  AGING_KEYS,
  AGING_LABEL,
  type AgingKey,
  CUSTOMER_SORTS,
  DOC_SORTS,
  STATUS_LABEL,
  agingByCustomer,
  applyFilters,
  computeFigures,
  daysLate,
  isValidDates,
  lateTone,
  latestSync,
  openAmount,
  parseFilters,
  sortCustomers,
  sortDocs,
  type CustomerAging,
  type CustomerSort,
  type DocSort,
  type FinanceDoc,
  type SortDir,
} from "./finance-model";
import { ESTIMATE_CAVEAT, customerSheet, documentsSheet, exportFilterWords, financeDetails } from "./finance-export";
import { MAX_ROWS, useOpenInvoices } from "./use-open-invoices";
import { InvoiceDrawer } from "./invoice-drawer";

/**
 * חשבוניות פתוחות `/purchasing/finance` (admin spec §5.16, §6.7, B7): "כמה חייבים לנו, מה באיחור, ממי לגבות קודם".
 * Users: Hila (purchasing) and Yuval (admin). Order: PageHeader → FigureStrip → AgingStrip → tabs (לפי לקוח ·
 * מסמכים) → toolbar → table → one footnote. Every figure, aging bucket and customer row is a URL filter
 * (?status= ?aging= ?customer= ?q= ?tab= ?sort= ?dir=); the invoice drawer is ?doc=.
 */

const TITLE = "חשבוניות פתוחות";
const PAGE_ROWS = 500;

type Tab = "customers" | "docs";

const blankZero = (value: number) => (Math.abs(value) < 0.005 ? null : value);

/**
 * The aging band (spec §6.7, ≤40px): bar + one line of "label ₪ share" per bucket once the band is ≥700px wide (a
 * container query, so the open dock keeps the kit's stacked three lines). Amounts never wrap. On a phone the five
 * buckets sit on one line that scrolls sideways, so the customer rows start in the first screen (Yuval's lookup).
 */
const AGING_BAND = cn(
  "min-h-[36px] overflow-x-auto [container-type:inline-size] [&_bdi]:whitespace-nowrap",
  "[@container(min-width:700px)]:[&_.block]:inline [@container(min-width:700px)]:[&_.block]:ml-1.5 [@container(min-width:700px)]:[&_bdi.block]:font-semibold",
  // One 20px text line under the bar (the cell's strut would make it 24).
  "[@container(min-width:700px)]:[&_.grid>div]:leading-5",
  // The far (left) edge fades, so a bucket cut by the screen edge reads as "scrolls on", not as a clipped number.
  "max-md:[mask-image:linear-gradient(to_left,black_82%,transparent)]",
  "max-md:-mx-4 max-md:px-4 max-md:[scrollbar-width:none] max-md:[&_.grid]:flex max-md:[&_.grid]:w-max max-md:[&_.grid]:gap-x-4",
  "max-md:[&_.block]:inline max-md:[&_.block]:ml-1 max-md:[&_bdi.block]:font-semibold",
);

/** A bucket name isolated left-to-right (LRI…PDI): "90+" and "1–30" never flip to "+90" / "30–1" in the RTL page. */
const agingText = (key: AgingKey) => (key === "current" ? AGING_LABEL[key] : `\u2066${AGING_LABEL[key]}\u2069`);

export function OpenInvoicesPage() {
  const router = useRouter();
  const pathname = usePathname() || "/purchasing/finance";
  const params = useSearchParams();
  const { user } = usePortal();
  const isAdmin = user?.portal_role === "admin";
  const mdUp = useIsMdUp();
  const { docs, total, loadedAt, loading, refreshing, error, partial, reload } = useOpenInvoices();

  const tab: Tab = params.get("tab") === "docs" ? "docs" : "customers";
  const filters = useMemo(() => parseFilters(new URLSearchParams(params.toString())), [params]);
  const docParam = params.get("doc");

  /* ---------- URL helpers ---------- */
  const hrefWith = useCallback((changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === "") next.delete(key);
      else next.set(key, value);
    }
    const query = next.toString();
    return query ? `${pathname}?${query}` : pathname;
  }, [params, pathname]);
  const setParams = useCallback((changes: Record<string, string | null>) => {
    router.replace(hrefWith(changes), { scroll: false });
  }, [hrefWith, router]);

  /* ---------- Search (debounced into ?q=) ---------- */
  const [search, setSearch] = useState(filters.q);
  const [syncedQ, setSyncedQ] = useState(filters.q);
  if (syncedQ !== filters.q) {
    // The URL changed (chip removed, back button): show it in the field.
    setSyncedQ(filters.q);
    setSearch(filters.q);
  }
  useEffect(() => {
    if (search.trim() === filters.q) return;
    const timer = setTimeout(() => setParams({ q: search.trim() || null, doc: null }), 250);
    return () => clearTimeout(timer);
  }, [search, filters.q, setParams]);

  /* ---------- Derived data ---------- */
  // One clock per data load, so figures, buckets and rows agree.
  const now = loadedAt ?? 0;
  const allFigures = useMemo(() => computeFigures(docs, now), [docs, now]);
  const filtered = useMemo(() => applyFilters(docs, filters, now), [docs, filters, now]);
  const figures = useMemo(() => computeFigures(applyFilters(docs, { ...filters, status: null, aging: null }, now), now), [docs, filters, now]);
  const customers = useMemo(() => agingByCustomer(filtered, now), [filtered, now]);
  const customerNames = useMemo(() => {
    const names = new Map<number, string>();
    for (const doc of docs) if (doc.party_code !== null && doc.party_name) names.set(doc.party_code, doc.party_name.trim());
    return names;
  }, [docs]);

  const sortParam = params.get("sort");
  const dirParam: SortDir = params.get("dir") === "asc" ? "asc" : "desc";
  const customerSort: SortState = (CUSTOMER_SORTS as readonly string[]).includes(sortParam ?? "") && tab === "customers"
    ? { key: sortParam!, dir: dirParam }
    : { key: "total", dir: "desc" };
  const docSort: SortState = (DOC_SORTS as readonly string[]).includes(sortParam ?? "") && tab === "docs"
    ? { key: sortParam!, dir: dirParam }
    : { key: "daysLate", dir: "desc" };

  const customerRows = useMemo(() => sortCustomers(customers, customerSort.key as CustomerSort, customerSort.dir), [customers, customerSort.key, customerSort.dir]);
  const docRows = useMemo(() => sortDocs(filtered, docSort.key as DocSort, docSort.dir, now), [filtered, docSort.key, docSort.dir, now]);

  // Plain rendering up to 500 rows, then "טען עוד" (spec §3.2). Totals always cover every filtered row.
  const pagesKey = `${tab}|${filters.status}|${filters.aging}|${filters.customer}|${filters.q}`;
  const [pageState, setPageState] = useState({ key: pagesKey, pages: 1 });
  const pages = pageState.key === pagesKey ? pageState.pages : 1;
  const setPages = (next: number) => setPageState({ key: pagesKey, pages: next });
  const activeRows = tab === "docs" ? docRows.length : customerRows.length;
  const shownCount = Math.min(activeRows, pages * PAGE_ROWS);
  const paging = activeRows > PAGE_ROWS ? { mode: "more" as const, page: pages, pageSize: PAGE_ROWS, total: activeRows, onPage: setPages } : undefined;

  const selectedDoc = useMemo(() => (docParam ? docs.find((doc) => doc.bina_id === docParam) ?? null : null), [docParam, docs]);
  const closeDrawer = useCallback(() => setParams({ doc: null }), [setParams]);

  /* ---------- Freshness ----------
   * One source with the top bar and סנכרון BINA (sync-status summary.latest); the documents' own sync time only
   * when that call is unavailable. The date shows whenever the time is not today. */
  const binaLatest = useBinaFreshness();
  const latest = binaLatest ?? latestSync(docs);
  const fresh = latest ? freshness(latest) : null;
  const latestText = latest ? (daysFromToday(latest) === 0 ? time(latest) : `${shortDate(latest)} ${time(latest)}`) : null;

  /* ---------- Figures (each one a filter) ---------- */
  const short = mdUp === false;
  const moneyFigure = (value: number) => (short ? moneyShort(value) : money(value));
  const figureItems: FigureItem[] = [
    {
      key: "total",
      label: short ? "חוב פתוח (הערכה)" : "חוב לקוחות פתוח (הערכה)",
      value: moneyFigure(figures.total),
      title: `${money(figures.total)} · ${int(figures.docCount)} חשבוניות · ${int(figures.customerCount)} לקוחות`,
      href: hrefWith({ status: null, aging: null, doc: null }),
      active: !filters.status && !filters.aging,
      info: ESTIMATE_CAVEAT,
    },
    {
      key: "overdue",
      label: "מזה באיחור",
      value: moneyFigure(figures.overdue),
      title: `${money(figures.overdue)} · ${int(figures.overdueCount)} חשבוניות`,
      tone: figures.overdue > 0 ? "late" : "neutral",
      href: hrefWith({ status: "overdue", aging: null, doc: null }),
      active: filters.status === "overdue",
    },
    {
      key: "week",
      label: "פירעון השבוע",
      value: moneyFigure(figures.week),
      title: `${money(figures.week)} · ${int(figures.weekCount)} חשבוניות`,
      // Amber when it counts items falling due (spec §3.1).
      tone: figures.week > 0 ? "due" : "neutral",
      href: hrefWith({ status: "week", aging: null, doc: null }),
      active: filters.status === "week",
    },
  ];

  const agingBuckets = AGING_KEYS.map((key) => ({ key, label: agingText(key), amount: figures.aging[key], href: hrefWith({ aging: key, status: null, doc: null }) }));
  // AgingStrip renders plain anchors; keep the navigation client-side so the loaded rows stay.
  const handleAgingClick = (event: MouseEvent<HTMLDivElement>) => {
    const anchor = (event.target as Element).closest("a");
    if (!anchor || event.metaKey || event.ctrlKey || event.shiftKey) return;
    const href = anchor.getAttribute("href");
    if (!href?.startsWith("/")) return;
    event.preventDefault();
    router.replace(href, { scroll: false });
  };

  /* ---------- Active filter chips ---------- */
  const chips: ActiveChip[] = [];
  if (filters.status) chips.push({ key: "status", label: STATUS_LABEL[filters.status], onRemove: () => setParams({ status: null }) });
  if (filters.aging) chips.push({ key: "aging", label: `גיל חוב: ${agingText(filters.aging)}`, onRemove: () => setParams({ aging: null }) });
  if (filters.customer !== null) chips.push({ key: "customer", label: `לקוח: ${customerNames.get(filters.customer) ?? filters.customer}`, onRemove: () => setParams({ customer: null }) });
  if (filters.q) chips.push({ key: "q", label: `חיפוש: ${filters.q}`, onRemove: () => setParams({ q: null }) });
  const clearAll = () => setParams({ status: null, aging: null, customer: null, q: null, doc: null });

  const hebrewFilters: Array<[string, string]> = chips.map((chip) => {
    const [label, ...rest] = chip.label.split(": ");
    return rest.length ? [label, rest.join(": ")] : ["סטטוס", label];
  });

  /* ---------- Columns ---------- */
  const customersTotals = useMemo(() => {
    const out: Record<string, number> = { total: 0 };
    for (const key of AGING_KEYS) out[key] = 0;
    for (const row of customers) {
      out.total += row.total;
      for (const key of AGING_KEYS) out[key] += row.buckets[key];
    }
    return out;
  }, [customers]);

  const customerColumns: DataColumn<CustomerAging>[] = [
    // 128px floor (not the kit's 160): with the ✦ dock open at 1093 the surface is ~597px, and the name may truncate
    // before סה״כ or ימי איחור scroll out of view.
    { key: "name", header: "לקוח", sortable: true, minWidth: 128, cell: (row) => <bdi className="font-medium">{row.name}</bdi> },
    ...AGING_KEYS.map((key): DataColumn<CustomerAging> => ({
      key,
      header: agingText(key),
      numeric: true,
      sortable: true,
      width: 88,
      // A bucket with no debt in the filtered rows carries nothing: it is the first to go when the table is narrow
      // (the ✦ dock at 1093), so סה״כ and ימי איחור ("ממי לגבות קודם") stay on screen without scrolling sideways.
      hideBelow: key !== "current" && Math.abs(customersTotals[key]) < 0.005 ? "lg" : undefined,
      value: (row) => row.buckets[key],
      sum: true,
      formatTotal: () => <Money value={customersTotals[key]} />,
      // A zero bucket stays blank, as in the Hashavshevet aging report.
      cell: (row) => (blankZero(row.buckets[key]) === null ? null : <Money value={row.buckets[key]} className={cn(key === "90+" && "text-late")} />),
    })),
    {
      key: "total",
      header: "סה״כ (₪)",
      numeric: true,
      sortable: true,
      width: 110,
      value: (row) => row.total,
      sum: true,
      formatTotal: () => <Money value={customersTotals.total} />,
      cell: (row) => <Money value={row.total} className="font-medium" />,
    },
    {
      key: "maxDaysLate",
      // "ממי לגבות קודם" needs this at the 1093 floor too: a short header (the full name in the tooltip) and 88px
      // buckets keep the customer name ≥180px (spec §6.7).
      header: <span title="מקסימום ימי איחור בין החשבוניות הפתוחות של הלקוח">ימי איחור</span>,
      exportLabel: "מקס׳ ימי איחור",
      numeric: true,
      sortable: true,
      width: 88,
      cell: (row) => (row.maxDaysLate === null ? null : <span className={cn("num", toneTextClass[lateTone(row.maxDaysLate)])}>{int(row.maxDaysLate)}</span>),
    },
    {
      key: "lastDocAt",
      header: "חשבונית אחרונה",
      sortable: true,
      width: 120,
      hideBelow: "xl",
      cell: (row) => (row.lastDocAt ? <span className="num">{date(row.lastDocAt)}</span> : null),
    },
  ];


  const docsOpenTotal = useMemo(() => filtered.reduce((sum, doc) => sum + (isValidDates(doc) && (doc.currency_group || "ILS") === "ILS" ? openAmount(doc) : 0), 0), [filtered]);

  const docColumns: DataColumn<FinanceDoc>[] = [
    { key: "party", header: "לקוח", sortable: true, cell: (doc) => <bdi className="font-medium">{doc.party_name?.trim() || "לקוח ללא שם"}</bdi> },
    { key: "document_no", header: "חשבונית", sortable: true, width: 96, cell: (doc) => <IdCell value={doc.document_no} /> },
    { key: "document_at", header: "תאריך", sortable: true, width: 96, hideBelow: "xl", cell: (doc) => (doc.document_at && isValidDates(doc) ? <span className="num">{date(doc.document_at)}</span> : <span className="text-ink-3" title="תאריך חשוד או חסר">—</span>) },
    {
      key: "due_at",
      header: "פירעון",
      sortable: true,
      width: 96,
      cell: (doc) => (doc.due_at && isValidDates(doc) ? <span className="num">{date(doc.due_at)}</span> : <span className="text-ink-3" title={isValidDates(doc) ? "אין תאריך פירעון" : "תאריך חשוד: לא נכלל בגיל החוב"}>—</span>),
    },
    {
      key: "daysLate",
      header: "ימי איחור",
      numeric: true,
      sortable: true,
      width: 88,
      cell: (doc) => {
        const late = daysLate(doc, now);
        return late === null ? null : <span className={cn("num font-medium", toneTextClass[lateTone(late)])}>{int(late)}</span>;
      },
    },
    {
      key: "amount",
      header: "יתרה (₪)",
      numeric: true,
      sortable: true,
      width: 128,
      value: (doc) => openAmount(doc),
      sum: true,
      formatTotal: () => money2(docsOpenTotal),
      cell: (doc) => <Money value={openAmount(doc)} precision="line" currency={doc.currency_group || "ILS"} className={cn(!isValidDates(doc) && "text-ink-3")} />,
    },
    { key: "pka", header: "פק״ע", sortable: true, width: 84, hideBelow: "lg", cell: (doc) => (doc.related_work_order_id ? <IdCell value={doc.related_work_order_id} /> : null) },
  ];

  const handleSort = (sort: SortState) => setParams({ sort: sort.key, dir: sort.dir });

  /* ---------- Export: what the screen shows (both views share the filtered rows) ---------- */
  const caveats: string[] = [];
  if (allFigures.badDateCount) caveats.push(`${int(allFigures.badDateCount)} חשבוניות עם תאריך חשוד או חסר לא נכללות בסכומים ובגיל החוב (הן מופיעות בגיליון הפירוט עם הערה).`);
  if (allFigures.undatedCount) caveats.push(`${int(allFigures.undatedCount)} חשבוניות בלי תאריך פירעון (${money(allFigures.undated)}) נכללות בסה״כ ולא בגיל החוב.`);
  if (allFigures.otherCurrencyCount) caveats.push(`${int(allFigures.otherCurrencyCount)} חשבוניות במטבע אחר לא נכללות בסכומים בש״ח.`);
  if (partial) caveats.push(`נטענו ${int(docs.length)} מתוך ${int(total ?? 0)} חשבוניות פתוחות; הסכומים חלקיים.`);

  const customerName = filters.customer !== null ? customerNames.get(filters.customer) ?? null : null;
  const exportButton = (
    <ExportButton<FinanceDoc>
      // The tab is in the name, so the two views never download the same file name.
      filename={xlsxFilename(tab === "customers" ? `${TITLE} לפי לקוח` : `${TITLE} מסמכים`, { search: exportFilterWords(filters, customerName), to: new Date() })}
      // §3.7 sheet order on both tabs: פירוט → סיכום לפי לקוח → פרטים.
      sheets={[documentsSheet(docRows, now), customerSheet(customerRows)]}
      details={financeDetails({ filters: hebrewFilters, generatedBy: user?.full_name ?? null, freshness: fresh?.text ?? null, caveats })}
      disabled={loading || docs.length === 0}
    />
  );

  /* ---------- AI: screen context + one nudge (spec §4.4) ---------- */
  const screen = {
    screen: "finance",
    tab,
    filters: Object.fromEntries(hebrewFilters),
    counts: {
      overdue: figures.overdueCount,
      overdueSum: Math.round(figures.overdue),
      dueThisWeek: figures.weekCount,
      customers: customers.length,
      rows: filtered.length,
    },
    freshness: fresh?.text,
  };
  const nudge = !loading && allFigures.overdueCount > 0 ? (
    <AskChip
      variant="nudge"
      requires="get_open_debts"
      // Short enough to share the 1093 header row with the title and the caveat (the prompt asks for the Excel).
      // The amount is isolated left-to-right (LRI…PDI) so "93,428 ₪" reads like every <Money> cell, not "₪ 93,428".
      label={`${int(allFigures.overdueCount)} באיחור · \u2066${money(allFigures.overdue)}\u2069 · רשימה לגבייה ›`}
      prompt="רשימה לגבייה לפי לקוח: חשבוניות לקוח שעברו את תאריך הפירעון, עם לקוח, מספר חשבונית, תאריך פירעון, ימי איחור, יתרה פתוחה ופק״ע. טבלה עם אקסל. החוב הוא הערכה לפי סימון 'שולם' בבינה."
    />
  ) : null;

  /* ---------- Context line (the caveat lives here, readable in both themes; spec §5.16 "BINA 20:52 · …") ---------- */
  const context = (
    <span title={ESTIMATE_CAVEAT}>
      {fresh ? (
        <span className={cn(fresh.tone !== "neutral" && toneTextClass[fresh.tone])} title={fresh.text}>
          BINA <span className="num">{latestText}</span>
        </span>
      ) : loading ? "BINA · טוען…" : "BINA לא מסונכרן"}
      {" · "}חוב לפי סימון &quot;שולם&quot; (הערכה)
    </span>
  );

  const loadFailed = Boolean(error) && docs.length === 0;
  const noDocsAtAll = !loading && !error && docs.length === 0;
  const empty = noDocsAtAll ? (
    <EmptyLine text="אין חשבוניות לקוח פתוחות בבינה: כל החשבוניות שסונכרנו מסומנות &quot;שולם&quot;." />
  ) : (
    <EmptyLine text="אין חשבוניות פתוחות שמתאימות לסינון." action={<button type="button" className="text-primary hover:underline" onClick={clearAll}>ניקוי הסינון</button>} />
  );

  return (
    <AppPage variant="fluid" className="space-y-2 max-lg:space-y-3">
      <PageHeader
        title={TITLE}
        context={context}
        exportSlot={exportButton}
        overflow={[{ label: "רענון הנתונים", onSelect: reload }]}
        nudge={nudge}
        screen={screen}
      />

      {loadFailed ? (
        <InlineError text={error ?? undefined} onRetry={reload} />
      ) : (
        <>
          <FigureStrip
            variant="grid"
            items={figureItems}
            loading={loading}
            note={<span title="יתרות לספקים לא מסונכרנות מבינה">תשלומים לספקים: לא מסונכרן</span>}
            ariaLabel="סיכום החוב"
          />

          <div onClickCapture={handleAgingClick} className={AGING_BAND}>
            {loading ? <SkeletonRows count={2} variant="line" className="pt-1" /> : <AgingStrip buckets={agingBuckets} className="space-y-1" />}
          </div>

          <div className="max-lg:space-y-3">
            {/* Tabs and the toolbar share one 40px row from lg (spec §6.7); the table's top rule is the tabs' baseline. */}
            <div className="lg:flex lg:items-stretch lg:gap-4">
              <PageTabs
                tabs={[
                  { id: "customers", label: "לפי לקוח", count: loading ? null : customers.length },
                  { id: "docs", label: "מסמכים", count: loading ? null : filtered.length },
                ]}
                ariaLabel="תצוגה"
                className="lg:shrink-0 lg:border-b-0"
              />
              <div className="flex flex-wrap items-center gap-2 max-lg:mt-3 lg:ms-auto lg:min-w-0 lg:flex-nowrap">
                {refreshing ? <RefreshingHint /> : null}
                <ActiveFilterChips chips={chips} onClearAll={clearAll} className="lg:min-w-0 lg:flex-nowrap lg:overflow-x-auto" />
                <div className="relative w-full sm:w-[240px] lg:shrink-0">
                  <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" aria-hidden />
                  <Input
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="חיפוש לקוח, חשבונית או פק״ע"
                    aria-label="חיפוש לקוח, חשבונית או פק״ע"
                    className="h-10 ps-8 lg:h-8"
                  />
                </div>
              </div>
            </div>

          {tab === "customers" ? (
            <DataTable<CustomerAging>
              caption="חוב פתוח לפי לקוח וגיל חוב"
              density="compact"
              columns={customerColumns}
              rows={customerRows.slice(0, shownCount)}
              rowKey={(row) => row.key}
              rowHref={(row) => hrefWith({ tab: "docs", customer: row.code !== null ? String(row.code) : null, q: row.code === null ? row.name : filters.q || null, sort: null, dir: null, doc: null })}
              sort={customerSort}
              onSortChange={handleSort}
              totals={{ label: `סה״כ (${int(customers.length)} לקוחות)` }}
              paging={paging}
              loading={loading}
              refreshing={refreshing}
              error={error}
              onRetry={reload}
              empty={empty}
              screenContext={{ kind: "debt_aging", params: { ...screen.filters, tab: "by_customer" }, rowCount: customers.length }}
              mobileRow={(row) => (
                <div className="min-w-0">
                  <div className="flex items-baseline justify-between gap-3 text-[15px]">
                    <bdi className="min-w-0 truncate font-medium">{row.name}</bdi>
                    <Money value={row.total} className="shrink-0" />
                  </div>
                  <div className="mt-0.5 truncate text-[13px] text-muted-foreground">
                    {/* Exceptions only (R4): no "no overdue debt" line on normal customers. */}
                    {row.overdue > 0 ? <><span className={toneTextClass[lateTone(row.maxDaysLate ?? 0)]}>באיחור <bdi dir="ltr" className="num">{money(row.overdue)}</bdi></span>{" · "}</> : null}
                    {row.maxDaysLate !== null ? <>עד <span className="num">{int(row.maxDaysLate)}</span> ימי איחור · </> : null}
                    <span className="num">{int(row.docCount)}</span> חשבוניות
                  </div>
                </div>
              )}
            />
          ) : (
            <DataTable<FinanceDoc>
              caption="חשבוניות לקוח פתוחות"
              density="compact"
              columns={docColumns}
              rows={docRows.slice(0, shownCount)}
              rowKey={(doc) => doc.bina_id}
              rowHref={(doc) => hrefWith({ doc: doc.bina_id })}
              selectedKey={selectedDoc?.bina_id ?? null}
              sort={docSort}
              onSortChange={handleSort}
              totals={{ label: `סה״כ (${int(filtered.length)} חשבוניות)` }}
              paging={paging}
              loading={loading}
              refreshing={refreshing}
              error={error}
              onRetry={reload}
              empty={empty}
              screenContext={{ kind: "open_debts", params: { ...screen.filters, tab: "documents" }, rowCount: filtered.length }}
              mobileRow={(doc) => {
                const late = daysLate(doc, now);
                return (
                  <div className="min-w-0">
                    <div className="flex items-baseline justify-between gap-3 text-[15px]">
                      <bdi className="min-w-0 truncate font-medium">{doc.party_name?.trim() || "לקוח ללא שם"}</bdi>
                      <Money value={openAmount(doc)} precision="line" className="shrink-0" />
                    </div>
                    <div className="mt-0.5 truncate text-[13px] text-muted-foreground">
                      חשבונית <bdi dir="ltr" className="num">{doc.document_no ?? "—"}</bdi>
                      {doc.due_at && isValidDates(doc) ? <> · פירעון <span className="num">{date(doc.due_at)}</span></> : null}
                      {late !== null ? <> · <span className={cn("font-medium", toneTextClass[lateTone(late)])}>באיחור <span className="num">{int(late)}</span> ימ׳</span></> : null}
                    </div>
                  </div>
                );
              }}
            />
          )}
          </div>

          <Footnote info={<div className="space-y-1.5">{[ESTIMATE_CAVEAT, ...caveats].map((line) => <p key={line}>{line}</p>)}</div>}>
            הסכומים הם הערכה עד שהקבלות מחשבשבת יסונכרנו.
            {allFigures.badDateCount ? ` ${int(allFigures.badDateCount)} חשבוניות עם תאריך חשוד לא נכללות.` : ""}
            {partial ? ` נטענו ${int(docs.length)} מתוך ${int(total ?? 0)}${docs.length >= MAX_ROWS ? " (מגבלת טעינה)" : ""}.` : ""}
          </Footnote>
        </>
      )}

      <InvoiceDrawer doc={selectedDoc} related={docs} isAdmin={isAdmin} generatedBy={user?.full_name ?? null} freshness={fresh?.text ?? null} onClose={closeDrawer} />
    </AppPage>
  );
}
