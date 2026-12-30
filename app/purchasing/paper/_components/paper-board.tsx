"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { ActiveFilterChips, type ActiveChip } from "@/components/kit/page/active-filter-chips";
import { ScopeSwitch } from "@/components/kit/page/scope-switch";
import { DataTable, type DataColumn } from "@/components/kit/data/data-table";
import { FigureStrip, type FigureItem } from "@/components/kit/data/figure-strip";
import { ExportButton } from "@/components/kit/data/export-button";
import { Dash, Delta, IdCell, Money, Num } from "@/components/kit/data/cells";
import { StatusMark } from "@/components/kit/data/status-mark";
import { Spark } from "@/components/kit/data/spark";
import { EmptyLine, Footnote, RefreshingHint } from "@/components/kit/data/states";
import { Section } from "@/components/kit/page/section";
import { AskChip } from "@/components/ai/ask-chip";
import { useUrlFilters } from "@/lib/sales/url-state";
import { usePortal } from "@/contexts/PortalContext";
import { date, int, money, qty, time, unitPrice } from "@/lib/format/display";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import { defaultPaperRange, paperNoTonsLines, type PaperAnalysis } from "@/lib/paper/summary";
import { PAPER_ORIGIN_LABELS, originResolver, paperBoard, paperYearFigures, yearsBetween, type BoardRow, type PaperOrigin } from "@/lib/paper/board";
import { ASSUMED_CURRENCY_NOTE, SHEETS_TONS_NOTE, SUSPECT_TONS_NOTE, paperWorkbookSpec } from "@/lib/paper/export";
import { isLaminationFamily, laminationBoard, laminationFamilies, laminationLines, laminationSupplierRows, laminationUnit, perUnitLabel, type LaminationRow } from "@/lib/paper/lamination";
import type { ProcurementReport } from "@/lib/procurement/ledger";
import type { SupplierRoleRow } from "@/lib/procurement/supplier-roles";
import { useJson } from "../../_components/use-json";
import { usePurchasingTabs } from "../../_components/purchasing-tabs";
import { registerPurchasingBadges } from "../../_components/nav-badges";
import { PURCHASING_PERIODS, PURCHASING_PERIOD_PRESETS, PeriodPicker, Toolbar, ToolbarSelect, purchasingPeriodRange, type PurchasingPeriod } from "../../_components/toolbar";

/**
 * נייר (admin spec §5.13, §6.4, R6): tons and ₪ per ton by family × origin × year, five years by default, a price
 * spark per row (time left → right, gaps kept), suppliers and the last price. Lamination is not paper in the paper
 * catalog, so its matte / gloss families come from the invoice lines (Yuval's ask) and get their own table right
 * under the paper one, with unit-safe headers ("2026 · מטר", "₪ למטר"): no column labelled טון ever holds metres,
 * and lamination stays out of the ton totals. Older years collapse first when the table is narrower than all of
 * them; the trend spark and the Excel keep every year.
 */

// Column widths (spec §6.4, widened where the header text needs it; cells truncate). Years get what is left.
// "מחיר אחרון" hides below xl (it repeats the latest year's price), which leaves two years at 1093.
const W = { family: 152, origin: 64, tons: 80, price: 80, trend: 88, suppliers: 120, last: 112 };
const PER_YEAR = W.tons + W.price;
const fixedWidth = (wide: boolean) => W.family + W.origin + W.trend + W.suppliers + (wide ? W.last : 0);

