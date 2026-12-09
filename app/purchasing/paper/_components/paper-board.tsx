"use client";

import { useEffect, useMemo, type ReactNode } from "react";
import Link from "next/link";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { ScopeSwitch } from "@/components/kit/page/scope-switch";
import { portalPeriodRange } from "@/components/kit/page/period-chips";
import { DataTable, type DataColumn } from "@/components/kit/data/data-table";
import { FigureStrip, type FigureItem } from "@/components/kit/data/figure-strip";
import { ExportButton } from "@/components/kit/data/export-button";
import { Dash, Delta, IdCell, Money, Num } from "@/components/kit/data/cells";
import { StatusMark } from "@/components/kit/data/status-mark";
import { Spark } from "@/components/kit/data/spark";
import { EmptyLine, Footnote, InlineError, RefreshingHint, SkeletonRows } from "@/components/kit/data/states";
import { Section } from "@/components/kit/page/section";
import { AskChip } from "@/components/ai/ask-chip";
import { useUrlFilters } from "@/lib/sales/url-state";
import { date, int, money, qty, unitPrice } from "@/lib/format/display";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import { defaultPaperRange, type PaperAnalysis } from "@/lib/paper/summary";
import { PAPER_ORIGIN_LABELS, originResolver, paperBoard, paperYearFigures, yearsBetween, type BoardRow } from "@/lib/paper/board";
import { paperWorkbookSpec } from "@/lib/paper/export";
import { deriveFamily, deriveFinish } from "@/lib/ai/tables/item-derivations";
import { israelDay, type ProcurementReport } from "@/lib/procurement/ledger";
import type { SupplierRoleRow } from "@/lib/procurement/supplier-roles";
import { useJson } from "../../_components/use-json";
import { usePurchasingTabs } from "../../_components/purchasing-tabs";
import { registerPurchasingBadges } from "../../_components/nav-badges";
import { PeriodPicker, Toolbar, ToolbarSelect } from "../../_components/toolbar";

/**
 * נייר (admin spec §5.13, §6.4, R6): tons and ₪ per ton by family × origin × year, five years by default, a price
 * spark per row (time left → right, gaps kept), suppliers and the last price. Lamination is not paper in the paper
 * catalog, so its matte / gloss families come from the invoice lines in their own section (Yuval's ask).
 */

type PaperPeriod = "ytd" | "12m" | "5y" | "custom";
const PERIODS: readonly PaperPeriod[] = ["ytd", "12m", "5y", "custom"];
const PERIOD_LABELS: Record<PaperPeriod, string> = { ytd: "מתחילת השנה", "12m": "12 חודשים", "5y": "5 שנים", custom: "טווח…" };
type OriginFilter = "all" | "local" | "import";

const SCHEMA = {
  period: { kind: "enum", values: PERIODS, default: "5y" },
  from: { kind: "string" },
  to: { kind: "string" },
  origin: { kind: "enum", values: ["all", "local", "import"], default: "all" },
  family: { kind: "string" },
} as const;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const NOT_SYNCED_R2 = "לא מסונכרן (R2)";

