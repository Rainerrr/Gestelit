import { z } from "zod";
import {
  getPortalSessionUser,
  assertSameOrigin,
} from "@/lib/auth/portal-session";
import { createServiceSupabase } from "@/lib/supabase/client";
import {
  appOrigin,
  emailReady,
  endpoint,
  pushKey,
  subscription,
} from "@/lib/automations/transport";
import { readBriefing } from "@/lib/automations/dispatch";
import { renderBriefing } from "@/lib/automations/briefing";
import { WALL_TIME } from "@/lib/automations/schedule";

export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
const denied = () => json({ error: "FORBIDDEN" }, 403);
const unavailable = () => json({ error: "AUTOMATIONS_UNAVAILABLE" }, 503);

export async function GET(req: Request) {
  try {
    const user = await getPortalSessionUser();
    if (!user) return denied();
    const db = createServiceSupabase();
    if (new URL(req.url).searchParams.has("preview")) {
      const report = await readBriefing(db, user.id);
      if (!report || report.actor.role !== user.portal_role) return denied();
      return json({ html: renderBriefing(report, appOrigin()).html });
    }
    const [prefs, receipt] = await Promise.all([
      db
        .from("portal_briefings")
        .select("email_enabled,local_time")
        .eq("user_id", user.id)
        .maybeSingle(),
      db
        .from("portal_deliveries")
        .select("state,updated_at")
        .eq("kind", "email")
        .eq("user_id", user.id)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
    if (prefs.error || receipt.error) return unavailable();
    const ready = ["enabled", "cron"].includes(
      process.env.GESTELIT_AUTOMATIONS ?? "",
    );
    return json({
      enabled: prefs.data?.email_enabled ?? false,
      time: prefs.data?.local_time.slice(0, 5) ?? "09:00",
      emailReady: ready && emailReady(),
      publicKey: ready ? pushKey() : null,
      last: receipt.data,
    });
  } catch {
    return unavailable();
  }
}
const input = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("schedule"),
    time: z.string().regex(WALL_TIME),
    enabled: z.boolean(),
  }),
  z.strictObject({ action: z.literal("subscribe"), subscription }),
  z.strictObject({ action: z.literal("status"), endpoint }),
  z.strictObject({ action: z.literal("unsubscribe"), endpoint }),
]);
export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
  } catch {
    return denied();
  }
  if (req.headers.get("content-type")?.split(";")[0] !== "application/json")
    return denied();
  const parsed = input.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "BAD_INPUT" }, 400);
  try {
    const user = await getPortalSessionUser();
    if (!user) return denied();
    const db = createServiceSupabase(),
      data = parsed.data;
    if (data.action === "status" || data.action === "unsubscribe") {
      const table = db.from("portal_push_devices");
      const result = await (
        data.action === "status" ? table.select("id") : table.delete()
      )
        .eq("user_id", user.id)
        .eq("endpoint", data.endpoint);
      if (result.error) return unavailable();
      return json({ registered: !!result.data?.length });
    }
    if (data.action === "subscribe" || data.enabled) {
      const actor = await db
        .rpc("get_briefing_actor", { p_user: user.id })
        .maybeSingle();
      if (actor.error) return unavailable();
      if (!actor.data) return denied();
    }
    if (data.action === "subscribe") {
      if (!pushKey()) return unavailable();
      const saved = await db
        .from("portal_push_devices")
        .upsert(
          {
            ...data.subscription,
            user_id: user.id,
            registered_at: new Date().toISOString(),
          },
          { onConflict: "endpoint" },
        );
      return saved.error ? unavailable() : json({ registered: true });
    }
    const saved = await db
      .from("portal_briefings")
      .upsert({
        user_id: user.id,
        local_time: data.time,
        email_enabled: data.enabled,
        changed_at: new Date().toISOString(),
      });
    return saved.error ? unavailable() : json({ saved: true });
  } catch {
    return unavailable();
  }
}
