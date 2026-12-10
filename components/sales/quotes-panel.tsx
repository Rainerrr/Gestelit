"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { StatusDot } from "@/components/sales/status-dot";
import { NewQuoteDialog } from "@/components/sales/new-quote-dialog";
import type { SalesCustomerRef } from "@/components/sales/follow-up-dialog";
import { refreshSalesNotifications } from "@/components/sales/sales-notifications-bell";
import { fetchSalesQuotesApi, updateSalesQuoteApi, type SalesQuotesResponse } from "@/lib/api/sales-work";
import type { SalesQuoteView } from "@/lib/data/sales-quotes";

function formatAmount(quote: SalesQuoteView) {
  if (quote.amount == null) return null;
  return new Intl.NumberFormat("he-IL", { style: "currency", currency: quote.currency, maximumFractionDigits: 0 }).format(quote.amount);
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("he-IL", { dateStyle: "short" }).format(new Date(`${value}T12:00:00Z`));
}

/** "הצעות שמחכות לתשובה" with one-tap status buttons (S3 interim, manual quotes). */
export function QuotesPanel({ customer, clientRef, canEdit = true }: { customer?: SalesCustomerRef; clientRef?: string; canEdit?: boolean }) {
  const [data, setData] = useState<SalesQuotesResponse | null>(null);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await fetchSalesQuotesApi({ clientRef }));
      setError("");
    } catch {
      setError("לא הצלחנו לטעון את ההצעות.");
    }
  }, [clientRef]);

  useEffect(() => { void load(); }, [load]);

  const handleAction = async (quote: SalesQuoteView, action: "won" | "lost" | "snooze") => {
    setBusyId(quote.id);
    try {
      await updateSalesQuoteApi(quote.id, action);
      refreshSalesNotifications();
      await load();
    } catch {
      setError("העדכון לא נשמר. נסו שוב.");
    } finally {
      setBusyId(null);
    }
  };

  const rows = data ? [...data.stale, ...data.waiting] : [];
  return (
    <section aria-labelledby="quotes-panel-title" className="rounded-lg border border-border bg-card p-3 sm:p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="quotes-panel-title" className="font-semibold">הצעות שמחכות לתשובה</h2>
          <p className="text-xs text-muted-foreground">
            {data ? `${data.stale.length} ללא תגובה יומיים ומעלה · ${data.waiting.length} נשלחו לאחרונה` : "טוען…"}
            {" · "}הצעות שנרשמו ידנית; הצעות מ-BINA עדיין לא מחוברות.
          </p>
        </div>
        {canEdit ? <NewQuoteDialog customer={customer} onSaved={() => void load()} /> : null}
      </div>
      {error ? <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{error}</p> : null}
      {data && rows.length === 0 ? <p className="py-5 text-center text-sm text-muted-foreground">אין הצעות פתוחות.</p> : null}
      {rows.length > 0 ? (
        <ul className="mt-2 divide-y divide-border">
          {rows.map((quote) => (
            <li key={quote.id} className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-start gap-2.5">
                <StatusDot className="mt-1.5" tone={quote.is_stale ? "late" : "neutral"} label={quote.is_stale ? "ללא תגובה" : "נשלחה לאחרונה"} />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {customer ? (quote.description || "הצעת מחיר") : quote.customer_name}
                    {quote.quote_no ? <span className="font-normal text-muted-foreground"> · <bdi>{quote.quote_no}</bdi></span> : null}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    נשלחה <bdi>{formatDate(quote.sent_on)}</bdi> · {quote.days_waiting === 0 ? "היום" : `לפני ${quote.days_waiting} ימים`}
                    {formatAmount(quote) ? <> · <bdi>{formatAmount(quote)}</bdi></> : null}
                    {quote.snooze_until ? ` · נדחתה עד ${formatDate(quote.snooze_until)}` : ""}
                  </p>
                </div>
              </div>
              {canEdit && quote.is_mine !== false ? (
                <div className="grid shrink-0 grid-cols-3 gap-1.5 sm:flex">
                  <Button size="sm" variant="outline" disabled={busyId === quote.id} onClick={() => void handleAction(quote, "won")}>נכנסה עבודה</Button>
                  <Button size="sm" variant="outline" disabled={busyId === quote.id} onClick={() => void handleAction(quote, "lost")}>לא נסגר</Button>
                  <Button size="sm" variant="ghost" disabled={busyId === quote.id} onClick={() => void handleAction(quote, "snooze")}>דחה ליומיים</Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
