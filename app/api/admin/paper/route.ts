import { NextResponse } from "next/server";
import { requireAdminPassword, createErrorResponse } from "@/lib/auth/permissions";
import { fetchPaperAnalysis } from "@/lib/data/paper-analysis";
import { xlsxResponse } from "@/lib/export/xlsx-response";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import { paperWorkbookSpec } from "@/lib/paper/export";
import { originResolver } from "@/lib/paper/board";
import { fetchSupplierRoles } from "@/lib/data/supplier-roles";

export const dynamic = "force-dynamic";

// Paper screen (plan 1.7, admin spec §5.13). Read-only; purchasing allowed via canUseAdminApi.
// The Excel file follows the xlsx contract (§3.7): header in row 1, numbers only in numeric columns (a missing
// unit is a blank cell plus a "הערה" column, never text), real types, a "פרטים" sheet and a meaningful file name.
export async function GET(request: Request) {
  try {
    await requireAdminPassword(request);
  } catch (e) {
    return createErrorResponse(e);
  }
  try {
    const p = new URL(request.url).searchParams;
    const data = await fetchPaperAnalysis({
      from: p.get("from") ?? undefined,
      to: p.get("to") ?? undefined,
      paperType: p.get("type") ?? undefined,
    });
    if (p.get("export") !== "xlsx") return NextResponse.json(data);
    // Origin (local / import) comes from the manual supplier classification; without it every row reads "לא סווג".
    const roles = await fetchSupplierRoles().catch(() => []);
    // exceljs only for the export, not on every JSON read of the paper screen.
    const { buildWorkbookBuffer } = await import("@/lib/export/xlsx");
    const body = await buildWorkbookBuffer(paperWorkbookSpec(data, originResolver(roles)));
    return xlsxResponse(body, xlsxFilename("נייר", { search: data.paperTypeFilter || null, from: data.from, to: data.to }));
  } catch (e) {
    const invalid = e instanceof Error && e.message === "INVALID_DATE_RANGE";
    return NextResponse.json({ error: invalid ? "INVALID_DATE_RANGE" : "PAPER_FAILED" }, { status: invalid ? 400 : 500 });
  }
}