export function PaperBoard() {
  const filters = useUrlFilters(SCHEMA);
  const v = filters.values;
  const period = (v.period ?? "5y") as PaperPeriod;
  const origin = (v.origin ?? "all") as OriginFilter;
  const family = v.family ?? "";
  const tabs = usePurchasingTabs("paper");
  useEffect(() => registerPurchasingBadges(), []);

  const range = useMemo(() => {
    if (period === "custom" && v.from && ISO_DAY.test(v.from)) return { from: v.from, to: v.to && ISO_DAY.test(v.to) && v.to >= v.from ? v.to : v.from };
    if (period === "5y" || period === "custom") return defaultPaperRange();
    return portalPeriodRange(period);
  }, [period, v.from, v.to]);
  const years = useMemo(() => yearsBetween(range.from, range.to), [range]);

  const paper = useJson<PaperAnalysis>(`/api/admin/paper?${new URLSearchParams({ from: range.from, to: range.to, type: family })}`, { errorText: "לא הצלחנו לטעון את נתוני הנייר." });
  const roles = useJson<{ roles: SupplierRoleRow[] }>("/api/admin/supplier-roles");
  const lamination = useJson<ProcurementReport>(family ? null : `/api/admin/operations?${new URLSearchParams({ view: "procurement", from: range.from, to: range.to, search: "למינציה" })}`);

  const originOf = useMemo(() => originResolver(roles.data?.roles ?? []), [roles.data]);
  const board = useMemo(() => {
    const rows = paperBoard(paper.data?.rows ?? [], originOf, years);
    return origin === "all" ? rows : rows.filter((row) => row.origin === origin);
  }, [paper.data, originOf, years, origin]);

  const thisYear = years[years.length - 1];
  const now = thisYear !== undefined ? paperYearFigures(board, thisYear) : null;
  const before = thisYear !== undefined ? paperYearFigures(board, thisYear - 1) : null;
  const priceDelta = now?.pricePerTon != null && before?.pricePerTon ? ((now.pricePerTon - before.pricePerTon) / before.pricePerTon) * 100 : null;
  const missingUnit = paper.data?.coverage.missingUnitLines ?? 0;
  const noUnitHref = `/purchasing?${new URLSearchParams({ flag: "nounit", period: "custom", from: range.from, to: range.to })}`;

  const figures: FigureItem[] = paper.data ? [
    { key: "tons", label: `טון ${thisYear}`, value: now?.tons == null ? "—" : qty(Math.round(now.tons * 10) / 10) },
    {
      key: "price", label: `₪ לטון ${thisYear}`, value: now?.pricePerTon == null ? "—" : money(now.pricePerTon),
      delta: priceDelta === null ? undefined : <Delta value={priceDelta} good="down" title={`מול ${thisYear - 1}`} />,
    },
    { key: "import", label: "יבוא מהטונאז׳", value: now?.importShare == null ? "—" : `${Math.round(now.importShare)}%`, href: filters.hrefFor({ origin: origin === "import" ? null : "import" }), active: origin === "import" },
    { key: "nounit", label: "שורות ללא יחידה", value: int(missingUnit), tone: missingUnit > 0 ? "due" : "neutral", href: noUnitHref, title: "פתיחת השורות ברכש" },
  ] : [];

  /* ---------- Pivot columns ---------- */
  const tonsTotal = (year: number) => board.reduce((sum, row) => sum + (row.cells[year]?.tons ?? 0), 0);
  const priceTotal = (year: number) => paperYearFigures(board, year).pricePerTon;
  const yearColumns: DataColumn<BoardRow>[] = years.flatMap((year) => [
    {
      key: `t:${year}`, header: <span className="num whitespace-nowrap">{year} · טון</span>, width: 76, numeric: true,
      cell: (row: BoardRow) => <TonsCell row={row} year={year} />, value: (row: BoardRow) => row.cells[year]?.tons ?? null,
      sum: true, formatTotal: () => qty(Math.round(tonsTotal(year) * 10) / 10),
    },
    {
      key: `p:${year}`, header: <span className="whitespace-nowrap">₪ לטון</span>, width: 84, numeric: true,
      cell: (row: BoardRow) => <Money value={row.cells[year]?.pricePerTon ?? null} reason="אין שורות בש״ח ביחידת טון או ק״ג" />,
      value: (row: BoardRow) => row.cells[year]?.pricePerTon ?? null, sum: true, formatTotal: () => { const price = priceTotal(year); return price == null ? "—" : money(price); },
    },
  ]);
  const columns: DataColumn<BoardRow>[] = [
    { key: "family", header: "משפחה", width: 140, cell: (row) => <span className="block truncate font-medium" title={row.family}>{row.family}</span> },
    { key: "origin", header: "מקור", width: 68, cell: (row) => (row.origin === "unknown" ? <StatusMark text="לא סווג" tone="muted" title="סווגו את הספק במסך ספקים" /> : PAPER_ORIGIN_LABELS[row.origin]) },
    ...yearColumns,
    { key: "trend", header: "מגמת ₪ לטון", width: 80, cell: (row) => <Spark values={years.map((year) => row.cells[year]?.pricePerTon ?? null)} title={years.map((year) => `${year}: ${row.cells[year]?.pricePerTon != null ? money(row.cells[year].pricePerTon) : "—"}`).join(" · ")} /> },
    {
      key: "suppliers", header: "ספקים", width: 150,
      cell: (row) => (row.suppliers.length ? <span className="block truncate" title={row.suppliers.map((supplier) => supplier.name).join(", ")}><span className="num">{row.suppliers.length}</span> · {row.suppliers[0].name}</span> : <Dash />),
    },
    { key: "last", header: "מחיר אחרון", width: 112, numeric: true, cell: (row) => (row.lastPrice ? <span title={`₪ לטון ב-${row.lastPrice.year}`}><Money value={row.lastPrice.value} /> <span className="num text-[11px] text-muted-foreground">{row.lastPrice.year}</span></span> : <Dash />) },
    { key: "lead", header: "זמן אספקה", width: 84, hideBelow: "xl", cell: () => <Dash reason={NOT_SYNCED_R2} /> },
  ];

  /* ---------- Lamination (from invoice lines) ---------- */
  const laminationRows = useMemo(() => laminationBoard(lamination.data, years), [lamination.data, years]);

  /* ---------- Export ---------- */
  const familyOptions = (paper.data?.paperTypes ?? []).map((value) => ({ value, label: value }));
  const hebrewFilters: Record<string, string> = { ...(origin !== "all" ? { "מקור": PAPER_ORIGIN_LABELS[origin] } : {}), ...(family ? { "משפחה": family } : {}) };
  const exportSpec = useMemo(() => {
    if (!paper.data) return null;
    const rows = origin === "all" ? paper.data.rows : paper.data.rows.filter((row) => originOf(row.supplier_code) === origin);
    return paperWorkbookSpec(paper.data, originOf, { rows, filters: hebrewFilters });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paper.data, originOf, origin, family]);

  const unconfirmed = paper.data?.coverage.unconfirmedLines ?? 0;
  const rangeText = `${date(range.from)}–${date(range.to)}`;

  return (
    <AppPage variant="fluid" className="space-y-2 lg:pt-2">
      <PageHeader
        title="נייר"
        context={<span className="num">{rangeText} · {years.length} שנים{paper.data?.latestSync ? ` · BINA ${date(paper.data.latestSync)}` : ""}</span>}
        tabs={tabs}
        actions={[<AskChip key="ask" label="מחיר לטון: יבוא מול מקומי" prompt={`השוואת מחיר לטון נייר: יבוא מול מקומי, לפי משפחה ושנה, ${rangeText}.`} requires="get_paper_analysis" />]}
        exportSlot={exportSpec ? <ExportButton filename={xlsxFilename("נייר", { search: family || null, from: range.from, to: range.to })} sheets={exportSpec.sheets} details={exportSpec.details} /> : <ExportButton filename="נייר" sheets={[]} disabled />}
        screen={{ screen: "paper", filters: { ...hebrewFilters, "טווח": rangeText }, counts: { rows: board.length, missingUnit, unconfirmed }, freshness: paper.data?.latestSync ?? undefined }}
      />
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
        {paper.refreshing ? <RefreshingHint /> : null}
      </Toolbar>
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
          return (
            <div className="min-w-0">
              <div className="flex items-baseline justify-between gap-3 text-[15px]"><span className="truncate">{row.family} · <span className="text-muted-foreground">{PAPER_ORIGIN_LABELS[row.origin]}</span></span><span className="num shrink-0">{cell?.tons != null ? `${qty(Math.round(cell.tons * 10) / 10)} טון` : "—"}</span></div>
              <div className="mt-0.5 truncate text-[13px] text-muted-foreground">{cell?.pricePerTon != null ? `${money(cell.pricePerTon)} לטון` : "—"}{row.suppliers[0] ? ` · ${row.suppliers[0].name}` : ""}</div>
            </div>
          );
        }}
        screenContext={{ kind: "analytics", params: { dataset: "paper", from: range.from, to: range.to, origin, family }, rowCount: board.length }}
      />
      <Footnote>
        <span className="block">טונות רק משורות ביחידת טון או ק״ג; ₪ לטון רק משורות בש״ח. * = טונות חלקיים (חלק מהשורות ללא יחידת טון).</span>
        {missingUnit ? <span className="block"><Link className="text-primary hover:underline" href={noUnitHref}>{int(missingUnit)} שורות נייר ללא יחידה ›</Link></span> : null}
        {unconfirmed ? <span className="block">הסיווג למשפחות נעשה לפי שם הפריט וממתין לאישור רכש (<bdi className="num">{int(unconfirmed)}</bdi> שורות). האישור עצמו עוד לא זמין במסך.</span> : null}
        <span className="block">זמן אספקה וצריכה: {NOT_SYNCED_R2}.</span>
      </Footnote>
      {!family ? (
        <Section title="למינציה לפי גימור" count={laminationRows.length || null} refreshing={lamination.refreshing}>
          {lamination.loading ? <SkeletonRows count={3} variant="row" /> : lamination.error ? <InlineError text="לא הצלחנו לטעון את שורות הלמינציה." onRetry={lamination.retry} /> : (
            <LaminationTable rows={laminationRows} years={years} truncated={Boolean(lamination.data?.invoiceLines?.truncated)} />
          )}
        </Section>
      ) : null}
      <Section title="פריטים שסווגו כנייר" count={paper.data?.items.length ?? null} collapsible>
        <DataTable
          density="compact"
          caption="פריטים שסווגו כנייר"
          columns={[
            { key: "code", header: "קוד פריט", width: 110, cell: (item: PaperAnalysis["items"][number]) => <IdCell value={item.item_code} /> },
            { key: "name", header: "פריט", cell: (item: PaperAnalysis["items"][number]) => <span className="block truncate">{item.item_name}</span> },
            { key: "type", header: "משפחה", width: 140, cell: (item: PaperAnalysis["items"][number]) => item.paper_type },
            { key: "gsm", header: "גרם", width: 64, numeric: true, cell: (item: PaperAnalysis["items"][number]) => <Num value={item.gsm} /> },
            { key: "state", header: "סיווג", width: 112, cell: (item: PaperAnalysis["items"][number]) => <StatusMark text="ממתין לאישור" tone="due" normal={!item.needs_confirmation} /> },
          ]}
          rows={paper.data?.items ?? []}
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
  if (cell.tons == null) return <Dash reason={cell.missingUnitLines ? `אין שורות ביחידת טון (${cell.missingUnitLines} ללא יחידה)` : "אין שורות ביחידת טון או ק״ג"} />;
  return (
    <span className="num" title={cell.partial ? "חלקי: חלק מהשורות ללא יחידת טון או ק״ג" : undefined}>
      {qty(Math.round(cell.tons * 10) / 10)}
      {cell.partial ? <span className="text-ink-3">*</span> : null}
    </span>
  );
}

