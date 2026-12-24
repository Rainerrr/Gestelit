import { z } from "zod";
import {
  assertSameOrigin,
  getPortalSessionUser,
} from "@/lib/auth/portal-session";
import { checkInMemoryRateLimit } from "@/lib/ai/rate-limit";
import { createServiceSupabase } from "@/lib/supabase/client";
import { previewToken, verifyPreview } from "@/lib/automations/approval";
import { renderBriefing } from "@/lib/automations/briefing";
import { defaultContent } from "@/lib/automations/content";
import { readBriefing } from "@/lib/automations/dispatch";
import { allowedItems, itemsFor, contentFor } from "@/lib/automations/items";
import { planReport, planSchema } from "@/lib/automations/plan";
import { appOrigin, emailReady } from "@/lib/automations/transport";

const token = z.string().min(1).max(3000);
const input = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("preview"),
    prompt: z.string().trim().min(1).max(1600),
    previous: token.optional(),
  }),
  z.strictObject({ action: z.literal("approve"), token }),
]);
const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
const fail = (error: string, status = 400) => json({ error }, status);

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
  } catch {
    return fail("FORBIDDEN", 403);
  }
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
    return fail("BAD_INPUT");
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("BAD_INPUT");
  try {
    const user = await getPortalSessionUser();
    if (!user) return fail("FORBIDDEN", 403);
    const data = parsed.data,
      db = createServiceSupabase();
    const actor = await db
      .rpc("get_briefing_actor", { p_user: user.id })
      .maybeSingle();
    if (actor.error) throw Error("UNAVAILABLE");
    const live = actor.data as { role: string; email: string } | null;
    if (!live || live.role !== user.portal_role || live.email !== user.email)
      return fail("FORBIDDEN", 403);
    if (user.portal_role === "sales") {
      const access = await db.rpc("sales_user_has_scope", {
        p_sales_user_id: user.id,
        p_scope_key: "sales_ai_query",
      });
      if (access.error || access.data !== true) return fail("FORBIDDEN", 403);
    }
    const ready =
      ["enabled", "cron"].includes(process.env.GESTELIT_AUTOMATIONS ?? "") &&
      emailReady();
    if (data.action === "approve") {
      const { plan, revision } = verifyPreview(user, data.token);
      const { topics, sections } = contentFor(plan.items);
      const saved = await db.rpc("approve_briefing", {
        p_user: user.id,
        p_version: user.session_version,
        p_role: user.portal_role,
        p_email: user.email,
        p_revision: revision,
        p_items: plan.items,
        p_time: plan.time,
        p_enabled: plan.enabled,
        p_topics: topics,
        p_sections: sections,
      });
      if (saved.error) throw Error("UNAVAILABLE");
      if (saved.data !== true) return fail("STALE_PREVIEW", 409);
      return json({ saved: true, ready });
    }
    if (!checkInMemoryRateLimit("briefing:" + user.id).allowed)
      return fail("RATE_LIMITED", 429);
    const prefs = await db
      .from("portal_briefings")
      .select(
        "email_enabled,local_time,topics,sections,report_items,changed_at",
      )
      .eq("user_id", user.id)
      .maybeSingle();
    if (prefs.error) throw Error("UNAVAILABLE");
    const row = prefs.data,
      revision = row?.changed_at ?? null;
    const previous = data.previous ? verifyPreview(user, data.previous) : null;
    if (previous && previous.revision !== revision)
      return fail("STALE_PREVIEW", 409);
    const defaults = defaultContent(user.portal_role);
    const current =
      previous?.plan ??
      planSchema.parse({
        time: row?.local_time.slice(0, 5) ?? "09:00",
        enabled: row?.email_enabled ?? false,
        items:
          row?.report_items ??
          itemsFor({
            sections: row?.sections ?? defaults.sections,
            topics:
              user.portal_role === "admin"
                ? (row?.topics ?? defaults.topics)
                : defaults.topics,
          }),
      });
    if (
      current.items.some((id) => !allowedItems(user.portal_role).includes(id))
    )
      return fail("FORBIDDEN", 403);
    const plan = await planReport(
      data.prompt,
      current,
      user.portal_role,
      request.signal,
    );
    const content = contentFor(plan.items);
    const report = await readBriefing(db, user.id, content.topics, plan.items);
    if (
      !report ||
      report.actor.role !== user.portal_role ||
      report.actor.email !== user.email
    )
      return fail("FORBIDDEN", 403);
    const { html } = renderBriefing(
      { ...report, sections: content.sections },
      appOrigin(),
    );
    return json({
      token: previewToken(user, plan, revision),
      plan,
      email: user.email,
      ready,
      html,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (message === "STALE_PREVIEW") return fail(message, 409);
    if (message === "OUT_OF_SCOPE") return fail(message, 403);
    if (message === "CLARIFY") return fail(message, 422);
    return fail("UNAVAILABLE", 503);
  }
}
