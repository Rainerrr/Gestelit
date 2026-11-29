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
      .from("ai_saved_questions")
      .select("id,title_he,prompt_he,domain,sort_order")
      .eq("is_active", true)
      .order("sort_order", { ascending: true });

    if (error) throw new Error(error.message);
    return NextResponse.json({
      questions:
        user.portal_role === "admin"
          ? (data ?? [])
          : (data ?? []).filter((q) =>
              ["purchasing", "procurement"].includes(q.domain),
            ),
    });
  } catch (error) {
    return aiErrorResponse(error, "AI_SAVED_QUESTIONS_FAILED");
  }
}
