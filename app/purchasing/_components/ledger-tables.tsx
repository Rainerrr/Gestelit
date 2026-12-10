"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import type { DataColumn } from "@/components/kit/data/data-table";
import { Dash, IdCell, Money, Num, Pct, Qty, Delta } from "@/components/kit/data/cells";
import { StatusMark } from "@/components/kit/data/status-mark";
import { InCellBar } from "@/components/kit/data/in-cell-bar";
import { Spark } from "@/components/kit/data/spark";
import { date, int, money, money2, unitPrice } from "@/lib/format/display";
import {
  currencyWord,
  isKnownCurrency,
  quarterLong,
  quarterShort,
  single,
  type CurrencyTotals,
  type ItemAgg,
  type MatchedLine,
  type QuarterPivotRow,
  type SupplierAgg,
} from "@/lib/procurement/ledger";
import { RoleSelect, OriginSelect, type RoleStore } from "./supplier-role";

/**
 * Column sets for the four רכש views (spec §5.12, §6.3 widths). Values go through lib/format/display.ts; unknown is
 * "—" with a tooltip; numbers are end-aligned; never a sum across currencies or units (R7).
 */

const NO_UNIT = "ללא יחידה";
const NO_CURRENCY = "ללא מטבע";

/** Money in its own currency; an unknown currency shows the number and the exception word. */
export function LineMoney({ value, currency, precision }: { value: number | null; currency: string; precision: "line" | "unit" | "exact" }) {
  if (value === null || value === undefined) return <Dash />;
  if (!isKnownCurrency(currency))
    return (
      <span className="inline-flex items-baseline gap-1.5">
        <Num value={value} />
        <span className="text-[11px] text-due">{NO_CURRENCY}</span>
      </span>
    );
  return <Money value={value} currency={currency} precision={precision} />;
}

/**
 * Totals per currency, never added together. `stack` (totals rows): one currency per line, no separators, so a
 * narrow money column never wraps into "• 2,690 $". `inline` (a sub line in a cell or a figure): "68,128 ₪ · 2,690 $"
 * on one line. `precision="line"` keeps the agorot so the total reconciles with the lines and the Excel SUBTOTAL.
 */
export function CurrencyTotalsText({ totals, layout = "inline", precision = "exact" }: { totals: CurrencyTotals; layout?: "inline" | "stack"; precision?: "exact" | "line" }) {
  if (!totals.length) return <Dash />;
  const text = (amount: number, currency: string) =>
    isKnownCurrency(currency) ? (precision === "line" ? money2(amount, currency) : money(amount, currency)) : `${precision === "line" ? money2(amount).replace(/\s*₪$/, "") : int(amount)} (${NO_CURRENCY})`;
  return (
    <span className={layout === "stack" ? "inline-flex flex-col items-end leading-tight" : "inline-flex items-baseline justify-end gap-x-1.5 whitespace-nowrap"}>
      {totals.map((total, index) => (
        <bdi key={total.currency} dir="ltr" className="num whitespace-nowrap" title={money2(total.amount, isKnownCurrency(total.currency) ? total.currency : "ILS")}>
          {layout === "inline" && index ? <span aria-hidden className="text-muted-foreground">· </span> : null}
          {text(total.amount, total.currency)}
        </bdi>
      ))}
    </span>
  );
}

/** Width of an ID column from its longest value (IDs never truncate): ~8px a character plus the cell padding. */
export const idColumnWidth = (values: Array<string | number | null | undefined>, min = 80) =>
  Math.min(176, Math.max(min, 28 + 8 * Math.max(0, ...values.map((value) => (value == null ? 0 : String(value).length)))));

/* ---------- שורות ---------- */

