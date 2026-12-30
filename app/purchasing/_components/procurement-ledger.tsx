"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePortal } from "@/contexts/PortalContext";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { ActiveFilterChips, type ActiveChip } from "@/components/kit/page/active-filter-chips";
import { DataTable, type DataColumn, type SortState } from "@/components/kit/data/data-table";
import { FigureStrip, type FigureItem } from "@/components/kit/data/figure-strip";
import { GroupBySwitch } from "@/components/kit/data/group-by-switch";
import { ExportButton } from "@/components/kit/data/export-button";
import { EmptyLine, Footnote, RefreshingHint } from "@/components/kit/data/states";
import { useViewportTier } from "@/components/kit/use-breakpoint";
import { DetailDrawer } from "@/components/kit/data/detail-drawer";
import { AskChip } from "@/components/ai/ask-chip";
import { nudgeForScreen } from "@/lib/ai/nudges";
import { useUrlFilters } from "@/lib/sales/url-state";
import { date, int, money2, time } from "@/lib/format/display";
import { Money } from "@/components/kit/data/cells";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import { procurementCaveats, procurementWorkbookSpec } from "@/lib/procurement/export";
import { SUPPLIER_ROLES, type SupplierRole } from "@/lib/procurement/supplier-roles";
import {
  GROUPS,
  GROUP_LABELS,
  QUALITY_FLAGS,
  QUALITY_FLAG_LABELS,
  SEARCH_FIELDS,
  SEARCH_FIELD_LABELS,
  SUPPLIER_TYPE_LABELS,
  filterLines,
  invoiceCount,
  isKnownCurrency,
  itemsFromLines,
  itemsFromServer,
  matchLines,
  quarterInputsFromLines,
  quarterPivot,
  quartersInRange,
  single,
  supplierAggTotals,
  supplierOnlyCount,
  suppliersFromLines,
  suppliersFromServer,
  totalsByCurrency,
  type GroupBy,
  type ItemAgg,
  type MatchedLine,
  type ProcurementReport,
  type QuarterPivotRow,
  type SearchField,
  type ServerItemRow,
  type SupplierAgg,
  type SupplierTypeFilter,
} from "@/lib/procurement/ledger";
import {PurchaseAlerts} from "./purchase-insights";
import { useJson } from "./use-json";
import { usePurchasingTabs } from "./purchasing-tabs";
import { registerPurchasingBadges } from "./nav-badges";
import { FilterPopover, PURCHASING_PERIODS, PURCHASING_PERIOD_PRESETS, PeriodPicker, SearchBox, SearchInSelect, Toolbar, ToolbarSelect, purchasingPeriodRange, type PurchasingPeriod } from "./toolbar";
import { CurrencyTotalsText, LineMobileRow, idColumnWidth, itemColumns, lineColumns, quarterColumns, supplierColumns } from "./ledger-tables";
import { useSupplierRoles } from "./supplier-role";
import { ProcurementDataCheckPanel } from "./procurement-data-check";

/**
 * רכש: Hila's ledger (admin spec §5.12, §6.3). Lines on landing with the search focused, one figure strip where every
 * figure is a filter, one toolbar row, then the table grouped by שורות · ספק · פריט · רבעון. Every filter lives in the
 * URL (R13). The Excel file is built in the browser from exactly the rows on screen (R8). No POST on view (R14).
 */

const TYPE_VALUES = [...SUPPLIER_ROLES, "unassigned"] as const;
const SCHEMA = {
  q: { kind: "string" },
  in: { kind: "enum", values: SEARCH_FIELDS, default: "item" },
  period: { kind: "enum", values: PURCHASING_PERIOD_PRESETS, default: "ytd" },
  from: { kind: "string" },
  to: { kind: "string" },
  supplier: { kind: "number" },
  type: { kind: "enum", values: TYPE_VALUES },
  flag: { kind: "enum", values: QUALITY_FLAGS },
  group: { kind: "enum", values: GROUPS, default: "lines" },
  sort: { kind: "string" },
  tech: { kind: "boolean" },
} as const;

const PAGE = 500;
const QUARTER_CAP = 8;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

const parseSort = (value: string | undefined): SortState | null => {
  if (!value) return null;
  return value.startsWith("-") ? { key: value.slice(1), dir: "desc" } : { key: value, dir: "asc" };
};
const sortParam = (sort: SortState) => (sort.dir === "desc" ? `-${sort.key}` : sort.key);

function sortBy<R>(rows: R[], sort: SortState | null, accessors: Record<string, (row: R) => string | number | null | undefined>) {
  const read = sort ? accessors[sort.key] : undefined;
  if (!sort || !read) return rows;
  const factor = sort.dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = read(a);
    const y = read(b);
    if (x === y) return 0;
    if (x === null || x === undefined || x === "") return 1;
    if (y === null || y === undefined || y === "") return -1;
    return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "he")) * factor;
  });
}

