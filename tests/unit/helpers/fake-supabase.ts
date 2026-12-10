/**
 * Minimal in-memory stand-in for the Supabase query builder, enough for the sales
 * reminder code paths: select / update / upsert with eq, in, is, not-is, lt, lte, gte.
 * Unique constraints are declared per table so ON CONFLICT DO NOTHING can be checked.
 */
type Row = Record<string, unknown>;
type Filter = (row: Row) => boolean;

export function createFakeSupabase(seed: Record<string, Row[]>, unique: Record<string, string[]> = {}) {
  const tables: Record<string, Row[]> = Object.fromEntries(Object.entries(seed).map(([name, rows]) => [name, rows.map((row) => ({ ...row }))]));
  let nextId = 1;

  const from = (table: string) => {
    tables[table] ??= [];
    const filters: Filter[] = [];
    let mode: "select" | "update" | "upsert" = "select";
    let patch: Row = {};
    let upsertRows: Row[] = [];
    let ignoreDuplicates = false;
    let limit = Infinity;
    const builder: Record<string, unknown> = {};
    const chain = (fn: () => void) => (...args: unknown[]) => { void args; fn(); return builder; };
    Object.assign(builder, {
      select: () => builder,
      order: () => builder,
      limit: (n: number) => { limit = n; return builder; },
      eq: (column: string, value: unknown) => { filters.push((row) => row[column] === value); return builder; },
      in: (column: string, values: unknown[]) => { filters.push((row) => values.includes(row[column])); return builder; },
      is: (column: string, value: unknown) => { filters.push((row) => (row[column] ?? null) === value); return builder; },
      not: (column: string, op: string, value: unknown) => {
        if (op !== "is") throw new Error(`unsupported not.${op}`);
        filters.push((row) => (row[column] ?? null) !== value);
        return builder;
      },
      lt: (column: string, value: string) => { filters.push((row) => row[column] != null && String(row[column]) < value); return builder; },
      lte: (column: string, value: string) => { filters.push((row) => row[column] != null && String(row[column]) <= value); return builder; },
      gte: (column: string, value: string) => { filters.push((row) => row[column] != null && String(row[column]) >= value); return builder; },
      update: (value: Row) => { mode = "update"; patch = value; return builder; },
      upsert: (rows: Row[], options: { ignoreDuplicates?: boolean } = {}) => {
        mode = "upsert"; upsertRows = rows; ignoreDuplicates = Boolean(options.ignoreDuplicates); return builder;
      },
      abortSignal: chain(() => {}),
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => {
        try {
          return Promise.resolve(resolve(run()));
        } catch (error) {
          return reject ? Promise.resolve(reject(error)) : Promise.reject(error);
        }
      },
    });
    const run = () => {
      const rows = tables[table];
      if (mode === "upsert") {
        const keys = unique[table] ?? [];
        const inserted: Row[] = [];
        for (const candidate of upsertRows) {
          const clash = keys.length > 0 && rows.some((row) => keys.every((key) => row[key] === candidate[key]));
          if (clash) {
            if (ignoreDuplicates) continue;
            return { data: null, error: { message: "duplicate key" } };
          }
          const row = { id: `id-${nextId++}`, read_at: null, resolved_at: null, ...candidate };
          rows.push(row);
          inserted.push(row);
        }
        return { data: inserted, error: null };
      }
      const matched = rows.filter((row) => filters.every((filter) => filter(row)));
      if (mode === "update") {
        for (const row of matched) Object.assign(row, patch);
        return { data: matched, error: null };
      }
      return { data: matched.slice(0, limit), error: null, count: matched.length };
    };
    return builder;
  };
  return { client: { from }, tables };
}
