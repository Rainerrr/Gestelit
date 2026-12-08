// Agreed manufacturing reporting boundary. Historical AI queries remain unrestricted.
//
// This is the ONE place the date lives in application code. Every screen, API default and
// Hebrew sentence derives from it. Changing the year (open client question Q5) means changing
// BINA_OPERATIONAL_START here plus a new migration for the SQL literals listed below, which
// cannot import a TypeScript constant:
//   supabase/migrations/20261123211500_operational_manufacturing_scope.sql:27  (selected_headers)
//   supabase/migrations/20261123211500_operational_manufacturing_scope.sql:481 (dashboard_scope label)
//   supabase/migrations/20261123211500_operational_manufacturing_scope.sql:482 (operational_start)
//   supabase/migrations/20261123211500_operational_manufacturing_scope.sql:544 (mart_bina_incoming_work_orders)
// tests/unit/operational-scope.test.ts fails if those literals and this constant disagree.
export const BINA_OPERATIONAL_START = "2024-11-01";

const HEBREW_MONTHS = [
  "ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני",
  "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר",
] as const;

const parts = (isoDate: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) throw new Error(`Invalid ISO date: ${isoDate}`);
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
};

/** "2024-11-01" → "1 בנובמבר 2024" */
export function hebrewDayLabel(isoDate: string): string {
  const { year, month, day } = parts(isoDate);
  return `${day} ב${HEBREW_MONTHS[month - 1]} ${year}`;
}

/** "2024-11-01" → "נובמבר 2024" */
export function hebrewMonthLabel(isoDate: string): string {
  const { year, month } = parts(isoDate);
  return `${HEBREW_MONTHS[month - 1]} ${year}`;
}

/** "1 בנובמבר 2024" */
export const BINA_OPERATIONAL_START_LABEL = hebrewDayLabel(BINA_OPERATIONAL_START);
/** "נובמבר 2024", for sentences such as "מאז נובמבר 2024". */
export const BINA_OPERATIONAL_START_MONTH_LABEL = hebrewMonthLabel(BINA_OPERATIONAL_START);
/** Israel-local midnight of the first operational day, as the SQL filters use it. */
export const BINA_OPERATIONAL_START_TIMESTAMP = `${BINA_OPERATIONAL_START}T00:00:00+02:00`;
