import { NextResponse } from "next/server";
import { requireSalesScope } from "@/lib/auth/sales-session";
import { isTableExportId } from "@/lib/ai/tables/store";
import { buildTableDownload } from "@/lib/ai/tables/download";
import { xlsxResponse } from "@/lib/export/xlsx-response";

export const dynamic = "force-dynamic";

/**
 * GET /api/sales/ai/tables/[id]?format=xlsx — Excel of an activity list from the
 * sales chat (A5). Only the user who asked can download it, within 24h; the
 * stored plan is re-run under the scope the user holds now.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireSalesScope("sales_ai_query");
    const { id } = await context.params;
    if (!isTableExportId(id)) return NextResponse.json({ error: "INVALID_TABLE_ID" }, { status: 400 });
    const download = await buildTableDownload({
      id,
      format: new URL(request.url).searchParams.get("format"),
      kind: "sales_activity",
      viewer: { id: user.id, canViewTeam: user.is_admin },
      signal: request.signal,
    });
    if (download.status !== 200) return NextResponse.json({ error: download.error }, { status: download.status });
    return xlsxResponse(download.body, download.filename);
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (code === "SALES_UNAUTHORIZED") return NextResponse.json({ error: code }, { status: 401 });
    if (code === "SALES_FORBIDDEN") return NextResponse.json({ error: code }, { status: 403 });
    if (code === "AI_TABLE_SPEC_INVALID" || code === "AI_QUERY_PLAN_INVALID" || code === "AI_QUERY_SCOPE_FORBIDDEN") return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    console.error("SALES_AI_TABLE_EXPORT_FAILED", code.slice(0, 80));
    return NextResponse.json({ error: "SALES_AI_TABLE_EXPORT_FAILED" }, { status: 500 });
  }
}
