/**
 * The paper workbook (admin spec §3.7, §5.13). Client-safe (no exceljs import): the page builds it in the browser
 * from the rows on screen (with origin), the route builds the same contract on the server (origin unknown there).
 * A missing unit is a blank numeric cell and a "הערה", never text in a numeric column.
 */
import type { XlsxCellValue, XlsxColumn, XlsxDetails, XlsxSheet, XlsxWorkbookSpec } from "@/lib/export/xlsx";
import type { PaperAnalysis, PaperRow } from "@/lib/paper/summary";
import { PAPER_ORIGIN_LABELS, paperBoard, yearsBetween, type BoardRow, type PaperOrigin } from "@/lib/paper/board";

const CURRENCY_WORDS: Record<string, string> = { ILS: "ש״ח", USD: "דולר", EUR: "אירו", GBP: "ליש״ט", CNY: "יואן", UNKNOWN: "לא ידוע" };

const dayLabel = (iso: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return match ? `${Number(match[3])}.${Number(match[2])}.${match[1]}` : iso;
};

/** סיכום: one row per family × origin × year (tons, ILS per ton, ILS amount). */
export function paperBoardSheet(board: BoardRow[], years: number[]): XlsxSheet {
  const rows: Array<Record<string, XlsxCellValue>> = [];
  for (const row of board)
    for (const year of years) {
      const cell = row.cells[year];
      if (!cell) continue;
      rows.push({
        family: row.family,
        origin: row.origin,
        year,
        tons: cell.tons,
        pricePerTon: cell.pricePerTon,
        ilsAmount: cell.ilsAmount || null,
        lines: cell.lines,
        missingUnitLines: cell.missingUnitLines,
        note: [cell.partial ? "טונות חלקיים: חלק מהשורות ללא יחידת טון או ק״ג" : null, cell.tons == null ? "אין שורות ביחידת טון או ק״ג" : null].filter(Boolean).join(" · ") || null,
      });
    }
  const columns: XlsxColumn[] = [
    { key: "family", label: "משפחה", type: "text" },
    { key: "origin", label: "מקור", type: "text", labels: PAPER_ORIGIN_LABELS as Record<string, string> },
    { key: "year", label: "שנה", type: "id" },
    { key: "tons", label: "טון", type: "decimal", sum: true },
    { key: "pricePerTon", label: "₪ לטון", type: "money", currency: "ILS" },
    { key: "ilsAmount", label: "סכום (ש״ח)", type: "money", currency: "ILS", sum: true },
    { key: "lines", label: "שורות", type: "integer", sum: true },
    { key: "missingUnitLines", label: "שורות ללא יחידה", type: "integer", sum: true },
    { key: "note", label: "הערה", type: "text" },
  ];
  return { name: "נייר לפי משפחה ושנה", columns, rows };
}

/** לפי ספק: the RPC rows (family × year × supplier × unit × currency). */
export function paperSupplierSheet(rows: PaperRow[], originOf?: (code: number | null) => PaperOrigin): XlsxSheet {
  const currencies = new Set(rows.map((row) => row.currency));
  const oneCurrency = currencies.size === 1 ? [...currencies][0] : null;
  const typed = oneCurrency && oneCurrency !== "UNKNOWN";
  const columns: XlsxColumn[] = [
    { key: "paper_type", label: "משפחה", type: "text" },
    { key: "year", label: "שנה", type: "id" },
    { key: "supplier_name", label: "ספק", type: "text" },
    { key: "supplier_code", label: "קוד ספק", type: "id" },
    ...(originOf ? [{ key: "origin", label: "מקור", type: "text", labels: PAPER_ORIGIN_LABELS as Record<string, string> } as XlsxColumn] : []),
    { key: "unit", label: "יחידה", type: "text" },
    { key: "quantity", label: "כמות", type: "decimal" },
    typed ? { key: "weighted_unit_price", label: "מחיר משוקלל ליחידה", type: "unit_price", currency: oneCurrency as string } : { key: "weighted_unit_price", label: "מחיר משוקלל ליחידה", type: "decimal" },
    { key: "tons", label: "טון", type: "decimal", sum: true },
    typed ? { key: "amount", label: "סכום", type: "money", currency: oneCurrency as string, sum: true } : { key: "amount", label: "סכום", type: "decimal" },
    ...(typed ? [] : [{ key: "currency", label: "מטבע", type: "text", labels: CURRENCY_WORDS } as XlsxColumn]),
    { key: "line_count", label: "שורות", type: "integer", sum: true },
    { key: "invoice_count", label: "חשבוניות", type: "integer" },
    { key: "note", label: "הערה", type: "text" },
  ];
  return {
    name: "לפי ספק",
    columns,
    rows: rows.map((row) => ({
      paper_type: row.paper_type,
      year: row.year,
      supplier_name: row.supplier_name,
      supplier_code: row.supplier_code,
      origin: originOf?.(row.supplier_code) ?? null,
      unit: row.unit,
      quantity: row.unit_missing ? null : row.quantity,
      weighted_unit_price: row.unit_missing ? null : row.weighted_unit_price,
      tons: row.tons,
      amount: row.amount,
      currency: row.currency,
      line_count: row.line_count,
      invoice_count: row.invoice_count,
      note: row.unit_missing ? "ללא יחידה" : row.weighted_unit_price == null ? "אין מחיר חיובי" : null,
    })),
  };
}

export function paperDetails(data: Pick<PaperAnalysis, "from" | "to" | "paperTypeFilter" | "coverage" | "rowsTruncated" | "latestSync">, extra: { filters?: Record<string, string> } = {}): XlsxDetails {
  const caveats = [
    "טונות רק משורות ביחידת טון או ק״ג; ₪ לטון רק משורות בש״ח עם טונות. מטבעות אינם מאוחדים.",
    "סיווג משפחות הנייר נעשה לפי שם הפריט וממתין לאישור רכש.",
  ];
  if (data.coverage?.missingUnitLines) caveats.push(`${data.coverage.missingUnitLines.toLocaleString("he-IL")} שורות נייר ללא יחידה: אין להן טונות.`);
  if (data.rowsTruncated) caveats.push("תוצאה חלקית (2,000 קבוצות). צמצמו את הטווח או בחרו משפחה.");
  return {
    title: "נייר · רכש לפי משפחה, מקור ושנה",
    range: `${dayLabel(data.from)}–${dayLabel(data.to)}`,
    filters: { ...(data.paperTypeFilter ? { "משפחה": data.paperTypeFilter } : {}), ...(extra.filters ?? {}) },
    source: "BINA · חשבוניות ספק שסווגו כנייר",
    freshness: data.latestSync ? new Date(data.latestSync).toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" }) : null,
    caveats,
  };
}

/** The whole workbook: summary by family × origin × year, then the supplier rows, then "פרטים". */
export function paperWorkbookSpec(data: PaperAnalysis, originOf: (code: number | null) => PaperOrigin, options: { rows?: PaperRow[]; filters?: Record<string, string> } = {}): XlsxWorkbookSpec {
  const rows = options.rows ?? data.rows;
  const years = yearsBetween(data.from, data.to);
  return {
    sheets: [paperBoardSheet(paperBoard(rows, originOf, years), years), paperSupplierSheet(rows, originOf)],
    details: { ...paperDetails(data, { filters: options.filters }), rowCount: rows.length },
  };
}
