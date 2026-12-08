import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { requireAdminPassword, createErrorResponse } from "@/lib/auth/permissions";
import { fetchPaperAnalysis, summarizePaper } from "@/lib/data/paper-analysis";

export const dynamic = "force-dynamic";

const MISSING_UNIT = "יחידה חסרה";

// Paper screen v1 (plan 1.7). Read-only; purchasing allowed via canUseAdminApi.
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
    const book = new ExcelJS.Workbook();
    const note = `טווח: ${data.from} עד ${data.to}. מקור: שורות חשבוניות ספק שסווגו כנייר (הסיווג ממתין לאישור). מטבעות אינם מאוחדים; כמות ומחיר ליחידה רק כשיש יחידה.`;
    const summary = book.addWorksheet("סיכום לפי סוג ושנה", { views: [{ rightToLeft: true }] });
    summary.addRow([note]);
    summary.addRow(["סוג נייר", "שנה", "מטבע", "סכום", "טון", "כיסוי טונות", "מחיר לטון", "שורות", "שורות ללא יחידה", "ספקים"]);
    for (const type of summarizePaper(data.rows))
      for (const year of type.years)
        for (const cell of year.cells)
          summary.addRow([
            type.paperType,
            year.year,
            cell.currency === "UNKNOWN" ? "לא ידוע" : cell.currency,
            cell.amount,
            cell.tons ?? "לא ניתן לחשב",
            { full: "מלא", partial: "חלקי", none: "אין" }[cell.tonsCoverage],
            cell.pricePerTon ?? "לא ניתן לחשב",
            cell.lines,
            cell.missingUnitLines,
            cell.suppliers.join(", "),
          ]);
    const detail = book.addWorksheet("לפי ספק", { views: [{ rightToLeft: true }] });
    detail.addRow([note]);
    detail.addRow(["סוג נייר", "שנה", "ספק", "קוד ספק", "יחידה", "מטבע", "כמות", "מחיר משוקלל ליחידה", "טון", "סכום", "שורות", "חשבוניות", "פריטים"]);
    for (const r of data.rows)
      detail.addRow([
        r.paper_type,
        r.year,
        r.supplier_name ?? "",
        r.supplier_code ?? "",
        r.unit_missing ? MISSING_UNIT : r.unit,
        r.currency === "UNKNOWN" ? "לא ידוע" : r.currency,
        r.unit_missing ? MISSING_UNIT : (r.quantity ?? ""),
        r.unit_missing ? MISSING_UNIT : (r.weighted_unit_price ?? ""),
        r.tons ?? "",
        r.amount ?? "",
        r.line_count,
        r.invoice_count,
        r.item_count,
      ]);
    for (const sheet of [summary, detail]) {
      sheet.getRow(2).font = { bold: true };
      sheet.views = [{ rightToLeft: true, state: "frozen", ySplit: 2 }];
      sheet.columns.forEach((c) => (c.width = 20));
    }
    return new Response(new Uint8Array(await book.xlsx.writeBuffer()), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": "attachment; filename=gestelit-paper.xlsx",
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    const invalid = e instanceof Error && e.message === "INVALID_DATE_RANGE";
    return NextResponse.json({ error: invalid ? "INVALID_DATE_RANGE" : "PAPER_FAILED" }, { status: invalid ? 400 : 500 });
  }
}
