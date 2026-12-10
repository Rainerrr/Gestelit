import { hebrewDate } from "@/lib/format/hebrew";

/**
 * Deterministic checks applied to admin/purchasing AI answers after the model
 * returns (plan 0.5 / 3.1). The model is instructed to follow these rules; the
 * guards make the two most important ones hold even when it does not:
 *  1. a procurement answer opens with the date range actually queried;
 *  2. a purchasing-only answer that talks about "הזמנות" carries a warning, because no purchase-order data is
 *     synced (receipts and requests are not orders) — only when the QUESTION is about orders (admin spec §4.6:
 *     the guard is dropped when the question does not mention orders).
 */
// get_paper_analysis reads supplier-invoice lines too (its own 5-year default, stated in range.note).
// build_purchase_table (B5) returns the same supplier-invoice grain with its range.
export const PROCUREMENT_TOOL_NAMES = new Set(["get_procurement_analysis", "get_procurement_data_check", "get_paper_analysis", "build_purchase_table"]);

export type ProcurementRangeEvidence = { from: string; to: string; label: string; note: string };

/** Extracts the queried period from a procurement tool result, if present. */
export function procurementRangeFromResult(toolName: string, data: unknown): ProcurementRangeEvidence | null {
  if (!PROCUREMENT_TOOL_NAMES.has(toolName) || !data || typeof data !== "object") return null;
  const range = (data as { range?: Partial<ProcurementRangeEvidence> }).range;
  if (!range || typeof range.from !== "string" || typeof range.to !== "string" || typeof range.label !== "string") return null;
  return { from: range.from, to: range.to, label: range.label, note: typeof range.note === "string" ? range.note : "" };
}

function statesRange(opening: string, range: ProcurementRangeEvidence) {
  return [hebrewDate(range.from), range.from, hebrewDate(range.from, false)].some((token) => token && opening.includes(token));
}

export function ensureRangeOpening(answer: string, ranges: ProcurementRangeEvidence[]): string {
  const unique = ranges.filter((range, index) => ranges.findIndex((other) => other.from === range.from && other.to === range.to) === index);
  if (!unique.length) return answer;
  const opening = answer.slice(0, 300);
  if (unique.every((range) => statesRange(opening, range))) return answer;
  const line = unique.length === 1
    ? `**טווח הנתונים: ${unique[0].label}**${unique[0].note ? ` (${unique[0].note})` : ""}`
    : `**טווחי הנתונים: ${unique.map((range) => range.label).join("; ")}**`;
  return `${line}\n\n${answer}`;
}

export const PURCHASE_ORDER_WARNING = "התשובה מזכירה הזמנות, אבל נתוני הזמנות רכש עדיין אינם מסונכרנים מ-BINA. השורות שנבדקו הן בקשות רכש, תעודות קליטה או חשבוניות ספק, ואינן הזמנות.";

export function mentionsOrders(answer: string) {
  return /הזמנ(?:ה|ות)(?!\s+עבודה)/.test(answer);
}

export function applyProcurementAnswerGuards<T extends { answer: string; couldNotVerify: string[] }>(
  normalized: T,
  evidence: { ranges: ProcurementRangeEvidence[]; toolNames: string[]; purchasingOnly: boolean; question?: string },
): T {
  let next = normalized;
  if (evidence.ranges.length) next = { ...next, answer: ensureRangeOpening(next.answer, evidence.ranges) };
  // purchasingOnly = every executed tool read a purchasing grain (requests, receipts, invoices).
  const asked = evidence.question === undefined || mentionsOrders(evidence.question);
  if (asked && evidence.purchasingOnly && evidence.toolNames.length && mentionsOrders(next.answer) && !next.couldNotVerify.includes(PURCHASE_ORDER_WARNING))
    next = { ...next, couldNotVerify: [...next.couldNotVerify, PURCHASE_ORDER_WARNING] };
  return next;
}
