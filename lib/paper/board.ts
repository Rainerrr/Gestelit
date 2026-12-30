/**
 * נייר (admin spec §5.13, §6.4, R6): the family × origin × year pivot. Pure and client-safe.
 * Tons from lines in tons or kg, or from sheets × sheet size × grammage (the RPC converts and says which);
 * ₪ per ton only from ILS lines that have tons (an empty BINA currency arrives as ILS). A cell where some lines
 * have no tons is marked partial. Currencies are never added together.
 */
import type { PaperRow } from "@/lib/paper/summary";
import type { SupplierRoleRow } from "@/lib/procurement/supplier-roles";

export type PaperOrigin = "local" | "import" | "unknown";
export const PAPER_ORIGIN_LABELS: Record<PaperOrigin, string> = { local: "מקומי", import: "יבוא", unknown: "לא סווג" };

/** Supplier origin from the manual classification: origin_region, else an import forwarder counts as import. */
export function originResolver(roles: Pick<SupplierRoleRow, "supplier_code" | "role" | "origin_region">[]) {
  const map = new Map<number, PaperOrigin>();
  for (const row of roles) {
    const origin: PaperOrigin = row.origin_region === "import" || row.origin_region === "local"
      ? row.origin_region
      : row.role === "import_forwarder" ? "import" : "unknown";
    map.set(Number(row.supplier_code), origin);
  }
  return (code: number | null | undefined): PaperOrigin => (code == null ? "unknown" : map.get(Number(code)) ?? "unknown");
}

export type BoardCell = {
  tons: number | null;
  pricePerTon: number | null;
  /** Some lines in the cell have no tons, so the tons are a lower bound. */
  partial: boolean;
  ilsAmount: number;
  /** Tons behind pricePerTon (ILS lines with tons). */
  pricedTons: number;
  lines: number;
  /** Lines without tons: no ton/kg unit and no sheet size or grammage. */
  noTonsLines: number;
  /** Lines whose tons were computed from sheets × sheet size × grammage. */
  sheetTonsLines: number;
  /** Sheet lines set aside for review (implied ₪/t out of range): their ₪ counts, their tons do not. */
  suspectLines: number;
  /** Lines with tons but amount 0 or none: in the tons, not in the price per ton. */
  noPriceLines: number;
};

export type BoardRow = {
  key: string;
  family: string;
  origin: PaperOrigin;
  cells: Record<number, BoardCell>;
  suppliers: Array<{ name: string; amount: number }>;
  lastPrice: { year: number; value: number } | null;
  tons: number | null;
  ilsAmount: number;
};

const emptyCell = (): BoardCell => ({ tons: null, pricePerTon: null, partial: false, ilsAmount: 0, pricedTons: 0, lines: 0, noTonsLines: 0, sheetTonsLines: 0, suspectLines: 0, noPriceLines: 0 });

export function yearsBetween(from: string, to: string): number[] {
  const first = Number(from.slice(0, 4));
  const last = Number(to.slice(0, 4));
  if (!Number.isFinite(first) || !Number.isFinite(last) || last < first) return [];
  return Array.from({ length: Math.min(12, last - first + 1) }, (_, index) => first + index);
}

