/**
 * The paper workbook (admin spec §3.7, §5.13). Client-safe (no exceljs import): the page builds it in the browser
 * from the rows on screen (with origin), the route builds the same contract on the server (origin unknown there).
 * A missing unit is a blank numeric cell and a "הערה", never text in a numeric column. Every ton figure says where it
 * came from ("מקור הטון": a ton/kg unit on the line, or sheets × sheet size × grammage).
 */
import type { XlsxCellValue, XlsxColumn, XlsxDetails, XlsxSheet, XlsxWorkbookSpec } from "@/lib/export/xlsx";
import { paperNoTonsLines, type PaperAnalysis, type PaperRow } from "@/lib/paper/summary";
import { PAPER_ORIGIN_LABELS, paperBoard, yearsBetween, type BoardRow, type PaperOrigin } from "@/lib/paper/board";
import { laminationSheet, type LaminationRow } from "@/lib/paper/lamination";

const CURRENCY_WORDS: Record<string, string> = { ILS: "ש״ח", USD: "דולר", EUR: "אירו", GBP: "ליש״ט", CNY: "יואן", "—": "ללא מטבע" };
/** "מקור הטון" labels (the raw values stay machine-readable for a filter). */
export const TONS_SOURCE_LABELS: Record<string, string> = {
  unit: "יחידה בחשבונית (טון / ק״ג)",
  sheets: "גיליונות × גודל × משקל",
  mixed: "יחידה וגיליונות",
  suspect: "לבדיקה: מחיר לטון חריג",
};
export const SHEETS_TONS_NOTE = "טון מחושב מגודל גיליון × משקל × כמות גיליונות";
export const ASSUMED_CURRENCY_NOTE = "מטבע ריק ב-BINA = ₪";
export const SUSPECT_TONS_NOTE = "מחיר לטון מתחת ל-1,000 ₪ או מעל 50,000 ₪: הסכום נספר, הטון לא (לבדיקה)";
/** A row's currency for its money cells and per-currency totals; "—" when BINA sent none (never "UNKNOWN" as a symbol). */
const rowCurrency = (currency: string | null | undefined) => (currency && currency !== "UNKNOWN" ? currency : "—");

const dayLabel = (iso: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return match ? `${Number(match[3])}.${Number(match[2])}.${match[1]}` : iso;
};

/** Where a board cell's tons came from: "unit", "sheets", "mixed", or null when it has none. */
export function cellTonsSource(cell: Pick<BoardRow["cells"][number], "tons" | "lines" | "noTonsLines" | "sheetTonsLines" | "suspectLines">) {
  if (cell.tons == null) return null;
  const unitLines = cell.lines - cell.noTonsLines - cell.sheetTonsLines - cell.suspectLines;
  if (cell.sheetTonsLines > 0) return unitLines > 0 ? "mixed" : "sheets";
  return "unit";
}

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
        tonsSource: cellTonsSource(cell),
        pricePerTon: cell.pricePerTon,
        ilsAmount: cell.ilsAmount || null,
        lines: cell.lines,
        sheetTonsLines: cell.sheetTonsLines,
        suspectLines: cell.suspectLines,
        noPriceLines: cell.noPriceLines,
        noTonsLines: cell.noTonsLines,
        note: [
          cell.partial ? "טונות חלקיים: בחלק מהשורות אין טון" : null,
          cell.tons == null ? "אין שורות עם טון" : null,
          cell.suspectLines ? `${cell.suspectLines} שורות לבדיקה: ${SUSPECT_TONS_NOTE}` : null,
          cell.noPriceLines ? `${cell.noPriceLines} שורות עם טון בלי מחיר: לא נכנסו למחיר לטון` : null,
        ].filter(Boolean).join(" · ") || null,
      });
    }
  const columns: XlsxColumn[] = [
    { key: "family", label: "משפחה", type: "text" },
    { key: "origin", label: "מקור", type: "text", labels: PAPER_ORIGIN_LABELS as Record<string, string> },
    { key: "year", label: "שנה", type: "id" },
    { key: "tons", label: "טון", type: "decimal", sum: true },
    { key: "tonsSource", label: "מקור הטון", type: "text", labels: TONS_SOURCE_LABELS },
    { key: "pricePerTon", label: "₪ לטון", type: "money", currency: "ILS" },
    { key: "ilsAmount", label: "סכום (ש״ח)", type: "money", currency: "ILS", sum: true },
    { key: "lines", label: "שורות", type: "integer", sum: true },
    { key: "sheetTonsLines", label: "שורות עם טון מגיליונות", type: "integer", sum: true },
    { key: "suspectLines", label: "שורות לבדיקה", type: "integer", sum: true },
    { key: "noPriceLines", label: "שורות עם טון בלי מחיר", type: "integer", sum: true },
    { key: "noTonsLines", label: "שורות בלי טון", type: "integer", sum: true },
    { key: "note", label: "הערה", type: "text" },
  ];
  return { name: "נייר לפי משפחה ושנה", columns, rows };
}