export function lineColumns(options: { unit: string | null; currency: string | null; totalAmount: ReactNode; totalQty: ReactNode; codeWidth?: number; markSupplierOnly?: boolean; supplierWidth?: number }): DataColumn<MatchedLine>[] {
  // "התאמה לפי ספק" flags rows an item / "הכל" search found only through the supplier's name; a search IN the supplier
  // matches every row by supplier, so there the chip is noise.
  const markSupplierOnly = options.markSupplierOnly ?? true;
  const { unit, currency } = options;
  return [
    { key: "date", header: "תאריך", width: 96, sortable: true, cell: (line) => <span className="num">{date(line.invoice_at)}</span>, exportLabel: "תאריך חשבונית", exportType: "date", exportValue: (line) => line.invoice_at },
    { key: "invoice", header: "חשבונית", width: 76, cell: (line) => <IdCell value={line.invoice_no} />, exportLabel: "מספר חשבונית", exportType: "id", exportValue: (line) => line.invoice_no },
    // 108px at the 1093 floor (the row must fit); from xl the spec's 140+ (§6.3), so supplier names are not cut while
    // the item column has room to spare.
    { key: "supplier", header: "ספק", width: options.supplierWidth ?? 108, sortable: true, cell: (line) => <span className="block truncate" title={line.supplier_name ?? undefined}>{line.supplier_name ?? <Dash />}</span>, exportValue: (line) => line.supplier_name },
    { key: "code", header: "קוד", width: options.codeWidth ?? 96, hideBelow: "xl", truncate: false, cell: (line) => <IdCell value={line.item_code} />, exportLabel: "קוד פריט", exportType: "id", exportValue: (line) => line.item_code },
    {
      // 140px minimum keeps the row inside 1093 (sum of the fixed widths + this ≤ the 835px surface).
      key: "item", header: "פריט", sortable: true, minWidth: 140,
      cell: (line) => (
        <span className="flex min-w-0 items-center gap-2" title={line.item_name ?? undefined}>
          <span className="truncate">{line.item_name ?? <Dash />}</span>
          {line.supplierOnly && markSupplierOnly ? <span className="shrink-0 rounded bg-sunken px-1.5 text-[11px] leading-5 text-muted-foreground" title="השורה נמצאה לפי שם הספק, לא לפי הפריט">התאמה לפי ספק</span> : null}
        </span>
      ),
      exportValue: (line) => line.item_name,
    },
    {
      key: "qty", header: unit ? `כמות (${unit})` : "כמות", width: 92, numeric: true, sortable: true,
      cell: (line) => <Qty value={line.quantity} />, value: (line) => line.quantity, sum: Boolean(unit), formatTotal: () => options.totalQty,
      exportType: "decimal",
    },
    // §3.4 vocabulary "ללא יחידה" in full (96px); the supplier column gives up 20px so the row (with the mixed-currency 132px amount) still fits 1093.
    { key: "unit", header: "יחידה", width: 96, cell: (line) => (line.unit ? <span className="truncate">{line.unit}</span> : <StatusMark text={NO_UNIT} tone="due" title={NO_UNIT} />), exportValue: (line) => line.unit },
    { key: "price", header: "מחיר ליחידה", width: 92, numeric: true, sortable: true, hideBelow: "lg", cell: (line) => <LineMoney value={line.unit_price} currency={line.currency} precision="unit" />, value: (line) => line.unit_price, exportType: "unit_price" },
    {
      key: "amount", header: currency && isKnownCurrency(currency) ? "סכום" : "סכום (לפי מטבע)", width: currency ? 124 : 132, numeric: true, sortable: true,
      cell: (line) => <LineMoney value={line.line_amount} currency={line.currency} precision="line" />, value: (line) => line.line_amount,
      sum: true, formatTotal: () => options.totalAmount, exportType: "money",
    },
  ];
}

export function LineMobileRow({ line, markSupplierOnly = true }: { line: MatchedLine; markSupplierOnly?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-3 text-[15px]">
        <span className="min-w-0 truncate">{line.item_name ?? "—"}<span className="text-muted-foreground"> · {line.supplier_name ?? "—"}</span></span>
        <span className="shrink-0"><LineMoney value={line.line_amount} currency={line.currency} precision="exact" /></span>
      </div>
      <div className="mt-0.5 flex flex-wrap gap-x-1.5 truncate text-[13px] text-muted-foreground">
        <span className="num">{date(line.invoice_at)}</span>
        <span>·</span>
        {line.unit_price !== null ? <span className="num">{isKnownCurrency(line.currency) ? <Money value={line.unit_price} currency={line.currency} precision="unit" /> : int(line.unit_price)}{line.unit ? ` ל${line.unit}` : ""}</span> : <span>—</span>}
        <span>·</span>
        {line.quantity !== null ? <span className="num">{int(line.quantity)}{line.unit ? ` ${line.unit}` : ""}</span> : <span>—</span>}
        {!line.unit ? <span className="text-due">· {NO_UNIT}</span> : null}
        {line.supplierOnly && markSupplierOnly ? <span>· התאמה לפי ספק</span> : null}
      </div>
    </div>
  );
}

/* ---------- ספק ---------- */

