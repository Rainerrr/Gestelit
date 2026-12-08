export type NormalizedLandedCostFile = {
  file: Record<string, unknown> & { reference: string };
  lines: Array<Record<string, unknown>>;
  rows: number[];
};
export function mapHeaders(headers: unknown[]): { map: Record<string, number>; unknown: string[] };
export function parseNumber(value: unknown): number | null;
export function parseCurrency(value: unknown, fallback?: string | null): string | null;
export function parseKind(value: unknown): string | null;
export function parseDate(value: unknown): string | null | undefined;
export function normalizeLandedCostRows(rows: unknown[][]): {
  files: NormalizedLandedCostFile[];
  errors: Array<{ row: number; reason: string }>;
  unknownColumns: string[];
};