/* ---------- Lamination ---------- */

type LaminationRow = {
  key: string;
  finish: string;
  unit: string | null;
  cells: Record<number, { quantity: number | null; amount: number; price: number | null }>;
  suppliers: string[];
};

function laminationBoard(report: ProcurementReport | null, years: number[]): LaminationRow[] {
  const lines = (report?.invoiceLines?.lines ?? []).filter((line) => deriveFamily(line.item_name) === "למינציה" && line.currency === "ILS");
  const map = new Map<string, LaminationRow & { priced: Record<number, { amount: number; qty: number }>; supplierSet: Map<string, number> }>();
  for (const line of lines) {
    const year = Number(israelDay(line.invoice_at)?.slice(0, 4));
    if (!years.includes(year)) continue;
    const finish = deriveFinish(line.item_name) ?? "ללא גימור מזוהה";
    const key = `${finish}|${line.unit ?? ""}`;
    const row = map.get(key) ?? { key, finish, unit: line.unit, cells: {}, suppliers: [], priced: {}, supplierSet: new Map<string, number>() };
    const cell = row.cells[year] ?? { quantity: null, amount: 0, price: null };
    if (typeof line.quantity === "number" && line.unit) cell.quantity = (cell.quantity ?? 0) + line.quantity;
    cell.amount += line.line_amount ?? 0;
    if (Number(line.quantity) > 0 && Number(line.unit_price) > 0) {
      const priced = row.priced[year] ?? { amount: 0, qty: 0 };
      priced.amount += Number(line.unit_price) * Number(line.quantity);
      priced.qty += Number(line.quantity);
      row.priced[year] = priced;
    }
    row.cells[year] = cell;
    if (line.supplier_name) row.supplierSet.set(line.supplier_name, (row.supplierSet.get(line.supplier_name) ?? 0) + (line.line_amount ?? 0));
    map.set(key, row);
  }
  return [...map.values()].map(({ priced, supplierSet, ...row }) => {
    for (const year of Object.keys(row.cells).map(Number)) row.cells[year].price = row.unit && priced[year]?.qty ? priced[year].amount / priced[year].qty : null;
    return { ...row, suppliers: [...supplierSet.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name) };
  }).sort((a, b) => rowAmount(b) - rowAmount(a));
}

