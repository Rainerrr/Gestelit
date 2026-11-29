import { NextResponse } from "next/server";
import { requireAdminPassword } from "@/lib/auth/permissions";
import { aiErrorResponse, isAiSessionId } from "@/lib/ai/http";
import { createServiceSupabase } from "@/lib/supabase/client";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { user } = await requireAdminPassword(request, {
      allowQueryPassword: false,
    });
    const { id } = await context.params;
    if (!isAiSessionId(id))
      return NextResponse.json(
        { error: "INVALID_SESSION_ID" },
        { status: 400 },
      );
    const supabase = createServiceSupabase();

    const owned = await supabase
      .from("ai_chat_sessions")
      .select("id")
      .eq("id", id)
      .eq("admin_identity", user.id)
      .eq("metadata->>accessRole", user.portal_role)
      .maybeSingle();
    if (owned.error) throw new Error("AI_SESSION_READ_FAILED");
    if (!owned.data)
      return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    const [sessionResult, messagesResult, toolsResult] = await Promise.all([
      supabase.from("ai_chat_sessions").select("*").eq("id", id).maybeSingle(),
      supabase
        .from("ai_chat_messages")
        .select("*")
        .eq("session_id", id)
        .order("created_at", { ascending: false })
        .limit(200),
      supabase
        .from("ai_tool_calls")
        .select("*")
        .eq("session_id", id)
        .order("created_at", { ascending: true })
        .limit(200),
    ]);

    if (sessionResult.error) throw new Error(sessionResult.error.message);
    if (messagesResult.error) throw new Error(messagesResult.error.message);
    if (toolsResult.error) throw new Error(toolsResult.error.message);
    if (!sessionResult.data)
      return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });

    return NextResponse.json({
      session: sessionResult.data,
      messages: (messagesResult.data ?? []).reverse(),
      toolCalls: toolsResult.data ?? [],
    });
  } catch (error) {
    return aiErrorResponse(error, "AI_SESSION_FAILED");
  }
}
