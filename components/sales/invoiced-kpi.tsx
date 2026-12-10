"use client";

import { useEffect, useState } from "react";
import { fetchSalesMonthInvoicedApi } from "@/lib/api/sales-work";
import type { SalesMonthInvoiced } from "@/lib/data/sales-kpi";
import type { SalesViewScope } from "@/lib/sales/scope";

function formatMoney(value: number | null, currency: string) {
  if (value == null) return "לא ידוע";
  if (!/^[A-Z]{3}$/.test(currency) || currency === "UNKNOWN") return `${value.toLocaleString("he-IL", { maximumFractionDigits: 0 })} (מטבע לא ידוע)`;
  return new Intl.NumberFormat("he-IL", { style: "currency", currency, maximumFractionDigits: 0 }).format(value);
}

function formatMonth(month: string) {
  return new Intl.DateTimeFormat("he-IL", { month: "long", year: "numeric" }).format(new Date(`${month}-15T12:00:00Z`));
}

/** "חשבוניות החודש" per currency with an explicit basis; profit shown as not available (S5). */
export function InvoicedKpi({ scope }: { scope?: SalesViewScope }) {
  const [data, setData] = useState<SalesMonthInvoiced | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetchSalesMonthInvoicedApi({ scope }, controller.signal)
      .then((value) => { setData(value); setError(false); })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [scope]);

  return (
    <section aria-labelledby="invoiced-kpi-title" className="rounded-lg border border-border bg-card p-3 sm:p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="invoiced-kpi-title" className="font-semibold">חשבוניות החודש{data ? ` · ${formatMonth(data.month)}` : ""}</h2>
        <span className="text-xs text-muted-foreground">{data?.scope === "team" ? "כל הלקוחות" : "הלקוחות שלי"}</span>
      </div>
      {error ? <p className="mt-2 text-sm text-muted-foreground">הנתון לא זמין כרגע.</p> : null}
      {data ? (
        <>
          <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {data.rows.length === 0 ? (
              <div className="col-span-2 sm:col-span-4"><dt className="text-xs text-muted-foreground">סכום</dt><dd className="text-lg font-semibold">אין חשבוניות החודש</dd></div>
            ) : data.rows.map((row) => (
              <div key={row.currency}>
                <dt className="text-xs text-muted-foreground">{row.invoice_count.toLocaleString("he-IL")} חשבוניות</dt>
                <dd className="text-lg font-semibold"><bdi>{formatMoney(row.total_amount, row.currency)}</bdi></dd>
              </div>
            ))}
            <div>
              <dt className="text-xs text-muted-foreground">רווחיות</dt>
              <dd className="text-lg font-semibold text-muted-foreground">לא זמין</dd>
            </div>
          </dl>
          <p className="mt-2 text-xs leading-5 text-muted-foreground">
            בסיס: סכום חשבוניות ללקוח כפי שנרשם ב-BINA, לפי תאריך החשבונית, בנפרד לכל מטבע. לא כולל הזמנות שטרם חויבו.
            {data.missing_amount_count > 0 ? ` ${data.missing_amount_count} חשבוניות ללא סכום לא נספרו בסכום.` : ""}
            {" "}רווחיות לא זמינה כי אין עדיין מקור עלויות.
            {data.coverage_from ? ` חשבוניות מ-${new Intl.DateTimeFormat("he-IL").format(new Date(data.coverage_from))}.` : ""}
          </p>
        </>
      ) : null}
    </section>
  );
}
