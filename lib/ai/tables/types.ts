/**
 * A table attached to an AI answer (B5 / A5). Client-safe: no server imports.
 * previewRows are the first rows of the server's own query result (at most 50);
 * downloadUrl re-runs the stored spec on the server and returns the full XLSX.
 */
export type AiTableColumn = {
  key: string;
  label: string;
  type?: "text" | "number" | "date";
  /** Derived from item text by documented rules, not a BINA field. */
  derived?: boolean;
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
  expiresAt?: string;
};

export const AI_TABLE_PREVIEW_ROWS = 50;
