"use client";

import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { SalesJobsTable } from "@/components/sales/sales-jobs-table";
import { fetchSalesJobsApi, type SalesJobsResponse } from "@/lib/api/sales-work";
import type { SalesViewScope } from "@/lib/sales/scope";

/** "איפה העבודה?" — one search by customer name or pk"a number (plan 1.2, S1). */
export function JobLookup({ scope }: { scope?: SalesViewScope }) {
  const [term, setTerm] = useState("");
  const [includeClosed, setIncludeClosed] = useState(false);
  const [result, setResult] = useState<SalesJobsResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const q = term.trim();
    if (q.length < 2) {
      setResult(null);
      setError("");
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setBusy(true);
      setError("");
      try {
        setResult(await fetchSalesJobsApi({ q, open: !includeClosed, limit: 30, scope }, controller.signal));
      } catch {
        if (!controller.signal.aborted) setError("החיפוש לא הצליח. נסו שוב.");
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [term, includeClosed, scope]);

  return (
    <section aria-labelledby="job-lookup-title" className="rounded-lg border border-border bg-card p-3 sm:p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id="job-lookup-title" className="font-semibold">איפה העבודה?</h2>
          <p className="text-xs text-muted-foreground">שם לקוח או מספר פק״ע. {scope === "team" ? "מוצגות עבודות של כל הלקוחות." : "מוצגות עבודות של הלקוחות שלך בלבד."}</p>
        </div>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input type="checkbox" checked={includeClosed} onChange={(event) => setIncludeClosed(event.target.checked)} className="h-4 w-4" />
          כולל עבודות שנשלחו
        </label>
      </div>
      <div className="relative mt-3">
        <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={term}
          onChange={(event) => setTerm(event.target.value)}
          placeholder="לדוגמה: הבימה או 91001"
          aria-label="חיפוש עבודה לפי לקוח או פק״ע"
          className="h-11 pr-10"
          inputMode="search"
        />
      </div>
      <div className="mt-2" aria-live="polite">
        {busy ? <p role="status" className="py-3 text-sm text-muted-foreground">מחפשים…</p> : null}
        {error ? <p role="alert" className="py-3 text-sm text-red-700 dark:text-red-300">{error}</p> : null}
        {result && !busy ? (
          <>
            <SalesJobsTable rows={result.rows} showCustomer empty={includeClosed ? "לא נמצאו עבודות." : "לא נמצאו עבודות פתוחות. סמנו 'כולל עבודות שנשלחו' כדי לחפש גם בעבודות סגורות."} />
            {result.truncated ? <p className="pt-2 text-xs text-muted-foreground">מוצגות 30 התוצאות הראשונות. צמצמו את החיפוש.</p> : null}
          </>
        ) : null}
      </div>
    </section>
  );
}