/**
 * "סה״כ" cell for a money column, to the agora ("68,127.50 ₪") so it reconciles with the lines, the Excel SUBTOTAL
 * and BINA; several currencies stack one per line (never added, never a wrapped "• 2,690 $").
 */
function totalNode(totals: ReturnType<typeof totalsByCurrency>): ReactNode {
  if (!totals.length) return "—";
  if (totals.length === 1 && isKnownCurrency(totals[0].currency)) return <Money value={totals[0].amount} currency={totals[0].currency} precision="line" />;
  return <CurrencyTotalsText totals={totals} layout="stack" precision="line" />;
}

export function ProcurementLedger() {
  const { user } = usePortal();
  const isAdmin = user?.portal_role === "admin";
  const filters = useUrlFilters(SCHEMA);
  const v = filters.values;
  const q = (v.q ?? "").trim();
  const field = (v.in ?? "item") as SearchField;
  const period = (v.period ?? "ytd") as PurchasingPeriod;
  const group = (v.group ?? "lines") as GroupBy;
  const supplier = v.supplier ?? null;
  const type = (v.type ?? null) as SupplierTypeFilter | null;
  const flag = v.flag ?? null;
  const tabs = usePurchasingTabs("purchasing");
  const roles = useSupplierRoles();

  useEffect(() => registerPurchasingBadges(), []);

  const range = useMemo(() => {
    if (period === "custom" && v.from && ISO_DAY.test(v.from)) {
      const to = v.to && ISO_DAY.test(v.to) && v.to >= v.from ? v.to : v.from;
      return { from: v.from, to };
    }
    return purchasingPeriodRange(period === "custom" ? "ytd" : period);
  }, [period, v.from, v.to]);

  // Invoice numbers are not in the server search; the field filter reads them from the loaded lines.
  const serverSearch = field === "invoice" ? "" : q;
  const url = `/api/admin/operations?${new URLSearchParams({ view: "procurement", from: range.from, to: range.to, search: serverSearch, lines: "1" })}`;
  const { data: report, loading, refreshing, error, retry } = useJson<ProcurementReport>(url, { errorText: "לא הצלחנו לטעון את נתוני הרכש." });

  /* ---------- Lines through the filters ---------- */
  const allLines = report?.invoiceLines?.lines ?? null;
  const truncated = Boolean(report?.invoiceLines?.truncated);
  const effectiveSearch = report?.appliedFilters?.keyboardLayoutSearch ?? null;
  const roleOf = useCallback((code: number | null) => {
    const saved = roles.get(code);
    if (saved) return saved.role;
    return report?.suppliers.find((row) => row.supplier_code === code)?.supplier_role ?? null;
  }, [report, roles]);
  const originOf = useCallback((code: number | null) => {
    const saved = roles.get(code);
    if (saved) return saved.origin_region;
    return report?.suppliers.find((row) => row.supplier_code === code)?.origin_region ?? null;
  }, [report, roles]);

  const matched = useMemo(() => (allLines ? matchLines(allLines, { q, field, effectiveSearch }) : []), [allLines, q, field, effectiveSearch]);
  const base = useMemo(() => filterLines(matched, { supplier, type, roleOf }), [matched, supplier, type, roleOf]);
  const lines = useMemo(() => (flag ? filterLines(base, { flag, roleOf }) : base), [base, flag, roleOf]);
  const hiddenBySupplier = useMemo(() => (allLines && field === "item" ? supplierOnlyCount(allLines, q, effectiveSearch) : 0), [allLines, field, q, effectiveSearch]);

  // Server roll-ups are exact for the whole range; lines are exact while not truncated. Narrowing by field or flag on
  // a truncated result can only use the loaded lines, and the strip says so.
  const narrowed = Boolean((q && field !== "all") || flag);
  // Without lines (a server that ignores lines=1 and no search), every figure and summary comes from the roll-ups.
  const linesMissing = Boolean(report) && !report?.invoiceLines;
  const useServer = Boolean(report) && ((truncated && !narrowed) || linesMissing);
  const partial = truncated && !useServer;

  const serverSuppliers = useMemo(() => (report?.suppliers ?? []).filter((row) =>
    (!supplier || row.supplier_code === supplier) && (!type || (type === "unassigned" ? !roleOf(row.supplier_code) : roleOf(row.supplier_code) === type))), [report, supplier, type, roleOf]);

  /* ---------- Figures ---------- */
  const figures = useMemo(() => {
    if (!report) return null;
    const totals = useServer ? totalsByCurrency(serverSuppliers, (row) => row.line_amount, (row) => row.currency) : totalsByCurrency(lines, (line) => line.line_amount, (line) => line.currency);
    const invoices = useServer ? (supplier || type ? serverSuppliers.reduce((sum, row) => sum + row.invoice_count, 0) : report.invoiceCount ?? null) : invoiceCount(lines);
    const suppliers = useServer ? new Set(serverSuppliers.map((row) => row.supplier_code)).size : new Set(lines.map((line) => line.supplier_code)).size;
    const exactCoverage = useServer && !supplier && !type;
    const noUnit = exactCoverage ? report.coverage.unknownUnitLines : base.filter((line) => !line.unit).length;
    const noCurrency = exactCoverage ? report.coverage.unknownCurrencyLines : base.filter((line) => !isKnownCurrency(line.currency)).length;
    return { totals, invoices, suppliers, noUnit, noCurrency };
  }, [report, useServer, serverSuppliers, lines, base, supplier, type]);

  const ils = figures?.totals.find((total) => total.currency === "ILS");
  const others = figures?.totals.filter((total) => total.currency !== "ILS") ?? [];
  const figureItems: FigureItem[] = figures ? [
    {
      // Other currencies sit on the value line (a sub line would make the strip 76px, past the 1093×700 budget).
      key: "total", label: others.length ? "סה״כ (לפי מטבע)" : "סה״כ (₪)",
      value: others.length ? (
        <>
          {ils ? <Money value={ils.amount} /> : "—"}
          <span className="ms-1.5 text-[12px] font-normal text-muted-foreground"><CurrencyTotalsText totals={others} /></span>
        </>
      ) : ils ? <Money value={ils.amount} /> : "—",
      // Whole shekels on the strip; the exact amount (as in the Excel SUBTOTAL) in the tooltip.
      title: figures.totals.map((total) => (isKnownCurrency(total.currency) ? money2(total.amount, total.currency) : `${money2(total.amount).replace(/\s*₪$/, "")} (ללא מטבע)`)).join(" · ") || undefined,
    },
    { key: "invoices", label: "חשבוניות", value: figures.invoices === null ? "—" : int(figures.invoices) },
    { key: "suppliers", label: "ספקים", value: int(figures.suppliers), href: filters.hrefFor({ group: "supplier", sort: null }), active: group === "supplier" },
    {
      key: "nounit", label: "שורות ללא יחידה", value: int(figures.noUnit), tone: figures.noUnit > 0 ? "due" : "neutral",
      href: filters.hrefFor({ flag: flag === "nounit" ? null : "nounit", group: "lines" }), active: flag === "nounit",
      title: "סינון הטבלה לשורות האלה; הייצוא כולל אותן לבדיקה",
    },
    // An exception figure: shown when there are lines without a currency (or its filter is on). A "0" took a third
    // 64px row of its own on the phone grid and pushed the first line below the fold.
    ...(figures.noCurrency > 0 || flag === "nocurrency" ? [{
      key: "nocurrency", label: "ללא מטבע", value: int(figures.noCurrency), tone: figures.noCurrency > 0 ? ("due" as const) : ("neutral" as const),
      href: filters.hrefFor({ flag: flag === "nocurrency" ? null : "nocurrency", group: "lines" }), active: flag === "nocurrency",
    }] : []),
  ] : [];

  /* ---------- Group views ---------- */
  const sort = useMemo<SortState>(() => parseSort(v.sort) ?? (group === "lines" ? { key: "date", dir: "desc" } : { key: "amount", dir: "desc" }), [v.sort, group]);

  const supplierRows = useMemo<SupplierAgg[]>(() => {
    if (!report || group !== "supplier") return [];
    return useServer ? suppliersFromServer(serverSuppliers, allLines ?? []) : suppliersFromLines(lines, roleOf, (code) => originOf(code));
  }, [report, group, useServer, serverSuppliers, allLines, lines, roleOf, originOf]);

  const itemRows = useMemo<ItemAgg[]>(() => {
    if (!report || group !== "item") return [];
    if (!useServer) return itemsFromLines(lines);
    const scoped = !supplier && !type;
    const serverItems: ServerItemRow[] = scoped ? report.items ?? [] : groupItemSuppliers(report, (code) => (!supplier || code === supplier) && (!type || (type === "unassigned" ? !roleOf(code) : roleOf(code) === type)));
    const quarters = report.quarters.filter((row) => (!supplier || row.supplier_code === supplier) && (!type || (type === "unassigned" ? !roleOf(row.supplier_code) : roleOf(row.supplier_code) === type)));
    return itemsFromServer(serverItems, quarters, allLines ?? []);
  }, [report, group, useServer, lines, supplier, type, roleOf, allLines]);

  const quarterKeys = useMemo(() => quartersInRange(range.from, range.to).slice(-QUARTER_CAP), [range]);
  const pivotRows = useMemo<QuarterPivotRow[]>(() => {
    if (!report || group !== "quarter") return [];
    const inputs = useServer
      ? report.quarters.filter((row) => (!supplier || row.supplier_code === supplier) && (!type || (type === "unassigned" ? !roleOf(row.supplier_code) : roleOf(row.supplier_code) === type)))
      : quarterInputsFromLines(lines);
    return quarterPivot(inputs.filter((row) => quarterKeys.includes(row.quarter)), quarterKeys, range);
  }, [report, group, useServer, lines, supplier, type, roleOf, quarterKeys, range]);

  /* ---------- Visible slice ("טען עוד" above 500) ---------- */
  const [pages, setPages] = useState(1);
  const sliceKey = `${url}|${group}|${field}|${supplier}|${type}|${flag}|${v.sort}`;
  useEffect(() => setPages(1), [sliceKey]);

  const sortedLines = useMemo(() => sortBy(lines, sort, {
    date: (line) => line.invoice_at, supplier: (line) => line.supplier_name, item: (line) => line.item_name,
    qty: (line) => line.quantity, price: (line) => line.unit_price, amount: (line) => line.line_amount,
  }), [lines, sort]);
  const sortedSuppliers = useMemo(() => sortBy(supplierRows, sort, { amount: (row) => row.amount, invoices: (row) => row.invoices, last: (row) => row.lastInvoice }), [supplierRows, sort]);
  const sortedItems = useMemo(() => sortBy(itemRows, sort, { amount: (row) => row.amount, lines: (row) => row.lines, last: (row) => row.lastPrice }), [itemRows, sort]);
  // The pivot sorts like the other views (?sort=): by item, price change, or any quarter's amount or average price.
  const sortedPivot = useMemo(() => {
    const accessors: Record<string, (row: QuarterPivotRow) => string | number | null | undefined> = {
      amount: (row) => row.amount, item: (row) => row.item_name, delta: (row) => row.priceDelta,
    };
    for (const quarter of quarterKeys) {
      accessors[`a:${quarter}`] = (row) => row.cells[quarter]?.amount ?? null;
      accessors[`p:${quarter}`] = (row) => row.cells[quarter]?.price ?? null;
    }
    return sortBy(pivotRows, sort, accessors);
  }, [pivotRows, sort, quarterKeys]);
  const viewportTier = useViewportTier();

  const handleSort = (next: SortState) => filters.set({ sort: sortParam(next) });
  const paging = (total: number) => (total > PAGE ? { mode: "more" as const, page: pages, pageSize: PAGE, total, onPage: setPages } : undefined);

  /* ---------- Labels, context, export ---------- */
  const rangeText = `${date(range.from)}–${date(range.to)}`;
  const supplierName = supplier ? report?.suppliers.find((row) => row.supplier_code === supplier)?.supplier_name ?? String(supplier) : null;
  // The last record timestamp can predate the last successful reconciliation.
  const latest = report?.coverage?.verifiedAt ?? report?.latestSync ?? report?.latestRecordTimestamp ?? null;
  // §4.4 nudge, on the context line (a line of its own would push the first row past the 1093×700 budget).
  const nudge = user?.portal_role && figures && !loading
    ? nudgeForScreen("purchasing", { role: user.portal_role, counts: { missingUnit: figures.noUnit } })
    : null;
  const context = (
    <span className="inline-flex flex-wrap items-baseline gap-x-1">
      <span className="num">
        חשבוניות ספק · <bdi dir="ltr">{rangeText}</bdi>
        {latest ? <span title={`עדכון אחרון מ-BINA: ${date(latest)} ${time(latest)}`}>{` · BINA ${date(latest) === date(new Date()) ? time(latest) : date(latest)}`}</span> : null}
      </span>
      {nudge ? (
        <>
          <span aria-hidden>·</span>
          <AskChip variant="nudge" label={nudge.text} prompt={nudge.prompt} requires={nudge.requires} className="min-h-0" />
        </>
      ) : null}
    </span>
  );

  const hebrewFilters: Record<string, string> = {
    ...(q ? { [`חיפוש ב${SEARCH_FIELD_LABELS[field]}`]: q } : {}),
    ...(supplierName ? { "ספק": supplierName } : {}),
    ...(type ? { "סוג ספק": SUPPLIER_TYPE_LABELS[type] } : {}),
    ...(flag ? { "בדיקה": QUALITY_FLAG_LABELS[flag] } : {}),
    ...(group !== "lines" ? { "קיבוץ": GROUP_LABELS[group] } : {}),
  };

  const exportSpec = useMemo(() => {
    if (!report) return null;
    const fullSuppliers = useServer ? suppliersFromServer(serverSuppliers, allLines ?? []) : suppliersFromLines(lines, roleOf, originOf);
    const fullItems = useServer ? itemsFromServer(report.items ?? [], report.quarters, allLines ?? []) : itemsFromLines(lines);
    const pivot = { rows: quarterPivot(useServer ? report.quarters.filter((row) => quarterKeys.includes(row.quarter)) : quarterInputsFromLines(lines).filter((row) => quarterKeys.includes(row.quarter)), quarterKeys, range), quarters: quarterKeys };
    const caveats = procurementCaveats({ invoiceLines: report.invoiceLines ?? null, coverage: report.coverage, quartersTruncated: report.quartersTruncated, suppliersTruncated: report.suppliersTruncated, itemsTruncated: report.itemsTruncated }, lines.length);
    if (q && field === "item" && hiddenBySupplier) caveats.push(`${hiddenBySupplier === 1 ? "שורה אחת שתאמה רק לפי שם הספק אינה" : `${int(hiddenBySupplier)} שורות שתאמו רק לפי שם הספק אינן`} בקובץ (החיפוש לפי פריט).`);
    return procurementWorkbookSpec({
      lines,
      suppliers: fullSuppliers,
      items: fullItems,
      pivot,
      details: {
        title: "רכש · שורות חשבוניות ספק",
        range: rangeText,
        filters: hebrewFilters,
        // The person's name, like נייר, ספקים and תיקי יבוא (the e-mail only when there is no name).
        generatedBy: user?.full_name || user?.email || null,
        source: "BINA · חשבוניות ספק",
        freshness: latest ? `${date(latest)} ${time(latest)}` : null,
        caveats,
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report, lines, useServer, serverSuppliers, allLines, quarterKeys, range, hiddenBySupplier, user?.full_name, user?.email, JSON.stringify(hebrewFilters)]);

  const exportSlot = exportSpec ? (
    <ExportButton filename={xlsxFilename("רכש", { search: q || supplierName, from: range.from, to: range.to })} sheets={exportSpec.sheets} details={exportSpec.details} disabled={!lines.length && !report?.suppliers.length} />
  ) : <ExportButton filename="רכש" sheets={[]} disabled />;

  const askAction = q ? (
    <AskChip key="ask" label={`מתי קנינו "${q}" ומאיזה ספק`} prompt={`מתי קנינו "${q}" ומאיזה ספק, ובאיזה מחיר ליחידה? טווח ${rangeText}.`} requires="build_purchase_table" />
  ) : (
    <AskChip key="ask" label="טבלה אחרת…" prefill="טבלה של רכש לפי " requires="build_purchase_table" />
  );

  /* ---------- Active chips ---------- */
  const chips: ActiveChip[] = [
    ...(supplierName ? [{ key: "supplier", label: `ספק: ${supplierName}`, onRemove: () => filters.set({ supplier: null }) }] : []),
    ...(type ? [{ key: "type", label: `סוג: ${SUPPLIER_TYPE_LABELS[type]}`, onRemove: () => filters.set({ type: null }) }] : []),
    ...(flag ? [{ key: "flag", label: QUALITY_FLAG_LABELS[flag], onRemove: () => filters.set({ flag: null }) }] : []),
  ];

  const typeOptions = TYPE_VALUES.map((value) => ({ value, label: SUPPLIER_TYPE_LABELS[value] }));
  const handleType = (value: SupplierTypeFilter | "") => filters.set({ type: (value || null) as SupplierRole | "unassigned" | null });

  const supplierOptions = useMemo(() => {
    const map = new Map<number, string>();
    for (const row of report?.suppliers ?? []) if (row.supplier_code != null) map.set(row.supplier_code, row.supplier_name ?? String(row.supplier_code));
    if (supplier && !map.has(supplier)) map.set(supplier, supplierName ?? String(supplier));
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1], "he")).map(([code, name]) => ({ value: String(code), label: name }));
  }, [report, supplier, supplierName]);

  /* ---------- Table per group ---------- */
  const emptyText = error ? null : linesMissing && group === "lines"
    ? "הקלידו פריט, ספק או מספר חשבונית כדי לראות שורות. הסיכום לפי ספק, פריט ורבעון זמין גם בלי חיפוש."
    : q
    ? field === "invoice"
      ? `לא נמצאה חשבונית "${q}" בשורות של ${rangeText}.`
      : `לא נמצאו שורות ${field === "supplier" ? "לספק" : "לפריט"} "${q}" ב-${rangeText}.`
    : flag ? `אין שורות ${QUALITY_FLAG_LABELS[flag]} בטווח הזה.` : `לא נרשמו חשבוניות ספק ב-${rangeText}.`;
  const empty = (
    <EmptyLine
      text={emptyText}
      action={q && field === "item" && hiddenBySupplier ? <Link className="text-primary hover:underline" href={filters.hrefFor({ in: "all" })}>{hiddenBySupplier === 1 ? "שורה אחת תואמת לפי שם הספק ›" : `${int(hiddenBySupplier)} שורות תואמות לפי שם הספק ›`}</Link> : period !== "12m" ? <Link className="text-primary hover:underline" href={filters.hrefFor({ period: "12m", from: null, to: null })}>הרחבה ל-12 חודשים</Link> : undefined}
    />
  );

  const common = { loading, refreshing, error, onRetry: retry, empty, density: "compact" as const, sort, onSortChange: handleSort };

  let table: ReactNode;
  if (group === "lines") {
    const unit = single(lines, (line) => line.unit);
    const amountTotals = totalsByCurrency(lines, (line) => line.line_amount, (line) => line.currency);
    const qtyTotal = unit ? lines.reduce((sum, line) => sum + (line.quantity ?? 0), 0) : null;
    const columns = lineColumns({ unit, currency: single(lines, (line) => line.currency), totalAmount: totalNode(amountTotals), totalQty: qtyTotal === null ? "—" : int(qtyTotal), codeWidth: idColumnWidth(lines.map((line) => line.item_code)), markSupplierOnly: field !== "supplier", supplierWidth: viewportTier === "xl" ? 196 : 108 });
    table = (
      <DataTable<MatchedLine>
        {...common}
        caption="שורות חשבוניות ספק"
        columns={columns}
        rows={sortedLines.slice(0, pages * PAGE)}
        rowKey={(line) => line.key}
        mobileRow={(line) => <LineMobileRow line={line} markSupplierOnly={field !== "supplier"} />}
        totals={{ label: <span title={`סה״כ ${int(lines.length)} שורות`}>סה״כ · <span className="num">{int(lines.length)}</span></span> }}
        paging={paging(lines.length)}
        screenContext={{ kind: "purchase_lines", params: { from: range.from, to: range.to, q, field, supplier, type, flag }, rowCount: lines.length }}
      />
    );
  } else if (group === "supplier") {
    const totals = supplierAggTotals(supplierRows);
    const columns = supplierColumns({
      store: roles,
      maxAmount: Math.max(0, ...supplierRows.map((row) => row.amount ?? 0)),
      totalAmount: totalNode(totals),
    });
    table = (
      <DataTable<SupplierAgg>
        {...common}
        caption="רכש לפי ספק"
        columns={columns}
        rows={sortedSuppliers.slice(0, pages * PAGE)}
        rowKey={(row) => row.key}
        mobileRow={(row) => (
          <div className="min-w-0">
            <div className="flex items-baseline justify-between gap-3 text-[15px]"><span className="truncate">{row.supplier_name}</span><span className="shrink-0"><Money value={row.amount} precision="short" /></span></div>
            <div className="mt-0.5 truncate text-[13px] text-muted-foreground">{int(row.invoices)} חשבוניות · {row.role ? SUPPLIER_TYPE_LABELS[row.role] : "לא מסווג"}{row.lastInvoice ? ` · אחרונה ${date(row.lastInvoice)}` : ""}</div>
          </div>
        )}
        rowHref={(row) => filters.hrefFor({ group: "lines", supplier: row.supplier_code ?? null, sort: null })}
        totals={{ label: `סה״כ (${int(supplierRows.length)} ספקים)` }}
        paging={paging(supplierRows.length)}
        screenContext={{ kind: "purchase_summary", params: { group: "supplier", from: range.from, to: range.to, q, field }, rowCount: supplierRows.length }}
      />
    );
  } else if (group === "item") {
    const currency = single(itemRows, (row) => row.currency);
    const columns = itemColumns({
      linesHref: (row) => filters.hrefFor({ group: "lines", q: row.item_code || row.item_name || null, in: "item", sort: null }),
      maxAmount: Math.max(0, ...itemRows.map((row) => row.amount ?? 0)),
      totalAmount: totalNode(totalsByCurrency(itemRows, (row) => row.amount, (row) => row.currency)),
      currency,
      codeWidth: idColumnWidth(itemRows.map((row) => row.item_code)),
    });
    table = (
      <DataTable<ItemAgg>
        {...common}
        caption="רכש לפי פריט"
        columns={columns}
        rows={sortedItems.slice(0, pages * PAGE)}
        rowKey={(row) => row.key}
        mobileRow={(row) => (
          <div className="min-w-0">
            <div className="flex items-baseline justify-between gap-3 text-[15px]"><span className="truncate">{row.item_name ?? "—"}</span><span className="shrink-0">{row.amount === null ? "—" : isKnownCurrency(row.currency) ? <Money value={row.amount} currency={row.currency} precision="short" /> : int(row.amount)}</span></div>
            <div className="mt-0.5 truncate text-[13px] text-muted-foreground">{int(row.lines)} שורות{row.quantity !== null ? ` · ${int(row.quantity)} ${row.unit ?? ""}` : ""}{row.lastPrice !== null ? ` · אחרון ${row.lastPrice.toLocaleString("he-IL", { maximumFractionDigits: 4 })}` : ""}</div>
          </div>
        )}
        totals={{ label: `סה״כ (${int(itemRows.length)} פריטים)` }}
        paging={paging(itemRows.length)}
        screenContext={{ kind: "purchase_summary", params: { group: "item", from: range.from, to: range.to, q, field }, rowCount: itemRows.length }}
      />
    );
  } else {
    const quarterTotals: Record<string, ReactNode> = {};
    for (const quarter of quarterKeys) quarterTotals[quarter] = totalNode(totalsByCurrency(pivotRows, (row) => row.cells[quarter]?.amount ?? null, (row) => row.currency));
    table = (
      <DataTable<QuarterPivotRow>
        {...common}
        caption="רכש לפי רבעון"
        scrollX
        columns={quarterColumns(pivotRows, quarterKeys, quarterTotals) as DataColumn<QuarterPivotRow>[]}
        rows={sortedPivot.slice(0, pages * PAGE)}
        rowKey={(row) => row.key}
        mobileRow={(row) => {
          const lastQuarter = [...quarterKeys].reverse().find((quarter) => row.cells[quarter]?.price != null);
          return (
            <div className="min-w-0">
              <div className="flex items-baseline justify-between gap-3 text-[15px]"><span className="truncate">{row.item_name ?? "—"}</span><span className="num shrink-0">{row.amount === null ? "—" : int(row.amount)}</span></div>
              <div className="mt-0.5 truncate text-[13px] text-muted-foreground">{row.supplier_name ?? "—"}{lastQuarter ? ` · מחיר אחרון ${row.cells[lastQuarter].price?.toLocaleString("he-IL", { maximumFractionDigits: 4 })}` : ""}</div>
            </div>
          );
        }}
        totals={{ label: `סה״כ (${int(pivotRows.length)})` }}
        paging={paging(pivotRows.length)}
        screenContext={{ kind: "purchase_summary", params: { group: "quarter", from: range.from, to: range.to, q, field }, rowCount: pivotRows.length }}
      />
    );
  }

  const shownCount = group === "lines" ? lines.length : group === "supplier" ? supplierRows.length : group === "item" ? itemRows.length : pivotRows.length;

  /* ---------- Footnotes (one muted line each, only when they change the reading) ---------- */
  const notes: ReactNode[] = [];
  if (truncated && report?.invoiceLines)
    notes.push(
      <span key="trunc">
        נטענו {int(report.invoiceLines.lines.length)} השורות האחרונות מתוך {int(report.invoiceLines.total_count)}.
        {useServer ? " הסיכומים מחושבים מכל השורות." : " הסכומים והספירות מחושבים מהשורות שנטענו."} צמצמו את הטווח לפירוט מלא.
      </span>,
    );
  if (q && field === "item" && hiddenBySupplier > 0)
    notes.push(<span key="supplieronly">{/* A label and its count: "…: שורה אחת." / "…: 4." (never "1 שורות"). */}שורות נוספות תואמות רק את שם הספק: {hiddenBySupplier === 1 ? "שורה אחת" : <bdi className="num">{int(hiddenBySupplier)}</bdi>}. <Link className="text-primary hover:underline" href={filters.hrefFor({ in: "all" })}>הצגת הכל</Link></span>);
  if (effectiveSearch && q)
    notes.push(<span key="layout">החיפוש הוקלד במקלדת אנגלית, ולכן חיפשנו <bdi>{effectiveSearch}</bdi>.</span>);
  if (group === "quarter" && quartersInRange(range.from, range.to).length > QUARTER_CAP)
    notes.push(<span key="qcap">מוצגים {QUARTER_CAP} הרבעונים האחרונים בטווח.</span>);
  if (group === "lines" && lines.length && !single(lines, (line) => line.currency))
    notes.push(<span key="cur">השורות במטבעות שונים: הסכום מוצג לכל מטבע בנפרד.</span>);

  const screen = {
    screen: "purchasing",
    tab: group,
    filters: { ...hebrewFilters, "טווח": rangeText },
    counts: { rows: shownCount, missingUnit: figures?.noUnit ?? 0, missingCurrency: figures?.noCurrency ?? 0, suppliers: figures?.suppliers ?? 0, ...(figures?.invoices != null ? { invoices: figures.invoices } : {}) },
    freshness: latest ?? undefined,
  };

  return (
    <AppPage variant="fluid" className="space-y-2 lg:pt-2">
      <PageHeader
        title="רכש"
        context={context}
        tabs={tabs}
        actions={[askAction]}
        exportSlot={exportSlot}
        overflow={[
          { label: "ייצוא מלא מהשרת (עד 5,000 שורות)", href: `/api/admin/operations?${new URLSearchParams({ view: "procurement", from: range.from, to: range.to, search: serverSearch, export: "xlsx" })}`, hidden: !truncated },
          { label: "בדיקת נתוני רכש (טכני)", onSelect: () => filters.set({ tech: true }), hidden: !isAdmin },
        ]}
        screen={screen}
      />
      <FigureStrip
        items={figureItems}
        loading={loading}
        ariaLabel="סיכום רכש"
        note={partial ? "מחושב מהשורות שנטענו" : "מחיר נטו לפי סכום השורה חלקי הכמות. יחידות מחושבות מסומנות בנפרד."}
      />
      {!q && !supplier && !type && <PurchaseAlerts from={range.from} to={range.to}/>}
      <Toolbar>
        <SearchBox
          value={q}
          onApply={(value) => filters.set({ q: value || null })}
          placeholder={field === "invoice" ? "מספר חשבונית" : field === "supplier" ? "שם ספק" : "פריט, למשל למינציה"}
          label="חיפוש ברכש"
          autoFocus
          className="w-full sm:w-[220px] xl:w-[300px]"
          prefix={<SearchInSelect value={field} options={SEARCH_FIELDS.map((value) => ({ value, label: SEARCH_FIELD_LABELS[value] }))} onChange={(value) => filters.set({ in: value })} />}
        />
        <PeriodPicker<PurchasingPeriod>
          value={period}
          labels={PURCHASING_PERIODS}
          presets={PURCHASING_PERIOD_PRESETS}
          from={period === "custom" ? range.from : null}
          to={period === "custom" ? range.to : null}
          onChange={(change) => filters.set({ period: change.period, from: change.period === "custom" ? change.from ?? null : null, to: change.period === "custom" ? change.to ?? null : null })}
        />
        <ToolbarSelect label="ספק" placeholder="כל הספקים" value={supplier ? String(supplier) : ""} options={supplierOptions} onChange={(value) => filters.set({ supplier: value ? Number(value) : null })} className="w-[140px] xl:w-[170px]" />
        {/* The supplier type: inline from xl; below it, inside "סינון (n)" so the row stays one 44px line at 1093 (§3.5). */}
        <ToolbarSelect<SupplierTypeFilter> label="סוג ספק" placeholder="כל הסוגים" value={type ?? ""} options={typeOptions} onChange={handleType} className="w-[130px] max-xl:hidden" />
        <FilterPopover count={type ? 1 : 0} className="xl:hidden">
          <label className="block space-y-1">
            <span className="block text-[12px] text-muted-foreground">סוג ספק</span>
            <ToolbarSelect<SupplierTypeFilter> label="סוג ספק" placeholder="כל הסוגים" value={type ?? ""} options={typeOptions} onChange={handleType} className="w-full max-w-none" />
          </label>
        </FilterPopover>
        {refreshing ? <RefreshingHint className="max-xl:hidden" /> : null}
        <GroupBySwitch<GroupBy> className="ms-auto" options={GROUPS.map((value) => ({ value, label: GROUP_LABELS[value] }))} value={group} onChange={(value) => filters.set({ group: value, sort: null })} />
      </Toolbar>
      <ActiveFilterChips chips={chips} onClearAll={() => filters.clear(["supplier", "type", "flag"])} />
      {table}
      {notes.length ? <Footnote>{notes.map((note, index) => <span key={index} className="block">{note}</span>)}</Footnote> : null}
      {isAdmin ? (
        <DetailDrawer open={Boolean(v.tech)} onClose={() => filters.set({ tech: null })} title="בדיקת נתוני רכש (טכני)">
          {v.tech ? <ProcurementDataCheckPanel from={range.from} to={range.to} search={serverSearch} /> : null}
        </DetailDrawer>
      ) : null}
    </AppPage>
  );
}

/** Item totals for one supplier scope, from the item × supplier roll-up. */
function groupItemSuppliers(report: ProcurementReport, keep: (code: number | null) => boolean): ServerItemRow[] {
  const map = new Map<string, ServerItemRow & { codes: Set<string> }>();
  for (const row of report.itemSuppliers ?? []) {
    if (!keep(row.supplier_code)) continue;
    const key = `${row.item_code}|${row.item_name}|${row.unit}|${row.currency}`;
    const entry = map.get(key) ?? { item_code: row.item_code, item_name: row.item_name, unit: row.unit, currency: row.currency, invoice_count: 0, line_count: 0, quantity: null, line_amount: null, supplier_count: 0, codes: new Set<string>() };
    entry.invoice_count += row.invoice_count;
    entry.line_count += row.line_count;
    if (typeof row.quantity === "number") entry.quantity = (entry.quantity ?? 0) + row.quantity;
    if (typeof row.line_amount === "number") entry.line_amount = (entry.line_amount ?? 0) + row.line_amount;
    entry.codes.add(String(row.supplier_code));
    entry.supplier_count = entry.codes.size;
    map.set(key, entry);
  }
  return [...map.values()].map(({ codes, ...row }) => {
    void codes;
    return row;
  });
}
