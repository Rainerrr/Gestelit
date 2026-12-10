import { createServiceSupabase } from "@/lib/supabase/client";
import { loadTableExport } from "@/lib/ai/tables/store";
import { parseGenericSpec, runGenericSpec } from "@/lib/ai/tables/registry";
import { parseStoredPurchaseSpec, purchaseTableView, runPurchaseTable } from "@/lib/ai/tables/purchase-table";
import { runAiTool } from "@/lib/ai/tools/bina-tools";
import { canUseAiTool, type PortalRole } from "@/lib/auth/portal-policy";
import type { AiTableCell, AiTableColumn } from "@/lib/ai/tables/types";

/**
 * "⤢ פתיחה כטבלה" (admin spec §5.25): the full table behind an AI answer, for its owner, re-run from the stored
 * spec (never from model text) with the viewer's CURRENT role. Server only.
 */
export type AiTableView =
  | {
      status: "ok";
      id: string;
      kind: string;
      title: string;
      columns: AiTableColumn[];
      rows: Array<Record<string, AiTableCell>>;
      totals: Record<string, AiTableCell> | null;
      currency: string | null;
      truncated: boolean;
      generatedAt: string;
      questionLabel: string | null;
      downloadUrl: string;
    }
  | { status: "not_found" | "forbidden" | "error" };

/** The question that built the table: the user turn before the assistant message that carried it (best effort). */
async function questionFor(tableId: string, ownerId: string): Promise<string | null> {
  try {
    const supabase = createServiceSupabase();
    const answer = await supabase
      .from("ai_chat_messages")
      .select("session_id,created_at")
      .eq("role", "assistant")
      .contains("metadata", { tables: [{ id: tableId }] })
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (answer.error || !answer.data) return null;
    const session = await supabase.from("ai_chat_sessions").select("admin_identity").eq("id", answer.data.session_id).maybeSingle();
    if (session.error || session.data?.admin_identity !== ownerId) return null;
    const question = await supabase
      .from("ai_chat_messages")
      .select("content,metadata")
      .eq("session_id", answer.data.session_id)
      .eq("role", "user")
      .lte("created_at", answer.data.created_at)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (question.error || !question.data) return null;
    const label = (question.data.metadata as { label?: unknown } | null)?.label;
    return (typeof label === "string" && label ? label : String(question.data.content ?? "")).slice(0, 120) || null;
  } catch {
    return null;
  }
}

export async function loadAiTableView(id: string, viewer: { id: string; role: PortalRole }, signal?: AbortSignal): Promise<AiTableView> {
  const loaded = await loadTableExport({ id, ownerUserId: viewer.id, kind: "purchase_table" });
  if (loaded.status !== "ok") return { status: "not_found" };
  const downloadUrl = `/api/admin/ai/tables/${id}?format=xlsx`;
  const generatedAt = new Date().toISOString();
  try {
    const generic = parseGenericSpec(loaded.spec);
    if (generic) {
      if (!canUseAiTool(viewer.role, generic.tool, generic.args)) return { status: "forbidden" };
      const [table, questionLabel] = await Promise.all([
        runGenericSpec(generic, viewer, (name, args, context) => runAiTool(name, args, context), signal),
        questionFor(id, viewer.id),
      ]);
      return {
        status: "ok", id, kind: table.kind, title: table.title, columns: table.columns, rows: table.rows, totals: table.totals,
        currency: table.currency === "mixed" ? null : table.currency, truncated: table.rows.length >= 500, generatedAt, questionLabel, downloadUrl,
      };
    }
    if (!canUseAiTool(viewer.role, "build_purchase_table")) return { status: "forbidden" };
    const [result, questionLabel] = await Promise.all([runPurchaseTable(parseStoredPurchaseSpec(loaded.spec), signal), questionFor(id, viewer.id)]);
    // The same table the answer showed: grouped (family × year, per supplier …) when grouped, else the lines.
    const table = purchaseTableView(result, { id });
    return {
      status: "ok", id, kind: table.kind, title: table.title, columns: table.columns, rows: table.rows, totals: table.totals,
      currency: table.currency === "mixed" ? null : table.currency, truncated: result.truncated, generatedAt, questionLabel, downloadUrl,
    };
  } catch (error) {
    if (error instanceof Error && error.message === "AI_TABLE_FORBIDDEN") return { status: "forbidden" };
    if (error instanceof Error && error.message === "AI_TABLE_SPEC_INVALID") return { status: "not_found" };
    return { status: "error" };
  }
}
