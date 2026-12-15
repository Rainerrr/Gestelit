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
  "update", "insert", "upsert",
];

/**
 * Read functions that return exactly the rows of a view for one key (perf, Dec 2026): without an rpc handler they are
 * answered by that view's table handler, as if the view had been filtered by the key.
 */
export const VIEW_RPCS: Record<string, { view: string; calls: (args: Record<string, unknown>) => Call[] }> = {
  get_sales_client_profile: { view: "mart_sales_client_profile", calls: (args) => [["eq", "client_ref", args.p_client_ref]] },
  get_sales_client_activities: { view: "mart_sales_activity_scoped", calls: (args) => [["eq", "client_ref", args.p_client_ref]] },
  get_sales_touch_labels: { view: "mart_sales_touch_sequence", calls: (args) => [["in", "activity_id", args.p_ids]] },
};

export function recordingClient(state: RecordingState) {
  const from = (table: string, initial: Call[] = []) => {
      const entry = { table, calls: [...initial] as Call[] };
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
  };
  return {
    rpc: (fn: string, args: Record<string, unknown>) => {
      state.rpcs.push({ fn, args });
      const handler = state.rpc[fn];
      const view = VIEW_RPCS[fn];
      if (!handler && view) return from(view.view, view.calls(args));
      const answer = () => {
        if (!handler) return { data: null, error: { code: "PGRST202", message: `Could not find the function public.${fn}` } };
        const value = handler(args);
        return { data: value.data, error: value.error ?? null };
      };
      // Awaitable directly, and chainable like PostgREST's builder (select / filters / maybeSingle).
      const query: Record<string, unknown> = {
        then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
          Promise.resolve(answer()).then(resolve, reject),
        maybeSingle: async () => {
          const value = answer();
          return { ...value, data: Array.isArray(value.data) ? value.data[0] ?? null : value.data };
        },
      };
      for (const method of METHODS) query[method] = () => query;
      return query;
    },
    from: (table: string) => from(table),
  };
}