export function paperBoard(rows: PaperRow[], originOf: (code: number | null) => PaperOrigin, years: number[]): BoardRow[] {
  type Acc = { row: BoardRow; priceAmount: Record<number, number>; priceTons: Record<number, number>; supplierAmounts: Map<string, number> };
  const map = new Map<string, Acc>();
  for (const source of rows) {
    const origin = originOf(source.supplier_code);
    const key = `${source.paper_type}|${origin}`;
    const acc = map.get(key) ?? {
      row: { key, family: source.paper_type, origin, cells: {}, suppliers: [], lastPrice: null, tons: null, ilsAmount: 0 },
      priceAmount: {}, priceTons: {}, supplierAmounts: new Map<string, number>(),
    };
    const cell = acc.row.cells[source.year] ?? emptyCell();
    cell.lines += source.line_count;
    if (source.tons != null) cell.tons = (cell.tons ?? 0) + source.tons;
    else {
      cell.partial = true;
      if (source.tons_source === "suspect") cell.suspectLines += source.line_count;
      else cell.noTonsLines += source.line_count;
    }
    if (source.tons != null && source.tons_source === "sheets") cell.sheetTonsLines += source.line_count;
    cell.noPriceLines += source.no_price_lines ?? 0;
    if (source.currency === "ILS" && source.amount != null) {
      cell.ilsAmount += source.amount;
      acc.row.ilsAmount += source.amount;
      // Only the tons of lines that carry a price (a line with amount 0 adds tons, not ₪).
      const pricedTons = source.tons != null ? source.priced_tons ?? source.tons : null;
      if (pricedTons != null && pricedTons > 0) {
        acc.priceAmount[source.year] = (acc.priceAmount[source.year] ?? 0) + source.amount;
        acc.priceTons[source.year] = (acc.priceTons[source.year] ?? 0) + pricedTons;
      }
    }
    acc.row.cells[source.year] = cell;
    const supplier = source.supplier_name ?? (source.supplier_code != null ? String(source.supplier_code) : "");
    if (supplier) acc.supplierAmounts.set(supplier, (acc.supplierAmounts.get(supplier) ?? 0) + (source.currency === "ILS" ? source.amount ?? 0 : 0));
    map.set(key, acc);
  }
  return [...map.values()].map(({ row, priceAmount, priceTons, supplierAmounts }) => {
    for (const year of Object.keys(row.cells).map(Number)) {
      const cell = row.cells[year];
      // A cell with no convertible line keeps "partial" off: it simply has no tons.
      if (cell.tons === null) cell.partial = false;
      cell.pricedTons = priceTons[year] ?? 0;
      cell.pricePerTon = priceTons[year] > 0 ? priceAmount[year] / priceTons[year] : null;
    }
    const priced = years.filter((year) => row.cells[year]?.pricePerTon != null);
    const lastYear = priced[priced.length - 1];
    const tonsValues = years.map((year) => row.cells[year]?.tons).filter((value): value is number => value != null);
    return {
      ...row,
      suppliers: [...supplierAmounts.entries()].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount),
      lastPrice: lastYear !== undefined ? { year: lastYear, value: row.cells[lastYear].pricePerTon as number } : null,
      tons: tonsValues.length ? tonsValues.reduce((sum, value) => sum + value, 0) : null,
    };
  }).sort((a, b) => a.family.localeCompare(b.family, "he") || ORIGIN_ORDER[a.origin] - ORIGIN_ORDER[b.origin]);
}

const ORIGIN_ORDER: Record<PaperOrigin, number> = { local: 0, import: 1, unknown: 2 };

/** Year figures: tons, ILS per ton and the import share of the tonnage. */
export function paperYearFigures(board: BoardRow[], year: number) {
  let tons = 0;
  let importTons = 0;
  let incomplete = false;
  let hasTons = false;
  let priceAmount = 0;
  let priceTons = 0;
  for (const row of board) {
    const cell = row.cells[year];
    if (!cell || cell.tons == null) continue;
    hasTons = true;
    tons += cell.tons;
    if(row.origin==="unknown" && cell.tons !== 0) incomplete = true;
    if (row.origin === "import") importTons += cell.tons;
    if (cell.pricePerTon != null && cell.pricedTons > 0) {
      priceAmount += cell.pricePerTon * cell.pricedTons;
      priceTons += cell.pricedTons;
    }
  }
  return {
    tons: hasTons ? tons : null,
    pricePerTon: priceTons > 0 ? priceAmount / priceTons : null,
    importShare: !incomplete && hasTons && tons > 0 ? (importTons / tons) * 100 : null,
  };
}
