import { createServiceSupabase } from "@/lib/supabase/client";
import type { Item } from "./items";
import type { TopicKey } from "./content";
import { actorSchema, briefingSchema } from "./briefing";
import { emailReady, pushKey, sendBriefing, pushAlert } from "./transport";

type Db = ReturnType<typeof createServiceSupabase>;
type Delivery = {
  token: string;
  user_id: string;
  kind: "priority" | "alert" | "email";
  source_id: string | null;
  day: string;
  device_id: string | null;
  attempts: number;
  lease: string;
};

export async function readBriefing(
  db: Db,
  userId: string,
  topics?: TopicKey[],
  items?: Item[],
) {
  const { data, error } = await db.rpc("get_daily_briefing", {
    p_user: userId,
    ...(items ? { p_items: items } : {}),
    ...(topics ? { p_topics: topics } : {}),
  });
  if (error) throw Error("BRIEFING_UNAVAILABLE");
  if (!data) return null;
  const report = briefingSchema.parse(data);
  if (report.actor.id !== userId) throw Error("BRIEFING_MISMATCH");
  return report;
}
async function deliver(db: Db, row: Delivery): Promise<"accepted" | "skipped"> {
  const id = row.user_id;
  const report = row.kind === "alert" ? null : await readBriefing(db, id);
  if (row.kind !== "alert" && report?.day !== row.day) return "skipped";
  if (row.kind === "priority" && !report?.tasks.length) return "skipped";
  // Recheck consent and access after preparing the data, including on every retry.
  const { data, error } = await db
    .rpc("get_briefing_actor", { p_user: id })
    .maybeSingle();
  if (error) throw Error("USER_LOOKUP");
  if (!data) return "skipped";
  const actor = actorSchema.parse(data);
  if (
    actor.id !== id ||
    (report &&
      (actor.role !== report.actor.role || actor.email !== report.actor.email))
  )
    return "skipped";
  if (row.kind === "email") {
    const pref = await db
      .from("portal_briefings")
      .select("email_enabled")
      .eq("user_id", id)
      .maybeSingle();
    if (pref.error) throw Error("PREFERENCE_LOOKUP");
    if (!report || !pref.data?.email_enabled) return "skipped";
    await sendBriefing(report, row.token);
    return "accepted";
  }
  if (row.kind === "alert") {
    if (actor.role === "purchasing") return "skipped";
    const open =
      actor.role === "sales"
        ? db
            .from("sales_notifications")
            .select("id")
            .eq("sales_user_id", id)
            .is("read_at", null)
            .is("resolved_at", null)
        : db
            .from("notifications")
            .select("id")
            .eq("is_read", false)
            .eq("is_dismissed", false);
    const alert = await open.eq("id", row.source_id).maybeSingle();
    if (alert.error) throw Error("ALERT_LOOKUP");
    if (!alert.data) return "skipped";
  }
  const device = await db
    .from("portal_push_devices")
    .select("endpoint,keys")
    .eq("id", row.device_id)
    .eq("user_id", id)
    .maybeSingle();
  if (device.error) throw Error("DEVICE_LOOKUP");
  if (!device.data) return "skipped";
  const path =
    row.kind === "priority"
      ? "/account/automations?preview=1"
      : actor.role === "sales"
        ? "/sales"
        : "/alerts";
  const result = await pushAlert(device.data, row.kind, path);
  if (result === "expired") {
    const removed = await db
      .from("portal_push_devices")
      .delete()
      .eq("id", row.device_id)
      .eq("user_id", id);
    if (removed.error) throw Error("CLEANUP_FAILED");
    return "skipped";
  }
  return result;
}

export async function dispatch(db = createServiceSupabase()) {
  const p_email = emailReady(),
    p_push = !!pushKey();
  const counts = { accepted: 0, skipped: 0, pending: 0, failed: 0 };
  if (!p_email && !p_push) return counts;
  const { data, error } = await db.rpc("claim_portal_deliveries", {
    p_email,
    p_push,
  });
  if (error) throw Error("DELIVERY_CLAIM_FAILED");
  for (const row of data as Delivery[]) {
    let state: keyof typeof counts;
    try {
      state = await deliver(db, row);
    } catch {
      state = row.attempts >= 4 ? "failed" : "pending";
    }
    const receipt = await db
      .from("portal_deliveries")
      .update({
        state,
        lease: null,
        updated_at: new Date().toISOString(),
        available_at: new Date(
          Date.now() + 60000 * 2 ** (row.attempts - 1),
        ).toISOString(),
      })
      .eq("token", row.token)
      .eq("lease", row.lease)
      .eq("state", "pending");
    if (receipt.error) throw Error("RECEIPT_FAILED");
    counts[state]++;
    // Respect the sender's rate limit even when a team schedules the same minute.
    if (row.kind === "email" && state === "accepted" && data.length > 1)
      await new Promise((resolve) => setTimeout(resolve, 550));
  }
  return counts;
}

// Render's long-lived Node process. The database lease also protects overlapping deploys.
export function startDispatcher() {
  let running = false;
  async function tick() {
    if (running) return;
    running = true;
    try {
      for (let i = 0; i < 6; i++) {
        const counts = await dispatch();
        if (counts.pending || counts.failed)
          console.warn("[automations] delivery failures", counts);
        if (Object.values(counts).reduce((a, b) => a + b, 0) < 10) break;
      }
    } catch {
      console.error("[automations] dispatcher unavailable");
    } finally {
      running = false;
    }
  }
  void tick();
  setInterval(tick, 30000).unref();
}
