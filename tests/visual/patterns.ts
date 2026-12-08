// Plain patterns shared by the Playwright helpers and their unit tests (no Playwright import).

/** Technical names that must never reach user-facing copy (plan section 5 objective checks). */
export const TECHNICAL_NAME_PATTERN =
  /\b(?:mart|bina|stg|rpc)_[a-z0-9_]*|\bget_[a-z_]+\b|\bundefined\b|\bNaN\b/g;

export function technicalNamesIn(text: string): string[] {
  return Array.from(text.matchAll(TECHNICAL_NAME_PATTERN), (m) => m[0]);
}
