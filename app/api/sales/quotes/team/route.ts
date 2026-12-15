import { NextResponse } from "next/server";
import { requireSalesScope } from "@/lib/auth/sales-session";
import { fetchTeamQuotes } from "@/lib/data/sales-quotes";
import { salesErrorResponse } from "@/lib/sales/route-error";
import { cachedAppRead } from "@/lib/server/app-cache";

export const dynamic = "force-dynamic";

const STATUS_LABELS: Record<string, string> = { sent: "ממתינה לתשובה", won: "נכנסה עבודה", lost: "לא נסגר" };

/** Manager tab "הצעות ללא תגובה" (S8): stale quotes of all reps and win rate per rep. ?export=xlsx */
export async function GET(request: Request) {
  try {
    const user = await requireSalesScope("sales_team_view");
    // Team-wide (same answer for every manager): cached (lib/server/app-cache.ts); every app write drops it.
    const data = await cachedAppRead("sales-team-quotes", {}, fetchTeamQuotes);
    if (new URL(request.url).searchParams.get("export") !== "xlsx")
      return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
    if (!user.scopes.includes("sales_export")) return NextResponse.json({ error: "SALES_FORBIDDEN" }, { status: 403 });
    // exceljs only for the export (not on every JSON read of this route).
    const { default: ExcelJS } = await import("exceljs");
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("הצעות ללא תגובה", { views: [{ rightToLeft: true }] });
    sheet.addRow(["נציג", "לקוח", "מספר הצעה", "תאריך שליחה", "ימים ללא תגובה", "סכום", "מטבע", "תיאור", "מצב"]);
    sheet.getRow(1).font = { bold: true };
    for (const quote of data.stale)
      sheet.addRow([
        quote.owner_name ?? "לא ידוע", quote.customer_name, quote.quote_no ?? "", quote.sent_on, quote.days_waiting,
        quote.amount ?? "", quote.currency, quote.description ?? "", STATUS_LABELS[quote.status] ?? quote.status,
      ]);
    const reps = book.addWorksheet("אחוז זכייה לפי נציג", { views: [{ rightToLeft: true }] });
    reps.addRow(["נציג", "ממתינות", "ללא תגובה", "נכנסה עבודה", "לא נסגר", "אחוז זכייה"]);
    reps.getRow(1).font = { bold: true };
    for (const rep of data.reps) reps.addRow([rep.rep_name, rep.open, rep.stale, rep.won, rep.lost, rep.win_rate == null ? "אין עדיין" : `${rep.win_rate}%`]);
    for (const ws of [sheet, reps]) ws.columns.forEach((column) => (column.width = 20));
    return new Response(new Uint8Array(await book.xlsx.writeBuffer()), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename=gestelit-stale-quotes-${data.today}.xlsx`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return salesErrorResponse(error, "SALES_QUOTES_FAILED");
  }
}