/** How many of the most recent years fit the table's width (null before the first measure). */
function useYearsThatFit(total: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<number | null>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const wide = window.matchMedia("(min-width: 1280px)").matches;
      setFit(Math.max(1, Math.floor((node.clientWidth - fixedWidth(wide) - 4) / PER_YEAR)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [total]);
  return { ref, fit };
}

// The same presets as רכש (§8); "5 שנים" is the default here.
type PaperPeriod = PurchasingPeriod;
const PERIODS = PURCHASING_PERIOD_PRESETS;
const PERIOD_LABELS = PURCHASING_PERIODS;
type OriginFilter = "all" | "local" | "import";

const SCHEMA = {
  period: { kind: "enum", values: PERIODS, default: "5y" },
  from: { kind: "string" },
  to: { kind: "string" },
  origin: { kind: "enum", values: ["all", "local", "import"], default: "all" },
  family: { kind: "string" },
  // "כל השנים": the older years the width collapsed, back on screen (linkable, survives refresh).
  years: { kind: "enum", values: ["all"] },
} as const;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const NOT_SYNCED_R2 = "לא מסונכרן (R2)";

export function PaperBoard({navigation}:{navigation?:React.ReactNode}={}) {
  const { user } = usePortal();
  const filters = useUrlFilters(SCHEMA);
  const v = filters.values;
  const period = (v.period ?? "5y") as PaperPeriod;
  const origin = (v.origin ?? "all") as OriginFilter;
  const family = v.family ?? "";
  const tabs = usePurchasingTabs("paper");
  useEffect(() => registerPurchasingBadges(), []);

  const range = useMemo(() => {
    if (period === "custom" && v.from && ISO_DAY.test(v.from)) return { from: v.from, to: v.to && ISO_DAY.test(v.to) && v.to >= v.from ? v.to : v.from };
    if (period === "custom") return defaultPaperRange();
    return purchasingPeriodRange(period);
  }, [period, v.from, v.to]);
  const years = useMemo(() => yearsBetween(range.from, range.to), [range]);

  // A lamination family is not a paper type: the paper call then loads every family and the board shows none.
  const laminationFamily = isLaminationFamily(family);
  const paper = useJson<PaperAnalysis>(`/api/admin/paper?${new URLSearchParams({ from: range.from, to: range.to, type: laminationFamily ? "" : family })}`, { errorText: "לא הצלחנו לטעון את נתוני הנייר." });
  const roles = useJson<{ roles: SupplierRoleRow[] }>("/api/admin/supplier-roles");
  // Always loaded (one call): the family filter applies to lamination rows on the client, like every other row.
  const lamination = useJson<ProcurementReport>(`/api/admin/operations?${new URLSearchParams({ view: "procurement", from: range.from, to: range.to, search: "למינציה" })}`);

  const originOf = useMemo(() => originResolver(roles.data?.roles ?? []), [roles.data]);
  const keepRow = (row: { family: string; origin: PaperOrigin }) => (origin === "all" || row.origin === origin) && (!family || row.family === family);
  const board = useMemo(() => paperBoard(paper.data?.rows ?? [], originOf, years).filter(keepRow),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [paper.data, originOf, years, origin, family]);

  const thisYear = years[years.length - 1];
  const now = thisYear !== undefined ? paperYearFigures(board, thisYear) : null;
  const before = thisYear !== undefined ? paperYearFigures(board, thisYear - 1) : null;
  const priceDelta = now?.pricePerTon != null && before?.pricePerTon ? ((now.pricePerTon - before.pricePerTon) / before.pricePerTon) * 100 : null;
  const missingUnit = paper.data?.coverage.missingUnitLines ?? 0;
  // BINA keeps no unit on paper lines, so most tons come from sheets × size × grammage; only these have none.
  const noTons = paperNoTonsLines(paper.data?.coverage);
  const sheetTonsLines = paper.data?.coverage.tonsFromSheetsLines ?? 0;
  const assumedCurrencyLines = paper.data?.coverage.currencyAssumedLines ?? 0;
  // Sheet lines whose implied ₪/t is out of range: ₪ counted, tons set aside. The footnote opens their items.
  const suspectLines = paper.data?.coverage.tonsSuspectLines ?? 0;
  const noPriceLines = paper.data?.coverage.tonsNoPriceLines ?? 0;
  const [itemsOpen, setItemsOpen] = useState(false);
  const [itemsSuspectOnly, setItemsSuspectOnly] = useState(false);
  const handleShowSuspectItems = () => {
    setItemsSuspectOnly(true);
    setItemsOpen(true);
    requestAnimationFrame(() => document.getElementById("paper-items")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const allItems = paper.data?.items ?? [];
  const shownItems = itemsSuspectOnly ? allItems.filter((item) => (item.suspect_lines ?? 0) > 0) : allItems;
  const anySuspectItem = allItems.some((item) => (item.suspect_lines ?? 0) > 0);
  const noUnitHref = `/purchasing?${new URLSearchParams({ flag: "nounit", period: "custom", from: range.from, to: range.to })}`;
  const familyNoUnitHref = (name: string) => `/purchasing?${new URLSearchParams({ flag: "nounit", q: name, in: "item", period: "custom", from: range.from, to: range.to })}`;

  const figures: FigureItem[] = paper.data ? [
    { key: "tons", label: `טון ${thisYear}`, value: now?.tons == null ? "—" : qty(Math.round(now.tons * 10) / 10) },
    {
      // The Δ sits on the value line: a line of its own makes the strip 76px, past the 1093×700 budget.
      key: "price", label: `₪ לטון ${thisYear}`,
      value: now?.pricePerTon == null ? "—" : priceDelta === null ? <Money value={now.pricePerTon} /> : (
        <>
          <Money value={now.pricePerTon} />
          <span className="ms-1.5 text-[12px] font-normal"><Delta value={priceDelta} good="down" title={`מול ${thisYear - 1}`} /></span>
        </>
      ),
    },
    { key: "import", label: "יבוא מהטונאז׳", value: now?.importShare == null ? "—" : `${Math.round(now.importShare)}%`, href: filters.hrefFor({ origin: origin === "import" ? null : "import" }), active: origin === "import" },
    { key: "nounit", label: "שורות בלי טון", value: int(noTons), tone: noTons > 0 ? "due" : "neutral", href: noUnitHref, title: "פתיחת השורות ללא יחידה ברכש (חלקן קיבלו טון מגודל הגיליון)" },
  ] : [];

  /* ---------- Pivot columns ---------- */
  const tonsTotal = (year: number) => board.reduce((sum, row) => sum + (row.cells[year]?.tons ?? 0), 0);
  const priceTotal = (year: number) => paperYearFigures(board, year).pricePerTon;
  /* ---------- Lamination (from invoice lines): its own table, in its own unit ---------- */
  const lamLines = useMemo(() => laminationLines(lamination.data?.invoiceLines?.lines), [lamination.data]);
  const laminationRows = useMemo(() => laminationBoard(lamLines, years, originOf).filter(keepRow),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lamLines, years, originOf, origin, family]);
  const lamUnit = laminationUnit(laminationRows);
  const showPaper = !laminationFamily;
  const showLamination = !family || laminationFamily;

  // Older years collapse first; "כל השנים" brings them back with a horizontal scroll.
  const { ref: tableRef, fit } = useYearsThatFit(years.length);
  const allYears = v.years === "all";
  const shownYears = allYears ? years : years.slice(-Math.min(fit ?? 2, years.length));
  const hiddenYears = years.length - shownYears.length;
  // Newest year first, next to the sticky family column (like the quarter pivot): the table opens on this year and
  // "כל השנים" adds the older years further along, instead of opening on the empty oldest ones.
  const yearsNewestFirst = [...shownYears].reverse();

  const yearColumns: DataColumn<BoardRow>[] = yearsNewestFirst.flatMap((year) => [
    {
      key: `t:${year}`, header: <span className="num whitespace-nowrap">{year} · טון</span>, width: W.tons, numeric: true,
      cell: (row: BoardRow) => <TonsCell row={row} year={year} />, value: (row: BoardRow) => row.cells[year]?.tons ?? null,
      sum: true, formatTotal: () => qty(Math.round(tonsTotal(year) * 10) / 10),
    },
    {
      key: `p:${year}`, header: <span className="whitespace-nowrap">₪ לטון</span>, width: W.price, numeric: true,
      cell: (row: BoardRow) => <Money value={row.cells[year]?.pricePerTon ?? null} reason="אין שורות בש״ח עם טון" />,
      value: (row: BoardRow) => row.cells[year]?.pricePerTon ?? null, sum: true, formatTotal: () => { const price = priceTotal(year); return price == null ? "—" : <Money value={price} />; },
    },
  ]);
  const columns: DataColumn<BoardRow>[] = [
    {
      key: "family", header: "משפחה", width: W.family, truncate: false,
      cell: (row) => {
        // §5.13: a family with lines that have no tons says so on its own row, with the way to fix it.
        const missing = years.reduce((sum, year) => sum + (row.cells[year]?.noTonsLines ?? 0), 0);
        return (
          <span className="block min-w-0 leading-tight">
            <span className="block max-w-[128px] truncate font-medium" title={row.family}>{row.family}</span>
            {missing ? <Link href={familyNoUnitHref(row.family)} className="block whitespace-nowrap text-[11px] text-primary hover:underline" title="פתיחת השורות ברכש">{noUnitText(missing)}</Link> : null}
          </span>
        );
      },
    },
    { key: "origin", header: "מקור", width: W.origin, cell: (row) => <OriginCell origin={row.origin} /> },
    ...yearColumns,
    {
      key: "trend", header: "מגמה", width: W.trend,
      cell: (row) => <Spark values={years.map((year) => row.cells[year]?.pricePerTon ?? null)} title={years.map((year) => `${year}: ${row.cells[year]?.pricePerTon != null ? `${money(row.cells[year].pricePerTon)} לטון` : "—"}`).join(" · ")} />,
    },
    { key: "suppliers", header: "ספקים", width: W.suppliers, cell: (row) => <SuppliersCell suppliers={row.suppliers} /> },
    { key: "last", header: "מחיר אחרון", width: W.last, numeric: true, hideBelow: "xl", cell: (row) => (row.lastPrice ? <span title={`₪ לטון ב-${row.lastPrice.year}`}><Money value={row.lastPrice.value} /> <span className="num text-[11px] text-muted-foreground">{row.lastPrice.year}</span></span> : <Dash />) },
  ];

  /* ---------- Lamination columns: the unit in every header (or in every cell when units differ) ---------- */
  const lamPriceLabel = perUnitLabel(lamUnit);
  const lamQtyText = (row: LaminationRow, value: number) => (lamUnit ? qty(Math.round(value)) : qty(Math.round(value), row.unit ?? "יח׳"));
  const lamPriceText = (row: LaminationRow, value: number) => (lamUnit ? unitPrice(value) : `${unitPrice(value)} ל${row.unit ?? "יחידה"}`);
  // Same 160px per year as the paper table (so the years line up), split 76 + 84: "0.6397 ₪" needs the wider half.
  const lamUnitShort = lamUnit === "מטר" ? "מ׳" : lamUnit ?? "כמות";
  const lamYearColumns: DataColumn<LaminationRow>[] = yearsNewestFirst.flatMap((year) => [
    {
      key: `q:${year}`, header: <span className="num whitespace-nowrap" title={`${year} · ${lamUnit ?? "כמות ביחידה שבחשבונית"}`}>{year} · {lamUnitShort}</span>, width: PER_YEAR - 84, numeric: true,
      cell: (row: LaminationRow) => {
        const cell = row.cells[year];
        if (!cell || cell.quantity == null) return <Dash reason={cell ? "ללא יחידה" : "אין רכישות בשנה הזו"} />;
        return <span className="num whitespace-nowrap" title={`${qty(Math.round(cell.quantity))} ${row.unit ?? ""}`}>{lamQtyText(row, cell.quantity)}</span>;
      },
      value: (row: LaminationRow) => row.cells[year]?.quantity ?? null,
      // A quantity total only in one unit (R7).
      sum: Boolean(lamUnit), formatTotal: (total: number) => qty(Math.round(total)),
    },
    {
      key: `u:${year}`, header: <span className="whitespace-nowrap">{lamPriceLabel}</span>, width: 84, numeric: true,
      cell: (row: LaminationRow) => {
        const price = row.cells[year]?.price ?? null;
        if (price == null) return <Dash reason="אין מחיר חיובי ביחידה" />;
        return <bdi dir="ltr" className="num whitespace-nowrap">{lamPriceText(row, price)}</bdi>;
      },
      value: (row: LaminationRow) => row.cells[year]?.price ?? null,
    },
  ]);
  const lamColumns: DataColumn<LaminationRow>[] = [
    { key: "family", header: "משפחה", width: W.family, cell: (row) => <span className="block max-w-[128px] truncate font-medium" title={row.family}>{row.family}</span> },
    { key: "origin", header: "מקור", width: W.origin, cell: (row) => <OriginCell origin={row.origin} /> },
    ...lamYearColumns,
    {
      key: "trend", header: "מגמה", width: W.trend,
      cell: (row) => <Spark values={years.map((year) => row.cells[year]?.price ?? null)} title={years.map((year) => `${year}: ${row.cells[year]?.price != null ? `${unitPrice(row.cells[year].price)} ל${row.unit ?? "יחידה"}` : "—"}`).join(" · ")} />,
    },
    { key: "suppliers", header: "ספקים", width: W.suppliers, cell: (row) => <SuppliersCell suppliers={row.suppliers} /> },
    {
      key: "last", header: "מחיר אחרון", width: W.last, numeric: true, hideBelow: "xl",
      cell: (row) => {
        const year = [...years].reverse().find((candidate) => row.cells[candidate]?.price != null);
        if (year === undefined) return <Dash />;
        return <span title={`₪ ל${row.unit ?? "יחידה"} ב-${year}`}><bdi dir="ltr" className="num">{lamPriceText(row, row.cells[year].price as number)}</bdi> <span className="num text-[11px] text-muted-foreground">{year}</span></span>;
      },
    },
  ];

  /* ---------- Export ---------- */
  const familyOptions = [...(paper.data?.paperTypes ?? []), ...laminationFamilies(lamLines)].map((value) => ({ value, label: value }));
  const hebrewFilters: Record<string, string> = { ...(origin !== "all" ? { "מקור": PAPER_ORIGIN_LABELS[origin] } : {}), ...(family ? { "משפחה": family } : {}) };
  const exportSpec = useMemo(() => {
    if (!paper.data) return null;
    // Exactly the rows on screen (R8): the paper rows and the lamination rows through the same filters.
    const rows = showPaper ? paper.data.rows.filter((row) => (origin === "all" || originOf(row.supplier_code) === origin) && (!family || row.paper_type === family)) : [];
    const lamKept = showLamination ? lamLines.filter((line) => origin === "all" || originOf(line.supplier_code) === origin) : [];
    const lamSuppliers = laminationSupplierRows(lamKept, years).filter((row) => !family || row.paper_type === family);
    return paperWorkbookSpec(paper.data, originOf, { rows, filters: hebrewFilters, lamination: { rows: laminationRows, suppliers: lamSuppliers, truncated: Boolean(lamination.data?.invoiceLines?.truncated) } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paper.data, originOf, origin, family, lamLines, laminationRows, years, showPaper, showLamination]);
  const chips: ActiveChip[] = [
    ...(origin !== "all" ? [{ key: "origin", label: `מקור: ${PAPER_ORIGIN_LABELS[origin]}`, onRemove: () => filters.set({ origin: null }) }] : []),
    ...(family ? [{ key: "family", label: `משפחה: ${family}`, onRemove: () => filters.set({ family: null }) }] : []),
  ];

  const unconfirmed = paper.data?.coverage.unconfirmedLines ?? 0;
  const rangeText = `${date(range.from)}–${date(range.to)}`;
  const laminationTruncated = Boolean(lamination.data?.invoiceLines?.truncated);

  // One footnote line; the rest sits behind its ⓘ and in the Excel "פרטים" sheet.
  const footnoteInfo = (
    <ul className="list-disc space-y-1 ps-4">
      <li>{SHEETS_TONS_NOTE}: BINA לא שומר יחידה בשורות נייר, והכמות היא מספר הגיליונות; גודל ומשקל מקוד הפריט, אחרת משם הפריט.{sheetTonsLines ? <> (<bdi className="num">{int(sheetTonsLines)}</bdi> שורות)</> : null} שורה ביחידת טון או ק״ג נספרת לפי היחידה.</li>
      <li>{ASSUMED_CURRENCY_NOTE}: כשאין מטבע בשורה ובכותרת החשבונית, השורה נספרת בש״ח (ברירת המחדל המקומית).{assumedCurrencyLines ? <> (<bdi className="num">{int(assumedCurrencyLines)}</bdi> שורות)</> : null} ₪ לטון רק משורות בש״ח. * = טונות חלקיים (בחלק מהשורות אין טון).</li>
      <li>למינציה: משפחה וגימור נגזרו משם הפריט (לא משם הספק), רק שורות בש״ח, כמות ומחיר ביחידה שבחשבונית ולא בטון. לא נכללת בסה״כ הטונות.{laminationTruncated ? " נטענו 2,000 השורות האחרונות בלבד." : ""}</li>
      {noPriceLines ? <li><bdi className="num">{int(noPriceLines)}</bdi> שורות עם טון וסכום 0 או ריק (הגיליונות הגיעו, בלי מחיר בשורה): הטון נספר, אבל לא נכנס ל-₪ לטון.</li> : null}
      {suspectLines ? <li><bdi className="num">{int(suspectLines)}</bdi> שורות לבדיקה: {SUSPECT_TONS_NOTE}. כנראה הכמות שם אינה מספר גיליונות, או שגודל הגיליון או המשקל שגויים.</li> : null}
      {noTons ? <li><bdi className="num">{int(noTons)}</bdi> שורות נייר בלי טון: אין יחידה, וגם לא גודל גיליון ומשקל בקוד או בשם הפריט.</li> : null}
      {missingUnit ? <li><Link className="text-primary hover:underline" href={noUnitHref}>{int(missingUnit)} שורות נייר ללא יחידה ברכש ›</Link></li> : null}
      <li>זמן אספקה וצריכה: {NOT_SYNCED_R2}.</li>
    </ul>
  );

  return (
    <AppPage variant="fluid" className="space-y-2 lg:pt-2">
      <PageHeader
        title="נייר"
        context={<span className="num"><bdi dir="ltr">{rangeText}</bdi> · {years.length === 1 ? "שנה אחת" : `${years.length} שנים`}{paper.data?.latestSync ? ` · BINA ${date(paper.data.latestSync)}` : ""}</span>}
        tabs={tabs}
        actions={[<AskChip key="ask" label="מחיר לטון: יבוא מול מקומי" prompt={`השוואת מחיר לטון נייר: יבוא מול מקומי, לפי משפחה ושנה, ${rangeText}.`} requires="get_paper_analysis" />]}
        exportSlot={exportSpec ? <ExportButton filename={xlsxFilename("נייר", { search: family || null, from: range.from, to: range.to })} sheets={exportSpec.sheets} details={{ ...exportSpec.details, title: exportSpec.details?.title ?? "נייר", generatedBy: user?.full_name || user?.email || null, freshness: paper.data?.latestSync ? `${date(paper.data.latestSync)} ${time(paper.data.latestSync)}` : exportSpec.details?.freshness ?? null }} /> : <ExportButton filename="נייר" sheets={[]} disabled />}
        screen={{ screen: "paper", filters: { ...hebrewFilters, "טווח": rangeText }, counts: { rows: board.length + laminationRows.length, missingUnit, noTons, suspect: suspectLines, unconfirmed }, freshness: paper.data?.latestSync ?? undefined }}
      />
      {navigation}
      <FigureStrip items={figures} loading={paper.loading} ariaLabel="סיכום נייר" note={roles.error ? "מקור הספקים לא נטען" : undefined} />
      <Toolbar>
        <PeriodPicker<PaperPeriod>
          value={period}
          labels={PERIOD_LABELS}
          presets={PERIODS}
          from={period === "custom" ? range.from : null}
          to={period === "custom" ? range.to : null}
          onChange={(change) => filters.set({ period: change.period, from: change.period === "custom" ? change.from ?? null : null, to: change.period === "custom" ? change.to ?? null : null })}
        />
        <ScopeSwitch<OriginFilter> size="sm" ariaLabel="מקור" value={origin} onChange={(value) => filters.set({ origin: value })} options={[{ value: "all", label: "הכל" }, { value: "local", label: "מקומי" }, { value: "import", label: "יבוא" }]} />
        <ToolbarSelect label="משפחה" placeholder="כל המשפחות" value={family} options={familyOptions} onChange={(value) => filters.set({ family: value || null })} className="w-[160px]" />
        {paper.refreshing || lamination.refreshing ? <RefreshingHint /> : null}
        {hiddenYears > 0 || allYears ? (
          <Button type="button" variant="ghost" size="sm" className="ms-auto h-8 px-2 text-[13px] font-normal max-md:hidden" onClick={() => filters.set({ years: allYears ? null : "all" })} aria-pressed={allYears}>
            {allYears ? "השנים האחרונות בלבד" : hiddenYears === 1 ? "עוד שנה קודמת" : <>עוד <span className="num">{hiddenYears}</span> שנים קודמות</>}
          </Button>
        ) : null}
      </Toolbar>
      <ActiveFilterChips chips={chips} onClearAll={() => filters.clear(["origin", "family"])} />
      <div ref={tableRef}>
      {showPaper ? (
      <DataTable<BoardRow>
        density="compact"
        scrollX
        caption="נייר לפי משפחה, מקור ושנה"
        columns={columns}
        rows={board}
        rowKey={(row) => row.key}
        loading={paper.loading}
        refreshing={paper.refreshing}
        error={paper.error}
        onRetry={paper.retry}
        totals={{ label: "סה״כ" }}
        empty={<EmptyLine text={family ? `לא נרשמו רכישות "${family}" ב-${rangeText}.` : `לא נרשמו רכישות נייר ב-${rangeText}.`} action={period !== "5y" ? <Link className="text-primary hover:underline" href={filters.hrefFor({ period: "5y", from: null, to: null })}>5 שנים</Link> : undefined} />}
        mobileRow={(row) => {
          const cell = thisYear !== undefined ? row.cells[thisYear] : undefined;
          const missing = years.reduce((sum, year) => sum + (row.cells[year]?.noTonsLines ?? 0), 0);
          return (
            <div className="min-w-0">
              <div className="flex items-baseline justify-between gap-3 text-[15px]"><span className="truncate">{row.family} · <span className="text-muted-foreground">{PAPER_ORIGIN_LABELS[row.origin]}</span></span><span className="num shrink-0">{cell?.tons != null ? `${qty(Math.round(cell.tons * 10) / 10)} טון` : "—"}</span></div>
              <div className="mt-0.5 truncate text-[13px] text-muted-foreground">{cell?.pricePerTon != null ? <><Money value={cell.pricePerTon} /> לטון</> : "—"}{row.suppliers[0] ? ` · ${row.suppliers[0].name}` : ""}</div>
              {/* The same way to fix a family without tons as the desktop cell (§5.13). */}
              {missing ? <Link href={familyNoUnitHref(row.family)} className="mt-0.5 block text-[13px] text-primary" onClick={(event) => event.stopPropagation()}>{noUnitText(missing)}</Link> : null}
            </div>
          );
        }}
        screenContext={{ kind: "analytics", params: { dataset: "paper", from: range.from, to: range.to, origin, family }, rowCount: board.length }}
      />
      ) : null}
      </div>
      {showLamination ? (
        <Section title={`למינציה (${lamUnit ?? "ביחידה שבחשבונית"}, לא טון)`} count={lamination.data ? laminationRows.length : null} compact>
          <DataTable<LaminationRow>
            density="compact"
            scrollX
            caption="למינציה לפי גימור, מקור ושנה"
            columns={lamColumns}
            rows={laminationRows}
            rowKey={(row) => row.key}
            loading={lamination.loading}
            refreshing={lamination.refreshing}
            error={lamination.error ? "שורות הלמינציה לא נטענו." : null}
            onRetry={lamination.retry}
            totals={lamUnit ? { label: "סה״כ" } : undefined}
            empty={<EmptyLine text={`לא נרשמו רכישות למינציה ב-${rangeText}.`} />}
            mobileRow={(row) => {
              const cell = thisYear !== undefined ? row.cells[thisYear] : undefined;
              return (
                <div className="min-w-0">
                  <div className="flex items-baseline justify-between gap-3 text-[15px]"><span className="truncate">{row.family} · <span className="text-muted-foreground">{PAPER_ORIGIN_LABELS[row.origin]}</span></span><span className="num shrink-0">{cell?.quantity != null ? qty(Math.round(cell.quantity), row.unit) : "—"}</span></div>
                  <div className="mt-0.5 truncate text-[13px] text-muted-foreground">{cell?.price != null ? <><Money value={cell.price} precision="unit" /> ל{row.unit ?? "יחידה"}</> : "—"}{row.suppliers[0] ? ` · ${row.suppliers[0].name}` : ""}</div>
                </div>
              );
            }}
            screenContext={{ kind: "analytics", params: { dataset: "lamination", from: range.from, to: range.to, origin, family }, rowCount: laminationRows.length }}
          />
        </Section>
      ) : null}
      <Footnote info={footnoteInfo}>
        {SHEETS_TONS_NOTE}. {ASSUMED_CURRENCY_NOTE}.
        {suspectLines ? (
          <>
            {" "}
            <button type="button" onClick={handleShowSuspectItems} className="text-primary hover:underline" title={SUSPECT_TONS_NOTE}>
              {suspectLines === 1 ? "שורה אחת הוצאה מהטון לבדיקה ›" : <><bdi className="num">{int(suspectLines)}</bdi> שורות הוצאו מהטון לבדיקה ›</>}
            </button>
          </>
        ) : null}
        {paper.data?.coverage.estimatedImportLines ? <> משקל היבוא ב־{paper.data.coverage.estimatedImportLines} שורות הוערך לפי כמות, מחיר ושער בבינה. </> : null}
        {unconfirmed ? <> הסיווג למשפחות ממתין לאישור רכש (<bdi className="num">{int(unconfirmed)}</bdi> שורות).</> : null}
      </Footnote>
      <Section
        id="paper-items"
        title={itemsSuspectOnly ? "פריטים לבדיקה: מחיר לטון חריג" : "פריטים שסווגו כנייר"}
        count={paper.data ? shownItems.length : null}
        collapsible
        open={itemsOpen}
        onOpenChange={setItemsOpen}
        action={itemsSuspectOnly ? { label: "כל הפריטים", onClick: () => setItemsSuspectOnly(false) } : undefined}
      >
        <DataTable
          density="compact"
          caption="פריטים שסווגו כנייר"
          columns={[
            { key: "code", header: "קוד פריט", width: 110, cell: (item: PaperAnalysis["items"][number]) => <IdCell value={item.item_code} /> },
            { key: "name", header: "פריט", cell: (item: PaperAnalysis["items"][number]) => <span className="block truncate">{item.item_name}</span> },
            { key: "type", header: "משפחה", width: 140, cell: (item: PaperAnalysis["items"][number]) => item.paper_type },
            { key: "gsm", header: "גרם", width: 64, numeric: true, cell: (item: PaperAnalysis["items"][number]) => <Num value={item.gsm} /> },
            { key: "sheet", header: "גיליון (ס״מ)", width: 96, numeric: true, cell: (item: PaperAnalysis["items"][number]) => <SheetSizeCell item={item} /> },
            ...(anySuspectItem ? [{
              key: "suspect", header: "לבדיקה", width: 72, numeric: true,
              cell: (item: PaperAnalysis["items"][number]) => (item.suspect_lines ? <span className="num text-due" title={SUSPECT_TONS_NOTE}>{int(item.suspect_lines)}</span> : <Dash reason="אין שורות לבדיקה" />),
            }] : []),
            { key: "state", header: "סיווג", width: 112, cell: (item: PaperAnalysis["items"][number]) => <StatusMark text="ממתין לאישור" tone="due" normal={!item.needs_confirmation} /> },
          ]}
          rows={shownItems}
          rowKey={(item) => item.item_code}
          empty={<EmptyLine text="אין פריטים מסווגים בטווח." />}
        />
      </Section>
    </AppPage>
  );
}

function TonsCell({ row, year }: { row: BoardRow; year: number }) {
  const cell = row.cells[year];
  if (!cell) return <Dash reason="אין רכישות בשנה הזו" />;
  if (cell.tons == null) {
    const reasons = [
      cell.noTonsLines ? `אין טון: אין יחידה, וגם לא גודל גיליון ומשקל (${int(cell.noTonsLines)} שורות)` : null,
      cell.suspectLines ? `לבדיקה: ${int(cell.suspectLines)} שורות עם מחיר לטון חריג` : null,
    ].filter(Boolean).join(" · ");
    return <Dash reason={reasons || "אין טון"} />;
  }
  const title = [
    cell.sheetTonsLines ? `${SHEETS_TONS_NOTE} (${int(cell.sheetTonsLines)} שורות)` : null,
    cell.noTonsLines ? `חלקי: ${int(cell.noTonsLines)} שורות בלי טון` : null,
    cell.suspectLines ? `לבדיקה: ${int(cell.suspectLines)} שורות עם מחיר לטון חריג (הסכום נספר, הטון לא)` : null,
    cell.noPriceLines ? `${int(cell.noPriceLines)} שורות בסכום 0: בטון, לא ב-₪ לטון` : null,
  ].filter(Boolean).join(" · ");
  return (
    <span className="num" title={title || undefined}>
      {qty(Math.round(cell.tons * 10) / 10)}
      {cell.partial ? <span className="text-ink-3">*</span> : null}
    </span>
  );
}

/** "שורה אחת בלי טון ›" / "4 שורות בלי טון ›" (never "1 שורות"). */
function noUnitText(count: number) {
  return count === 1 ? "שורה אחת בלי טון ›" : <><bdi className="num">{int(count)}</bdi> שורות בלי טון ›</>;
}

/** "64×90" (width × height in cm) when the size is known, else a dash with the reason. */
function SheetSizeCell({ item }: { item: PaperAnalysis["items"][number] }) {
  if (item.sheet_w_cm == null || item.sheet_h_cm == null) return <Dash reason="אין גודל גיליון בקוד או בשם הפריט" />;
  return <bdi dir="ltr" className="num whitespace-nowrap">{Number(item.sheet_w_cm)}×{Number(item.sheet_h_cm)}</bdi>;
}

function OriginCell({ origin }: { origin: PaperOrigin }) {
  return origin === "unknown" ? <StatusMark text="לא סווג" tone="muted" title="סווגו את הספק במסך ספקים" /> : <>{PAPER_ORIGIN_LABELS[origin]}</>;
}

/** The main supplier's name with the room the cell has; "+N" only when there are more (the title lists them all). */
function SuppliersCell({ suppliers }: { suppliers: Array<{ name: string }> }) {
  if (!suppliers.length) return <Dash />;
  return (
    <span className="flex min-w-0 items-baseline gap-1" title={suppliers.map((supplier) => supplier.name).join(", ")}>
      <bdi className="min-w-0 truncate">{suppliers[0].name}</bdi>
      {suppliers.length > 1 ? <bdi dir="ltr" className="num shrink-0 text-[12px] text-muted-foreground">+{int(suppliers.length - 1)}</bdi> : null}
    </span>
  );
}