/** The table's rowHref opens the supplier's lines; the first cell becomes that link (no nested anchors). */
export function supplierColumns(options: { store: RoleStore | null; maxAmount: number; totalAmount: ReactNode }): DataColumn<SupplierAgg>[] {
  const { store } = options;
  return [
    { key: "supplier", header: "ספק", cell: (row) => <span className="block truncate" title={row.supplier_name}>{row.supplier_name}</span>, exportValue: (row) => row.supplier_name },
    {
      key: "role", header: "סוג", width: 148, noExport: true,
      cell: (row) => (store ? <RoleSelect code={row.supplier_code} store={store} /> : <span className="text-muted-foreground">—</span>),
    },
    { key: "origin", header: "מקור", width: 92, noExport: true, cell: (row) => (store ? <OriginSelect code={row.supplier_code} store={store} /> : <span className="text-muted-foreground">—</span>) },
    { key: "invoices", header: "חשבוניות", width: 84, numeric: true, sortable: true, cell: (row) => <Num value={row.invoices} />, value: (row) => row.invoices, sum: true },
    { key: "lines", header: "שורות", width: 76, numeric: true, hideBelow: "xl", cell: (row) => <Num value={row.lines} />, value: (row) => row.lines, sum: true },
    {
      key: "amount", header: "סכום (₪)", width: 132, numeric: true, sortable: true,
      cell: (row) => (
        <span className="inline-flex flex-col items-end">
          {/* To the agora, like the totals row under it: the column reconciles by eye (68,127.50 ₪). */}
          <InCellBar value={row.amount} max={options.maxAmount}><Money value={row.amount} precision="line" /></InCellBar>
          {row.other.length ? <span className="text-[11px] text-muted-foreground"><CurrencyTotalsText totals={row.other} precision="line" /></span> : null}
        </span>
      ),
      value: (row) => row.amount, sum: true, formatTotal: () => options.totalAmount, exportType: "money",
    },
    { key: "share", header: "% מהרכש", width: 80, numeric: true, hideBelow: "xl", cell: (row) => <Pct value={row.share} />, value: (row) => (row.share === null ? null : row.share / 100), exportType: "percent" },
    { key: "last", header: "חשבונית אחרונה", width: 112, sortable: true, cell: (row) => (row.lastInvoice ? <span className="num">{date(row.lastInvoice)}</span> : <Dash reason="לפני השורות שנטענו" />), exportType: "date", exportValue: (row) => row.lastInvoice },
  ];
}

/* ---------- פריט ---------- */

export function itemColumns(options: { linesHref: (row: ItemAgg) => string; maxAmount: number; totalAmount: ReactNode; currency: string | null; codeWidth?: number }): DataColumn<ItemAgg>[] {
  // The item comes first: the first column carries the totals label "סה״כ (6 פריטים)", so it is never one that
  // hides below xl (a hidden first cell took the label with it and shifted every total one column, 1093px).
  return [
    { key: "item", header: "פריט", cell: (row) => <Link href={options.linesHref(row)} className="block truncate hover:underline" title={row.item_name ?? undefined}>{row.item_name ?? "—"}</Link>, exportValue: (row) => row.item_name },
    { key: "code", header: "קוד", width: options.codeWidth ?? 96, hideBelow: "xl", truncate: false, cell: (row) => <IdCell value={row.item_code} />, exportLabel: "קוד פריט", exportType: "id", exportValue: (row) => row.item_code },
    { key: "lines", header: "שורות", width: 72, numeric: true, sortable: true, cell: (row) => <Num value={row.lines} />, value: (row) => row.lines, sum: true },
    { key: "suppliers", header: "ספקים", width: 64, numeric: true, hideBelow: "lg", cell: (row) => <Num value={row.suppliers} />, value: (row) => row.suppliers },
    // Units differ per item: the unit sits next to the number, and there is no total (R7).
    { key: "qty", header: "כמות", width: 110, numeric: true, cell: (row) => (row.quantity === null ? <Dash reason={row.unit ? undefined : NO_UNIT} /> : <Qty value={row.quantity} unit={row.unit} />), value: (row) => row.quantity, exportType: "decimal" },
    { key: "avg", header: "מחיר ממוצע משוקלל", width: 120, numeric: true, cell: (row) => <LineMoney value={row.avgPrice} currency={row.currency} precision="unit" />, value: (row) => row.avgPrice, exportType: "unit_price" },
    {
      // Wide enough for "0.6397 ₪ 18.11.2026" on one line (the date never truncates).
      key: "last", header: "מחיר אחרון", width: 160, numeric: true, sortable: true, truncate: false,
      cell: (row) => (row.lastPrice === null ? <Dash reason="אין מחיר בשורות שנטענו" /> : (
        <span className="inline-flex items-baseline gap-1.5" title={row.lastDate ? `מחיר אחרון מ-${date(row.lastDate)}` : undefined}>
          <LineMoney value={row.lastPrice} currency={row.currency} precision="unit" />
          <span className="num text-[11px] text-muted-foreground">{date(row.lastDate)}</span>
        </span>
      )),
      value: (row) => row.lastPrice, exportType: "unit_price",
    },
    {
      key: "amount", header: options.currency && isKnownCurrency(options.currency) ? "סכום" : "סכום (לפי מטבע)", width: 132, numeric: true, sortable: true,
      cell: (row) => <InCellBar value={row.amount} max={options.maxAmount}><LineMoney value={row.amount} currency={row.currency} precision="line" /></InCellBar>,
      value: (row) => row.amount, sum: true, formatTotal: () => options.totalAmount, exportType: "money",
    },
  ];
}

