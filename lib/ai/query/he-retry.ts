import { isLatinOnlyQuery, qwertyToHebrew } from "@/lib/search/hebrew";

type PlanFilter = { column: string; op: string; value?: string | number | boolean };
type PlanWithFilters = { filters?: PlanFilter[] };

export type HebrewSearchRetry = "normalized" | "keyboard_layout";

const isTextContains = (filter: PlanFilter) => filter.op === "contains" && typeof filter.value === "string" && filter.value.trim() !== "";

/**
 * Fallback plans for a query whose "contains" filters (customer, supplier or item names the AI resolved from the
 * question) matched nothing: first the Hebrew-tolerant operator "he_contains" (full/defective spelling, final
 * letters, punctuation; SQL public.he_search_key), then, for Latin-only values, the same with the value read
 * through the Hebrew keyboard ("vcnv" → "הבמה"). The original plan always runs first and wins when it matches,
 * so exact matches and their totals never change. The model never sends "he_contains" itself.
 */
export function hebrewRetryPlans<P extends PlanWithFilters>(plan: P): Array<{ plan: P; retry: HebrewSearchRetry }> {
  const filters = plan.filters ?? [];
  if (!filters.some(isTextContains)) return [];
  const normalized = filters.map((filter) => (isTextContains(filter) ? { ...filter, op: "he_contains" } : filter));
  const out: Array<{ plan: P; retry: HebrewSearchRetry }> = [{ plan: { ...plan, filters: normalized }, retry: "normalized" }];
  if (filters.some((filter) => isTextContains(filter) && isLatinOnlyQuery(String(filter.value)))) {
    const layout = filters.map((filter) =>
      isTextContains(filter)
        ? { ...filter, op: "he_contains", value: isLatinOnlyQuery(String(filter.value)) ? qwertyToHebrew(String(filter.value)) : filter.value }
        : filter,
    );
    out.push({ plan: { ...plan, filters: layout }, retry: "keyboard_layout" });
  }
  return out;
}

/** True when a query result matched no source row (scannedRows 0, or no rows when the count is missing). */
export function matchedNothing(result: unknown): boolean {
  if (!result || typeof result !== "object") return false;
  const record = result as { scannedRows?: unknown; rows?: unknown };
  if (typeof record.scannedRows === "number") return record.scannedRows === 0;
  return Array.isArray(record.rows) && record.rows.length === 0;
}

/**
 * Runs a validated plan, then the Hebrew-tolerant fallbacks while nothing matched. The returned result carries
 * hebrewSearch = "normalized" | "keyboard_layout" and the plan that matched when a fallback was used.
 */
export async function runWithHebrewRetry<P extends PlanWithFilters, R>(
  plan: P,
  run: (plan: P) => Promise<R>,
): Promise<{ result: R; plan: P; retry: HebrewSearchRetry | null }> {
  const first = await run(plan);
  if (!matchedNothing(first)) return { result: first, plan, retry: null };
  for (const candidate of hebrewRetryPlans(plan)) {
    const result = await run(candidate.plan);
    if (!matchedNothing(result)) return { result, plan: candidate.plan, retry: candidate.retry };
  }
  return { result: first, plan, retry: null };
}
