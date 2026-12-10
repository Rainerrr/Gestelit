/**
 * A table attached to an AI answer (B5 / A5, admin spec §4.6). Client-safe: no server imports.
 * previewRows are the first rows of the server's own query result (at most 50); downloadUrl re-runs the stored
 * spec on the server and returns the full XLSX. Rows never pass through model text.
 */

/** Column types follow the xlsx contract (§3.7); "number" is the legacy alias of "decimal". */
export type AiTableColumnType =
  | "text" | "id" | "integer" | "decimal" | "money" | "unit_price" | "percent" | "hours" | "date" | "datetime"
  | "number";

export type AiTableColumn = {
  key: string;
  label: string;
  type?: AiTableColumnType;
  /** Derived from item text by documented rules, not a BINA field. */
  derived?: boolean;
  /** Included in the totals row (numeric, one unit / currency only). */
  sum?: boolean;
  /** money / unit_price column currency (ISO), when the whole column has one. */
  currency?: string;
  /** The column is always in `currency`, whatever the row's own currency column says (landed cost in ₪). */
  fixedCurrency?: boolean;
};
export type AiTableCell = string | number | null;
export type AiTableArtifact = {
  id: string;
  title: string;
  columns: AiTableColumn[];
  previewRows: Array<Record<string, AiTableCell>>;
  totalRows: number;
  /** True when the source capped the rows (the sheet says so). */
  truncated?: boolean;
  note?: string;
  downloadUrl: string;
  /** Legacy (24h links). Tables no longer expire for their owner; new artifacts omit it. */
  expiresAt?: string;
  /** The registry kind (§4.6), e.g. "open_debts". */
  kind?: string;
  /** Server-computed totals per column key over ALL rows (sum columns only); null = not summable. */
  totals?: Record<string, AiTableCell> | null;
  /** Currency of the money columns when single; omitted = ILS. */
  currency?: string;
  /** ≤3 follow-up chip texts from the kind's template. */
  followups?: string[];
  /** When the rows were read (ISO). */
  generatedAt?: string;
  /** The Hebrew file name the download sends (§3.7), shown on the Excel card before the download. */
  filename?: string;
};

export const AI_TABLE_PREVIEW_ROWS = 50;
/** Most rows a generic AI table reads (chat with a table request, the download and the table page). */
export const AI_TABLE_MAX_ROWS = 500;