/** לפי ספק: the RPC rows (family × year × supplier × unit × currency). */
export function paperSupplierSheet(rows: PaperRow[], originOf?: (code: number | null) => PaperOrigin): XlsxSheet {
  const currencies = new Set(rows.map((row) => rowCurrency(row.currency)));
  const oneCurrency = currencies.size === 1 ? [...currencies][0] : null;
  // Money keeps its type in a mixed range: each cell in its row's currency, one סה״כ row per currency (never ₪ + $).
  const typed = oneCurrency && oneCurrency !== "—";
  const columns: XlsxColumn[] = [
    { key: "paper_type", label: "משפחה", type: "text" },
    { key: "year", label: "שנה", type: "id" },
    { key: "supplier_name", label: "ספק", type: "text" },
    { key: "supplier_code", label: "קוד ספק", type: "id" },
    ...(originOf ? [{ key: "origin", label: "מקור", type: "text", labels: PAPER_ORIGIN_LABELS as Record<string, string> } as XlsxColumn] : []),
    { key: "unit", label: "יחידה", type: "text" },
    { key: "quantity", label: "כמות", type: "decimal" },
    { key: "weighted_unit_price", label: "מחיר משוקלל ליחידה", type: "unit_price", currency: typed ? (oneCurrency as string) : "ILS", currencyKey: "currency" },
    { key: "tons", label: "טון", type: "decimal", sum: true },
    { key: "tons_source", label: "מקור הטון", type: "text", labels: TONS_SOURCE_LABELS },
    { key: "sheets", label: "גיליונות", type: "integer" },
    { key: "suspect_tons", label: "טון שהוצא לבדיקה", type: "decimal" },
    { key: "amount", label: "סכום", type: "money", currency: typed ? (oneCurrency as string) : "ILS", currencyKey: "currency", sum: true },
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
      tons_source: row.tons_source ?? (row.tons != null ? "unit" : null),
      sheets: row.tons_source === "sheets" || row.tons_source === "suspect" ? row.sheets ?? null : null,
      suspect_tons: row.tons_source === "suspect" ? row.suspect_tons ?? null : null,
      amount: row.amount,
      currency: rowCurrency(row.currency),
      line_count: row.line_count,
      invoice_count: row.invoice_count,
      note: [
        row.unit_missing ? (row.tons_source === "sheets" ? `ללא יחידה; ${SHEETS_TONS_NOTE}` : "ללא יחידה") : row.weighted_unit_price == null ? "אין מחיר חיובי" : null,
        row.tons_source === "suspect" ? SUSPECT_TONS_NOTE : null,
        row.no_price_lines ? `${row.no_price_lines} שורות בסכום 0: הטון נספר, לא במחיר לטון` : null,
        row.currency_assumed_lines ? ASSUMED_CURRENCY_NOTE : null,
        row.paper_type.startsWith("למינציה") ? `למינציה: כמות ב${row.unit ?? "יחידה שבחשבונית"}, לא בטון` : null,
      ].filter(Boolean).join(" · ") || null,
    })),
  };
}

