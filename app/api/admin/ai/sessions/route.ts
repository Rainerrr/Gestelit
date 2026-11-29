import { NextResponse } from "next/server";
import { requireAdminPassword } from "@/lib/auth/permissions";
import { aiErrorResponse } from "@/lib/ai/http";
import { createServiceSupabase } from "@/lib/supabase/client";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { user } = await requireAdminPassword(request, {
      allowQueryPassword: false,
    });
    const supabase = createServiceSupabase();
    const { data, error } = await supabase
      .from("ai_chat_sessions")
      .select("id, model, started_at, updated_at, metadata")
      .eq("admin_identity", user.id)
      .eq("metadata->>accessRole", user.portal_role)
      .order("updated_at", { ascending: false })
      .limit(30);

    if (error) throw new Error(error.message);
    return NextResponse.json({ sessions: data ?? [] });
  } catch (error) {
    return aiErrorResponse(error, "AI_SESSIONS_FAILED");
  }
}
