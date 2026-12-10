import { fetchProcurementInvoiceLines, PROCUREMENT_LINES_EXPORT_LIMIT } from "@/lib/data/operations";
import { invoiceCount, type ProcurementLine, type ServerSupplierRow } from "@/lib/procurement/ledger";
import { money2 } from "@/lib/format/display";

/**
 * Spend by supplier for the ✦ dock and its Excel (supplier_summary table): ONE row per supplier, the spend split by
 * currency into its own columns (amount_ils, amount_usd, …; never added together), and invoice_count = distinct
 * invoices of that supplier. The RPC's `suppliers` rows are per supplier × currency, so a supplier with a ₪ and a $
 * line came out twice and its shared invoice was counted twice (10 invoices against the screen's 9).
 */

export type SupplierSpendRow = {
  supplier_name: string;
  supplier_code: number | null;
  supplier_role: string | null;
  /** Hebrew, as on the screen ("יבוא" / "מקומי"); null when not classified. */
  origin: string | null;
  invoice_count: number;
  line_count: number;
  /** The spend as the screen writes it ("12,867.50 ₪ · 2,689.50 $"), for the answer's prose (not a table column). */
  spend_text: string;
  [amountKey: `amount_${string}`]: number | null;
};

const CURRENCY_KEY: Record<string, string> = { ILS: "amount_ils", USD: "amount_usd", EUR: "amount_eur", GBP: "amount_gbp" };
/** The amount column of a currency ("amount_unknown" when BINA left it blank). */
export const supplierAmountKey = (currency: string | null | undefined) => {
  const code = String(currency ?? "").trim().toUpperCase();
  if (code === "NIS" || code === "₪") return "amount_ils";
  return CURRENCY_KEY[code] ?? (/^[A-Z]{3}$/.test(code) ? `amount_${code.toLowerCase()}` : "amount_unknown");
};

const ORIGIN_HE: Record<string, string> = { local: "מקומי", import: "יבוא" };
const round2 = (value: number) => Math.round(value * 100) / 100;

export function mergeSupplierSpend(rows: ServerSupplierRow[], lines: ProcurementLine[] | null): SupplierSpendRow[] {
  const groups = new Map<string, ServerSupplierRow[]>();
  for (const row of rows) {
    const key = String(row.supplier_code ?? row.supplier_name ?? "");
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const linesBySupplier = new Map<string, ProcurementLine[]>();
  for (const line of lines ?? []) {
    const key = String(line.supplier_code ?? "");
    linesBySupplier.set(key, [...(linesBySupplier.get(key) ?? []), line]);
  }
  const keys = [...new Set(rows.map((row) => supplierAmountKey(row.currency)))];
  const out = [...groups.values()].map((group) => {
    const first = group[0];
    const supplierLines = lines ? linesBySupplier.get(String(first.supplier_code ?? "")) : undefined;
    const row: SupplierSpendRow = {
      supplier_name: first.supplier_name ?? String(first.supplier_code ?? "—"),
      supplier_code: first.supplier_code,
      supplier_role: first.supplier_role,
      origin: ORIGIN_HE[String(first.origin_region ?? "")] ?? null,
      // Distinct invoices from the lines when they are all loaded; else the largest per-currency count (an invoice
      // with ₪ and $ lines is one invoice, so the per-currency counts are never added).
      invoice_count: supplierLines?.length ? invoiceCount(supplierLines) : Math.max(0, ...group.map((part) => part.invoice_count ?? 0)),
      line_count: group.reduce((sum, part) => sum + (part.line_count ?? 0), 0),
      spend_text: "",
    };
    for (const key of keys) row[key as `amount_${string}`] = null;
    for (const part of group) {
      if (part.line_amount === null || part.line_amount === undefined) continue;
      const key = supplierAmountKey(part.currency) as `amount_${string}`;
      row[key] = round2((row[key] ?? 0) + Number(part.line_amount));
    }
    row.spend_text = spendText(group);
    return row;
  });
  return out.sort((a, b) => (b.amount_ils ?? -1) - (a.amount_ils ?? -1) || a.supplier_name.localeCompare(b.supplier_name, "he"));
}

const KNOWN = new Set(["ILS", "USD", "EUR", "GBP"]);
/** "68,127.50 ₪ · 2,689.50 $": one amount per currency, to the agora, ₪ first; never added across currencies. */
export function spendText(rows: Array<Pick<ServerSupplierRow, "currency" | "line_amount">>) {
  const totals = new Map<string, number>();
  for (const row of rows) {
    if (row.line_amount === null || row.line_amount === undefined) continue;
    const code = String(row.currency ?? "").toUpperCase();
    totals.set(code, (totals.get(code) ?? 0) + Number(row.line_amount));
  }
  return [...totals.entries()]
    .sort(([a], [b]) => (a === "ILS" ? -1 : b === "ILS" ? 1 : a.localeCompare(b)))
    .map(([code, amount]) => (KNOWN.has(code) ? money2(round2(amount), code) : `${money2(round2(amount)).replace(/\s*₪$/, "")} (ללא מטבע)`))
    .join(" · ");
}

/** The lines behind the summary (same range, search and supplier), or null when they are truncated or unavailable. */
export async function supplierSpendLines(input: { from: string; to: string; search: string; supplierCode?: number }): Promise<ProcurementLine[] | null> {
  try {
    const result = await fetchProcurementInvoiceLines({
      from: input.from,
      to: input.to,
      searchTerms: input.search ? [input.search] : undefined,
      supplierCode: input.supplierCode,
      rowLimit: PROCUREMENT_LINES_EXPORT_LIMIT,
    });
    return result.truncated ? null : (result.lines as ProcurementLine[]);
  } catch {
    return null;
  }
}