export function paperDetails(data: Pick<PaperAnalysis, "from" | "to" | "paperTypeFilter" | "coverage" | "rowsTruncated" | "latestSync">, extra: { filters?: Record<string, string> } = {}): XlsxDetails {
  const coverage = data.coverage;
  const sheetLines = coverage?.tonsFromSheetsLines ?? 0;
  const noTons = paperNoTonsLines(coverage);
  const caveats = [
    "טונות משורות ביחידת טון או ק״ג, ובשורות בלי יחידה: " + SHEETS_TONS_NOTE + " (גודל ומשקל מקוד הפריט, אחרת משם הפריט; הכמות ב-BINA היא מספר הגיליונות). העמודה \"מקור הטון\" אומרת איך חושב כל טון.",
    "₪ לטון רק משורות בש״ח עם טונות. " + ASSUMED_CURRENCY_NOTE + " (ברירת המחדל המקומית). מטבעות אינם מאוחדים.",
    "סיווג משפחות הנייר נעשה לפי שם הפריט וממתין לאישור רכש.",
    "* במסך = טונות חלקיים: בחלק מהשורות של אותה שנה אין טון.",
    "זמן אספקה וצריכה: לא מסונכרנים מ-BINA (R2), ולכן אינם בקובץ.",
  ];
  if (sheetLines) caveats.push(`${sheetLines.toLocaleString("he-IL")} שורות נייר קיבלו טון מגודל הגיליון, המשקל וכמות הגיליונות.`);
  if (coverage?.currencyAssumedLines) caveats.push(`${coverage.currencyAssumedLines.toLocaleString("he-IL")} שורות נייר בלי מטבע ב-BINA נספרו בש״ח.`);
  if (coverage?.tonsSuspectLines) caveats.push(`${coverage.tonsSuspectLines.toLocaleString("he-IL")} שורות נייר לבדיקה: ${SUSPECT_TONS_NOTE}. כנראה הכמות שם אינה מספר גיליונות, או שגודל הגיליון / המשקל שגויים.`);
  if (coverage?.tonsNoPriceLines) caveats.push(`${coverage.tonsNoPriceLines.toLocaleString("he-IL")} שורות נייר עם טון וסכום 0 או ריק: הטון נספר, אבל לא נכנס למחיר לטון.`);
  if (noTons) caveats.push(`${noTons.toLocaleString("he-IL")} שורות נייר בלי טון: אין יחידה, וגם לא גודל גיליון ומשקל בקוד או בשם הפריט.`);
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

/**
 * The whole workbook: paper by family × origin × year (tons), lamination in its own sheet (metres, ₪ per metre,
 * never in a ton column or total), then every supplier row (lamination rows with tons blank), then "פרטים".
 */
export function paperWorkbookSpec(
  data: PaperAnalysis,
  originOf: (code: number | null) => PaperOrigin,
  options: { rows?: PaperRow[]; filters?: Record<string, string>; lamination?: { rows: LaminationRow[]; suppliers: PaperRow[]; truncated?: boolean } } = {},
): XlsxWorkbookSpec {
  const rows = options.rows ?? data.rows;
  const years = yearsBetween(data.from, data.to);
  const lamination = options.lamination;
  const sheets = [paperBoardSheet(paperBoard(rows, originOf, years), years)];
  if (lamination?.rows.length) sheets.push(laminationSheet(lamination.rows, years));
  sheets.push(paperSupplierSheet([...rows, ...(lamination?.suppliers ?? [])], originOf));
  const details = paperDetails(data, { filters: options.filters });
  if (lamination?.rows.length) {
    details.caveats = [
      ...(details.caveats ?? []),
      "למינציה: משפחה וגימור נגזרו משם הפריט, רק שורות בש״ח; כמות ומחיר ביחידה שבחשבונית (מטר), ולכן אינה בסה״כ הטונות.",
      ...(lamination.truncated ? ["למינציה: נטענו 2,000 השורות האחרונות בלבד."] : []),
    ];
  }
  return { sheets, details: { ...details, rowCount: rows.length + (lamination?.suppliers.length ?? 0) } };
}
