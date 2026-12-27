import { createServiceSupabase } from "@/lib/supabase/client";
import type { SalesActivityInput } from "./sales-log";

const WINDOW = 10 * 60_000;
export type SimilarActivity = {
  id: string;
  eventAt: string;
  type: string;
  author: string;
  customer: string;
  preview: string;
  followUp: string | null;
};
export class SimilarActivityError extends Error {
  constructor(readonly previous: SimilarActivity) { super("SALES_SIMILAR_ACTIVITY"); }
}

// One Render process serves sales. Serialize only the same customer + event type
// so two overlapping submissions cannot both finish the check before either insert.
const pending = new Map<string, Promise<void>>();

export async function withActivityWarning<T>(
  input: SalesActivityInput, actor: string,
  options: { team?: boolean; confirmedId?: string | null; resolvesActivityId?: string | null },
  save: () => Promise<T>,
): Promise<T> {
  const key = JSON.stringify([input.customer_code, input.local_client_id, input.event_type]);
  const earlier = pending.get(key);
  let release!: () => void;
  const ticket = new Promise<void>((done) => { release = done; });
  pending.set(key, ticket);
  try {
    await earlier;
    const time = Date.parse(input.event_at!);
    let query = createServiceSupabase().from("sales_activity_logs")
      .select("id,event_at,event_type,salesperson,raw_note,next_action_date")
      .eq("event_type", input.event_type)
      .gte("event_at", new Date(time - WINDOW).toISOString())
      .lte("event_at", new Date(time + WINDOW).toISOString());
    query = input.local_client_id
      ? query.eq("local_client_id", input.local_client_id)
      : query.eq("customer_code", input.customer_code);
    if (!options.team) query = query.eq("sales_user_id", actor);
    if (options.resolvesActivityId) query = query.neq("id", options.resolvesActivityId);
    if (input.event_type === "follow_up") {
      query = input.next_action_date ? query.eq("next_action_date", input.next_action_date)
        : query.is("next_action_date", null);
    }
    const { data, error } = await query.order("created_at", { ascending: false })
      .order("id", { ascending: false }).limit(1).maybeSingle();
    if (error) throw new Error("SALES_SIMILAR_LOOKUP_FAILED");
    if (data && data.id !== options.confirmedId) {
      throw new SimilarActivityError({
        id: data.id, eventAt: data.event_at, type: data.event_type,
        author: data.salesperson, customer: input.customer_name,
        preview: (data.raw_note ?? "").slice(0, 240), followUp: data.next_action_date,
      });
    }
    return await save();
  } finally {
    release();
    if (pending.get(key) === ticket) pending.delete(key);
  }
}