/* ---------- רבעון (pivot) ---------- */

export function quarterColumns(rows: QuarterPivotRow[], quarters: string[], totals: Record<string, ReactNode>): DataColumn<QuarterPivotRow>[] {
  const currency = single(rows, (row) => row.currency);
  // Each row is its own item and unit, so each price spark keeps its own scale.
  // Newest quarter first, right after the identity and the price change: the quarter Hila opens this view for is
  // on screen at landing; older quarters follow into the sideways scroll (the spark keeps time order).
  const perQuarter: DataColumn<QuarterPivotRow>[] = [...quarters].reverse().flatMap((quarter) => [
    {
      key: `a:${quarter}`, header: <span title={quarterLong(quarter)} className="whitespace-nowrap">{quarterShort(quarter)} · סכום</span>, width: 112, numeric: true, sortable: true,
      cell: (row: QuarterPivotRow) => <LineMoney value={row.cells[quarter]?.amount ?? null} currency={row.currency} precision="exact" />,
      value: (row: QuarterPivotRow) => row.cells[quarter]?.amount ?? null, sum: true, formatTotal: () => totals[quarter] ?? <Dash />,
      exportLabel: `סכום · ${quarterLong(quarter)}`, exportType: "money" as const,
    },
    {
      key: `p:${quarter}`, header: <span title={quarterLong(quarter)} className="whitespace-nowrap">מחיר ממוצע</span>, width: 96, numeric: true, sortable: true,
      cell: (row: QuarterPivotRow) => <LineMoney value={row.cells[quarter]?.price ?? null} currency={row.currency} precision="unit" />,
      value: (row: QuarterPivotRow) => row.cells[quarter]?.price ?? null,
      exportLabel: `מחיר ממוצע · ${quarterLong(quarter)}`, exportType: "unit_price" as const,
    },
  ]);
  // Identity first (sticky while scrolling: item over supplier · unit, so two suppliers of one item stay apart),
  // then the answer Hila opens this view for (price change + trend), then the quarters.
  return [
    {
      key: "item", header: "פריט · ספק", width: 232, sortable: true,
      cell: (row) => (
        <span className="block min-w-0 leading-tight" title={[row.item_name, row.supplier_name, row.unit].filter(Boolean).join(" · ")}>
          <span className="block truncate">{row.item_name ?? "—"}</span>
          <span className="block truncate text-[12px] text-muted-foreground">
            {row.supplier_name ?? "—"} · {row.unit ?? <span className="text-due">{NO_UNIT}</span>}
            {currency && isKnownCurrency(currency) ? null : <> · {row.currency === "UNKNOWN" ? NO_CURRENCY : currencyWord(row.currency)}</>}
          </span>
        </span>
      ),
      exportValue: (row) => row.item_name,
    },
    { key: "delta", header: <span title="מחיר ממוצע ברבעון האחרון מול הרבעון שלפניו">שינוי מחיר</span>, width: 88, numeric: true, sortable: true, cell: (row) => <Delta value={row.priceDelta} />, value: (row) => (row.priceDelta === null ? null : row.priceDelta / 100), exportLabel: "שינוי מחיר (רבעון אחרון)", exportType: "percent" },
    {
      key: "trend", header: "מגמת מחיר", width: 80, noExport: true,
      cell: (row) => <Spark values={quarters.map((quarter) => row.cells[quarter]?.price ?? null)} title={quarters.map((quarter) => `${quarterShort(quarter)}: ${row.cells[quarter]?.price != null ? unitPrice(row.cells[quarter]?.price, isKnownCurrency(row.currency) ? row.currency : "ILS") : "—"}`).join(" · ")} />,
    },
    ...perQuarter,
    {
      key: "rate", header: <span title="כמות חיובית ליום בטווח × 91.3 ימים. אינה תחזית ביקוש או המלצת הזמנה.">קצב רבעוני ⓘ</span>, width: 104, numeric: true, hideBelow: "xl",
      cell: (row) => (row.quarterlyRate === null ? <Dash reason={row.unit ? undefined : NO_UNIT} /> : <Qty value={Math.round(row.quarterlyRate)} unit={row.unit} />),
      value: (row) => row.quarterlyRate, exportLabel: "קצב רבעוני (כמות)", exportType: "decimal",
    },
  ];
}
