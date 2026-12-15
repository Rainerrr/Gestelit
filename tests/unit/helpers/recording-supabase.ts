/**
 * Recording stand-in for createServiceSupabase(): every from() query records its builder calls, and a
 * per-table handler decides the result from those calls. rpc() calls go to per-function handlers; an
 * unknown function answers like PostgREST does for a missing one (PGRST202).
 * Use inside vi.mock("@/lib/supabase/client", () => ({ createServiceSupabase: () => recordingClient(state) })).
 */
export type Call = [string, ...unknown[]];
export type QueryResult = { data: unknown; count?: number | null; error?: { message: string; code?: string } | null };
export type RecordingState = {
  queries: Array<{ table: string; calls: Call[] }>;
  rpcs: Array<{ fn: string; args: Record<string, unknown> }>;
  tables: Record<string, (calls: Call[]) => QueryResult>;
  rpc: Record<string, (args: Record<string, unknown>) => QueryResult>;
};

export function createRecordingState(): RecordingState {
  return { queries: [], rpcs: [], tables: {}, rpc: {} };
}

/** Rows of `rows` inside the query's last .range(from, to) call (all rows when there is none). */
export function rangeOf<T>(calls: Call[], rows: T[]): T[] {
  const range = [...calls].reverse().find((call) => call[0] === "range");
  return range ? rows.slice(Number(range[1]), Number(range[2]) + 1) : rows;
}

const METHODS = [
  "select", "eq", "neq", "or", "in", "order", "range", "limit", "gte", "lte", "lt", "gt", "not", "ilike", "is",
  "update", "insert", "upsert", "abortSignal",
];

export function recordingClient(state: RecordingState) {
  return {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      state.rpcs.push({ fn, args });
      const handler = state.rpc[fn];
      if (!handler) return { data: null, error: { code: "PGRST202", message: `Could not find the function public.${fn}` } };
      const value = handler(args);
      return { data: value.data, error: value.error ?? null };
    },
    from: (table: string) => {
      const entry = { table, calls: [] as Call[] };
      state.queries.push(entry);
      const result = () => {
        const handler = state.tables[table];
        const value = handler ? handler(entry.calls) : { data: [] };
        const count = value.count !== undefined ? value.count : Array.isArray(value.data) ? value.data.length : null;
        return { data: value.data, count, error: value.error ?? null };
      };
      const query: Record<string, unknown> = {
        then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => {
          try {
            return Promise.resolve(resolve(result()));
          } catch (error) {
            return reject ? Promise.resolve(reject(error)) : Promise.reject(error);
          }
        },
        maybeSingle: async () => {
          const value = result();
          return { ...value, data: Array.isArray(value.data) ? value.data[0] ?? null : value.data };
        },
        single: async () => {
          const value = result();
          return { ...value, data: Array.isArray(value.data) ? value.data[0] ?? null : value.data };
        },
      };
      for (const method of METHODS) {
        query[method] = (...args: unknown[]) => { entry.calls.push([method, ...args]); return query; };
      }
      return query;
    },
  };
}
