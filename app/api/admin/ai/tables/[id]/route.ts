import { NextResponse } from "next/server";
import { requireAdminPassword } from "@/lib/auth/permissions";
import { canUseAiTool } from "@/lib/auth/portal-policy";
import { aiErrorResponse } from "@/lib/ai/http";
import { isTableExportId } from "@/lib/ai/tables/store";
import { buildTableDownload } from "@/lib/ai/tables/download";
import { xlsxResponse } from "@/lib/export/xlsx-response";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/ai/tables/[id]?format=xlsx — Excel for a table the AI built in
 * this user's chat (B5). Owner + 24h expiry are checked, then the stored spec is
 * re-run on the server. Purchasing reaches it through canUseAdminApi.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { user } = await requireAdminPassword(request, { allowQueryPassword: false });
    const { id } = await context.params;
    if (!isTableExportId(id)) return NextResponse.json({ error: "INVALID_TABLE_ID" }, { status: 400 });
    if (!canUseAiTool(user.portal_role, "build_purchase_table")) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
    const download = await buildTableDownload({
      id,
      format: new URL(request.url).searchParams.get("format"),
      kind: "purchase_table",
      viewer: { id: user.id },
      signal: request.signal,
    });
    if (download.status !== 200) return NextResponse.json({ error: download.error }, { status: download.status });
    return xlsxResponse(download.body, download.filename);
  } catch (error) {
    if (error instanceof Error && error.message === "AI_TABLE_SPEC_INVALID") return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    return aiErrorResponse(error, "AI_TABLE_EXPORT_FAILED");
  }
}
