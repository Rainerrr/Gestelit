import { NextResponse } from "next/server";
import { requireAdminPassword } from "@/lib/auth/permissions";
import { assertSameOrigin } from "@/lib/auth/portal-session";
import { aiErrorResponse } from "@/lib/ai/http";
import { createServiceSupabase } from "@/lib/supabase/client";
import { isTableExportId, loadTableExport } from "@/lib/ai/tables/store";
import { ownedDomain, parseOwnedDomain, SAVED_NAME_MAX, SAVED_PROMPT_MAX } from "@/lib/ai/saved-reports";

export const dynamic = "force-dynamic";

/**
 * ✦ שאלו › שמורים (admin spec §4.9, decision Q6).
 * GET: the shared seed questions for the role, then the caller's own saved questions and reports.
 * POST { name, prompt?, tableId? }: saves for the caller only. A report keeps the id of an AI table the caller
 *   owns, so it re-runs without the model (the table page re-runs the stored spec).
 * DELETE ?id=: removes one of the caller's own rows; seeds and other users' rows are never touched.
 * Ownership is encoded in `domain` ("user:{id}" / "user:{id}:table:{tableId}"; lib/ai/saved-reports.ts) because the
 * table has no owner column and migrations are frozen for this release.
 */
const SEED_DOMAINS_PURCHASING = ["purchasing", "procurement"];

export async function GET(request: Request) {
  try {
    const { user } = await requireAdminPassword(request, { allowQueryPassword: false });
    const supabase = createServiceSupabase();
    const [seeds, own] = await Promise.all([
      supabase
        .from("ai_saved_questions")
        .select("id,title_he,prompt_he,domain,sort_order")
        .eq("is_active", true)
        .not("domain", "like", "user:%")
        .order("sort_order", { ascending: true }),
      supabase
        .from("ai_saved_questions")
        .select("id,title_he,prompt_he,domain,created_at")
        .eq("is_active", true)
        .like("domain", `${ownedDomain(user.id)}%`)
        .order("created_at", { ascending: false })
        .limit(100),
    ]);
    if (seeds.error) throw new Error(seeds.error.message);
    if (own.error) throw new Error(own.error.message);
    const seedRows = (seeds.data ?? []).filter((row) => user.portal_role === "admin" || SEED_DOMAINS_PURCHASING.includes(row.domain));
    const ownRows = (own.data ?? []).flatMap((row) => {
      const parsed = parseOwnedDomain(row.domain);
      if (!parsed || parsed.ownerId !== user.id) return [];
      return [{ id: row.id, title_he: row.title_he, prompt_he: row.prompt_he, domain: "mine", owned: true, table_id: parsed.tableId, created_at: row.created_at }];
    });
    return NextResponse.json({ questions: [...ownRows, ...seedRows.map((row) => ({ ...row, owned: false, table_id: null }))] });
  } catch (error) {
    return aiErrorResponse(error, "AI_SAVED_QUESTIONS_FAILED");
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const { user } = await requireAdminPassword(request, { allowQueryPassword: false });
    const body = (await request.json().catch(() => null)) as { name?: unknown; prompt?: unknown; tableId?: unknown } | null;
    const name = typeof body?.name === "string" ? body.name.replace(/\s+/g, " ").trim().slice(0, SAVED_NAME_MAX) : "";
    const prompt = typeof body?.prompt === "string" ? body.prompt.trim().slice(0, SAVED_PROMPT_MAX) : "";
    const tableId = body?.tableId ?? null;
    if (!name) return NextResponse.json({ error: "NAME_REQUIRED" }, { status: 400 });
    if (tableId !== null && !isTableExportId(tableId)) return NextResponse.json({ error: "INVALID_TABLE_ID" }, { status: 400 });
    if (!tableId && !prompt) return NextResponse.json({ error: "PROMPT_REQUIRED" }, { status: 400 });
    // A report may only point at a table the caller owns.
    if (tableId) {
      const owned = await loadTableExport({ id: tableId as string, ownerUserId: user.id });
      if (owned.status !== "ok") return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    }
    const domain = ownedDomain(user.id, (tableId as string | null) ?? null);
    const supabase = createServiceSupabase();
    const { data, error } = await supabase
      .from("ai_saved_questions")
      .insert({ title_he: name, prompt_he: prompt || name, domain, sort_order: 0, is_active: true })
      .select("id,title_he,prompt_he,created_at")
      .single();
    if (error?.code === "23505") {
      // The same name and question were already saved: reactivate and return that row.
      const existing = await supabase
        .from("ai_saved_questions")
        .update({ is_active: true })
        .eq("domain", domain)
        .eq("title_he", name)
        .eq("prompt_he", prompt || name)
        .select("id,title_he,prompt_he,created_at")
        .maybeSingle();
      if (existing.error || !existing.data) throw new Error("AI_SAVED_QUESTION_SAVE_FAILED");
      return NextResponse.json({ question: { ...existing.data, owned: true, table_id: tableId } });
    }
    if (error || !data) throw new Error("AI_SAVED_QUESTION_SAVE_FAILED");
    return NextResponse.json({ question: { ...data, owned: true, table_id: tableId } }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message === "ORIGIN_FORBIDDEN") return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
    return aiErrorResponse(error, "AI_SAVED_QUESTION_SAVE_FAILED");
  }
}

export async function DELETE(request: Request) {
  try {
    assertSameOrigin(request);
    const { user } = await requireAdminPassword(request, { allowQueryPassword: false });
    const id = new URL(request.url).searchParams.get("id") ?? "";
    if (!isTableExportId(id)) return NextResponse.json({ error: "INVALID_ID" }, { status: 400 });
    const supabase = createServiceSupabase();
    const found = await supabase.from("ai_saved_questions").select("id,domain").eq("id", id).maybeSingle();
    if (found.error) throw new Error("AI_SAVED_QUESTION_READ_FAILED");
    // Only the caller's own rows; a seed or another user's row is "not found".
    if (!found.data || parseOwnedDomain(found.data.domain)?.ownerId !== user.id) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    const { error } = await supabase.from("ai_saved_questions").delete().eq("id", id).eq("domain", found.data.domain);
    if (error) throw new Error("AI_SAVED_QUESTION_DELETE_FAILED");
    return NextResponse.json({ removed: true });
  } catch (error) {
    if (error instanceof Error && error.message === "ORIGIN_FORBIDDEN") return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
    return aiErrorResponse(error, "AI_SAVED_QUESTION_DELETE_FAILED");
  }
}
