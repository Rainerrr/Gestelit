"use client";

import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusDot } from "@/components/sales/status-dot";
import { fetchTeamQuotesApi, type TeamQuotesResponse } from "@/lib/api/sales-work";

/** File download from an API route, not page navigation. */
const EXPORT_URL = "/api/sales/quotes/team?export=xlsx";

function formatDate(value: string) {
  return new Intl.DateTimeFormat("he-IL", { dateStyle: "short" }).format(new Date(`${value}T12:00:00Z`));
}

/** Manager tab "הצעות ללא תגובה" with win rate per rep and XLSX export (S8). */
export function TeamQuotesTab() {
  const [data, setData] = useState<TeamQuotesResponse | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetchTeamQuotesApi(controller.signal)
      .then(setData)
      .catch(() => { if (!controller.signal.aborted) setError("לא הצלחנו לטעון את ההצעות."); });
    return () => controller.abort();
  }, []);

  if (error) return <p role="alert" className="rounded-lg border border-border bg-card p-4 text-sm text-red-700 dark:text-red-300">{error}</p>;
  if (!data) return <p role="status" className="rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground">טוען הצעות…</p>;

  return (
    <div className="space-y-4">
      <section className="rounded-lg border border-border bg-card p-3 sm:p-4" aria-labelledby="rep-win-title">
        <h2 id="rep-win-title" className="font-semibold">אחוז זכייה לפי נציג</h2>
        <p className="text-xs text-muted-foreground">הצעות שנרשמו ידנית ב-{data.windowDays} הימים האחרונים. אחוז זכייה = נכנסה עבודה מתוך הצעות שקיבלו תשובה.</p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[480px] text-right text-sm">
            <thead><tr className="border-b border-border text-xs text-muted-foreground">
              <th className="px-2 py-2 font-medium">נציג</th><th className="px-2 py-2 font-medium">ממתינות</th><th className="px-2 py-2 font-medium">ללא תגובה</th>
              <th className="px-2 py-2 font-medium">נכנסה עבודה</th><th className="px-2 py-2 font-medium">לא נסגר</th><th className="px-2 py-2 font-medium">אחוז זכייה</th>
            </tr></thead>
            <tbody>
              {data.reps.length === 0 ? <tr><td colSpan={6} className="px-2 py-5 text-center text-muted-foreground">עדיין לא נרשמו הצעות.</td></tr> : data.reps.map((rep) => (
                <tr key={rep.sales_user_id} className="border-b border-border/70 last:border-0">
                  <td className="px-2 py-2">{rep.rep_name}</td><td className="px-2 py-2"><bdi>{rep.open}</bdi></td>
                  <td className="px-2 py-2"><span className="inline-flex items-center gap-1.5">{rep.stale > 0 ? <StatusDot tone="late" label="יש הצעות ללא תגובה" /> : null}<bdi>{rep.stale}</bdi></span></td>
                  <td className="px-2 py-2"><bdi>{rep.won}</bdi></td><td className="px-2 py-2"><bdi>{rep.lost}</bdi></td>
                  <td className="px-2 py-2"><bdi>{rep.win_rate == null ? "אין עדיין" : `${rep.win_rate}%`}</bdi></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="rounded-lg border border-border bg-card p-3 sm:p-4" aria-labelledby="stale-quotes-title">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="stale-quotes-title" className="font-semibold">הצעות ללא תגובה</h2>
            <p className="text-xs text-muted-foreground">{data.stale.length} הצעות שנשלחו לפני יומיים ומעלה ועדיין בלי סטטוס.</p>
          </div>
          <Button asChild variant="outline" size="sm" className="gap-2">
            <a href={EXPORT_URL} download><Download className="h-4 w-4" />הורדת Excel</a>
          </Button>
        </div>
        {data.stale.length === 0 ? <p className="py-5 text-center text-sm text-muted-foreground">אין הצעות ממתינות.</p> : (
          <ul className="mt-2 divide-y divide-border">
            {data.stale.map((quote) => (
              <li key={quote.id} className="flex items-start justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{quote.customer_name}{quote.quote_no ? <span className="font-normal text-muted-foreground"> · <bdi>{quote.quote_no}</bdi></span> : null}</p>
                  <p className="text-xs text-muted-foreground">{quote.owner_name ?? "לא ידוע"} · נשלחה <bdi>{formatDate(quote.sent_on)}</bdi></p>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1.5 text-sm"><StatusDot tone="late" label="ללא תגובה" /><bdi>{quote.days_waiting}</bdi> ימים</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
