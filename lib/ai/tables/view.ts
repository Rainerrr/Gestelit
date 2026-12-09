import { createServiceSupabase } from "@/lib/supabase/client";
import { loadTableExport } from "@/lib/ai/tables/store";
import { parseGenericSpec, runGenericSpec } from "@/lib/ai/tables/registry";
import { parseStoredPurchaseSpec, purchaseLineColumns, runPurchaseTable } from "@/lib/ai/tables/purchase-table";
import { computeTotals, singleCurrency } from "@/lib/ai/tables/columns";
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
    const columns = purchaseLineColumns(result.spec);
    const rows = result.lines.map((line) => Object.fromEntries(result.spec.columns.map((key) => {
      const value = key === "supplier" ? line.supplier_name ?? line.supplier_code : key === "quantity" ? (line.unit ? line.quantity : null) : (line as unknown as Record<string, AiTableCell>)[key] ?? null;
      return [key, value ?? (key === "unit" ? "יחידה חסרה" : null)];
    })));
    const currency = singleCurrency(result.lines.map((line) => ({ currency: line.currency })));
    const unit = singleCurrency(result.lines.map((line) => ({ unit: line.unit ?? "יחידה חסרה" })), "unit");
    return {
      status: "ok", id, kind: "purchase_lines", title: `${result.title} · ${result.range.label}`, columns,
      rows, totals: computeTotals(rows, [...columns, { key: "quantity", label: "כמות", type: "decimal", sum: true }], { currency, unit }),
      currency: currency === "mixed" ? null : currency, truncated: result.truncated, generatedAt, questionLabel, downloadUrl,
    };
  } catch (error) {
    if (error instanceof Error && error.message === "AI_TABLE_FORBIDDEN") return { status: "forbidden" };
    if (error instanceof Error && error.message === "AI_TABLE_SPEC_INVALID") return { status: "not_found" };
    return { status: "error" };
  }
}