const rowAmount = (row: LaminationRow) => Object.values(row.cells).reduce((sum, cell) => sum + cell.amount, 0);

function LaminationTable({ rows, years, truncated }: { rows: LaminationRow[]; years: number[]; truncated: boolean }): ReactNode {
  const columns: DataColumn<LaminationRow>[] = [
    { key: "finish", header: "גימור", width: 140, cell: (row) => <span className="font-medium">למינציה {row.finish}</span> },
    { key: "unit", header: "יחידה", width: 64, cell: (row) => row.unit ?? <StatusMark text="ללא יחידה" tone="due" /> },
    ...years.flatMap((year) => [
      { key: `q:${year}`, header: <span className="num whitespace-nowrap">{year} · כמות</span>, width: 88, numeric: true, cell: (row: LaminationRow) => <Num value={row.cells[year]?.quantity ?? null} /> },
      { key: `p:${year}`, header: <span className="whitespace-nowrap">₪ ליחידה</span>, width: 84, numeric: true, cell: (row: LaminationRow) => (row.cells[year]?.price != null ? <bdi dir="ltr" className="num">{unitPrice(row.cells[year].price)}</bdi> : <Dash />) },
    ]),
    { key: "trend", header: "מגמת מחיר", width: 80, cell: (row) => <Spark values={years.map((year) => row.cells[year]?.price ?? null)} /> },
    { key: "suppliers", header: "ספקים", width: 150, cell: (row) => (row.suppliers.length ? <span className="block truncate" title={row.suppliers.join(", ")}><span className="num">{row.suppliers.length}</span> · {row.suppliers[0]}</span> : <Dash />) },
  ];
  return (
    <div className="space-y-2">
      <DataTable<LaminationRow>
        density="compact"
        scrollX
        caption="למינציה לפי גימור ושנה"
        columns={columns}
        rows={rows}
        rowKey={(row) => row.key}
        empty={<EmptyLine text="לא נמצאו שורות למינציה בש״ח בטווח." />}
      />
      <Footnote>
        משפחה וגימור נגזרו משם הפריט (לא לפי שם הספק), רק שורות בש״ח. כמויות ביחידה שבחשבונית, לא בטון.
        {truncated ? " נטענו 2,000 השורות האחרונות בלבד; צמצמו את הטווח לתמונה מלאה." : ""}
      </Footnote>
    </div>
  );
}
