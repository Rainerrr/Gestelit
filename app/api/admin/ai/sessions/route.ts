import { NextResponse } from "next/server";
import { requireAdminPassword } from "@/lib/auth/permissions";
import { aiErrorResponse } from "@/lib/ai/http";
import { createServiceSupabase } from "@/lib/supabase/client";

export const dynamic = "force-dynamic";

const PAGE = 30;
const ISO = /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?$/;
/** Only our own download route (never a URL from stored text that points elsewhere). */
const TABLE_URL = /^\/api\/admin\/ai\/tables\/[0-9a-f-]{36}\?format=xlsx$/i;

/**
 * GET /api/admin/ai/sessions?before=<updated_at> — the signed-in user's conversations for this role, newest first,
 * 30 per page (admin spec §4.9: no cap, "עוד" pages back with `next`). A conversation that built a table carries
 * `table_url`, the download of its newest table (the row's ⤓), re-run for the owner like any table link.
 */
export async function GET(request: Request) {
  try {
    const { user } = await requireAdminPassword(request, {
      allowQueryPassword: false,
    });
    const before = new URL(request.url).searchParams.get("before");
    const supabase = createServiceSupabase();
    let query = supabase
      .from("ai_chat_sessions")
      .select("id, model, started_at, updated_at, metadata")
      .eq("admin_identity", user.id)
      .eq("metadata->>accessRole", user.portal_role)
      .order("updated_at", { ascending: false })
      .limit(PAGE + 1);
    if (before && ISO.test(before)) query = query.lt("updated_at", before);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as Array<{ id: string; updated_at: string; metadata?: Record<string, unknown> | null }>;
    const page = rows.slice(0, PAGE);
    const tableUrls = await latestTableUrls(supabase, page.filter((row) => row.metadata?.has_table).map((row) => row.id));
    return NextResponse.json({
      sessions: page.map((row) => ({ ...row, table_url: tableUrls.get(row.id) ?? null })),
      next: rows.length > PAGE ? page[page.length - 1]?.updated_at ?? null : null,
    });
  } catch (error) {
    return aiErrorResponse(error, "AI_SESSIONS_FAILED");
  }
}

/** The newest table download per conversation (one small query; only the URL is read, never the rows). */
async function latestTableUrls(supabase: ReturnType<typeof createServiceSupabase>, ids: string[]) {
  const urls = new Map<string, string>();
  if (!ids.length) return urls;
  const { data, error } = await supabase
    .from("ai_chat_messages")
    .select("session_id, created_at, url:metadata->tables->0->>downloadUrl")
    .in("session_id", ids)
    .eq("role", "assistant")
    .order("created_at", { ascending: false })
    .limit(400);
  if (error) return urls;
  for (const row of (data ?? []) as Array<{ session_id: string; url: string | null }>) {
    if (!urls.has(row.session_id) && typeof row.url === "string" && TABLE_URL.test(row.url)) urls.set(row.session_id, row.url);
  }
  return urls;
}
