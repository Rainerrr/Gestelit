"use client";
import { InlineError, SkeletonRows } from "@/components/kit/data/states";
import { StatusMark } from "@/components/kit/data/status-mark";
import { useJson } from "./use-json";
import { hebrewDate, hebrewDateRange, hebrewTimestamp } from "@/lib/format/hebrew";
import type { ProcurementCheckGrain, ProcurementCheckMeasure } from "@/lib/data/operations";

type CheckResponse = { from: string; to: string; search: string; grains: ProcurementCheckGrain[] };

const grainNotes: Record<string, string> = {
  supplier_invoice_line: "שורות חשבוניות ספק שנקלטו עם כותרת חשבונית. זה הבסיס של ניתוח הרכש במסך.",
  purchase_request_line: "לשורות בקשת רכש אין תאריך עסקי במערכת, ולכן הן נספרות בלי סינון תאריכים.",
  goods_receipt_header: "כותרות תעודות קליטה. אין בהן פריט או כמות, והסטטוס שלהן אינו סוג הזמנה.",
  goods_receipt_line: "שורות תעודות קליטה מסונכרנות, אבל עמודות הפריט, הכמות והקישור לכותרת עוד לא זוהו ב-BINA. הן נספרות בלבד.",
  supplier_commitment_line: "שורות ספק נוספות מ-BINA. המשמעות והעמודות עוד לא אומתו, ולכן הן נספרות בלבד.",
  purchase_order_line: "הזמנות רכש עדיין לא מסונכרנות מ-BINA.",
};
// Exceptions only (R4): a fully synced grain shows no status word.
const statusWord: Record<ProcurementCheckGrain["status"], { tone: "due" | "muted" | null; label: string }> = {
  synced: { tone: null, label: "מסונכרן" },
  synced_unmapped: { tone: "due", label: "עמודות לא מזוהות" },
  not_synced: { tone: "muted", label: "לא מסונכרן" },
};
const fields: Array<[keyof ProcurementCheckGrain["missing"], string]> = [
  ["unit", "ללא יחידה"],
  ["quantity", "ללא כמות"],
  ["supplier", "ללא ספק"],
  ["date", "ללא תאריך"],
  ["currency", "ללא מטבע"],
];
const number = (value: number) => value.toLocaleString("he-IL");

export function measureLabel(measure: ProcurementCheckMeasure | undefined) {
  if (!measure) return "—";
  if (measure.status === "not_mapped") return "עמודה לא מזוהה";
  if (measure.status !== "measured") return "לא רלוונטי";
  if (!measure.total) return "אין שורות";
  return `${number(measure.missing)} (${(measure.pct ?? 0).toLocaleString("he-IL", { maximumFractionDigits: 1 })}%)`;
}

export function dateRangeLabel(grain: ProcurementCheckGrain) {
  if (!grain.dateFilterApplied) return "ללא תאריך עסקי";
  if (!grain.firstDate || !grain.lastDate) return "אין שורות בטווח";
  return grain.firstDate === grain.lastDate ? hebrewDate(grain.firstDate) : hebrewDateRange(grain.firstDate, grain.lastDate);
}

export function ProcurementDataCheckTable({ check }: { check: CheckResponse }) {
  return (
    <div className="min-w-0 space-y-3">
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[860px] text-right text-[13px]">
          <thead className="bg-sunken text-[12px] text-muted-foreground">
            <tr>
              <th className="p-2.5 font-medium">סוג נתון</th>
              <th className="p-2.5 font-medium">שורות</th>
              <th className="p-2.5 font-medium">טווח תאריכים בפועל</th>
              {fields.map(([key, label]) => <th key={key} className="p-2.5 font-medium">{label}</th>)}
              <th className="p-2.5 font-medium">עדכון אחרון</th>
              <th className="p-2.5 font-medium">כיסוי</th>
            </tr>
          </thead>
          <tbody>
            {check.grains.map((grain) => (
              <tr key={grain.grain} className="border-t align-top">
                <td className="p-2.5">
                  <span className="flex flex-wrap items-center gap-2 font-medium">
                    {grain.grainLabel}
                    {statusWord[grain.status].tone ? <StatusMark text={statusWord[grain.status].label} tone={statusWord[grain.status].tone ?? "muted"} /> : null}
                  </span>
                  <p className="mt-1 max-w-[260px] text-xs leading-5 text-muted-foreground">{grainNotes[grain.grain] ?? ""}</p>
                </td>
                <td className="p-2.5"><bdi className="num">{grain.rows == null ? "—" : number(grain.rows)}</bdi>{grain.status !== "synced" && grain.rows != null && <p className="text-xs text-muted-foreground">כל השורות המסונכרנות</p>}</td>
                <td className="whitespace-nowrap p-2.5">{dateRangeLabel(grain)}{grain.dateFilterApplied && !!grain.undatedRows && <p className="text-xs text-muted-foreground"><bdi>{number(grain.undatedRows)}</bdi> שורות ללא תאריך מחוץ לטווח</p>}</td>
                {fields.map(([key]) => <td key={key} className="whitespace-nowrap p-2.5"><bdi>{measureLabel(grain.missing?.[key])}</bdi></td>)}
                <td className="whitespace-nowrap p-2.5">{hebrewTimestamp(grain.latestSync) ?? "—"}</td>
                <td className="whitespace-nowrap p-2.5">{grain.recentWindowSample == null ? "—" : grain.recentWindowSample ? "מדגם אחרון בלבד" : "מלא"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs leading-5 text-muted-foreground">
        כל סוג נתון נספר בנפרד ואין לחבר ביניהם. תעודת קליטה ובקשת רכש אינן הזמנות רכש. &quot;עמודה לא מזוהה&quot; פירושו שהשדה קיים ב-BINA אך עדיין לא זוהה במערכת, ולא שהערך חסר. &quot;מדגם אחרון בלבד&quot; פירושו שהסנכרון קורא רק את השורות האחרונות של הטבלה.
      </p>
    </div>
  );
}

/** The admin-only "טכני" drawer body (spec §5.12: the matrix leaves the main flow). Loads on open, GET only. */
export function ProcurementDataCheckPanel({ from, to, search }: { from: string; to: string; search: string }) {
  const url = `/api/admin/operations?${new URLSearchParams({ view: "procurement-check", from, to, search })}`;
  const { data, loading, error, retry } = useJson<CheckResponse>(url, { errorText: "לא הצלחנו להריץ את הבדיקה." });
  return (
    <div className="space-y-3">
      <p className="text-[13px] text-muted-foreground">
        {hebrewDateRange(from, to)}{search ? ` · חיפוש: ${search}` : ""}
      </p>
      {loading ? <SkeletonRows count={6} variant="compact" /> : null}
      {error ? <InlineError text={error} onRetry={retry} /> : null}
      {data ? <ProcurementDataCheckTable check={data} /> : null}
    </div>
  );
}
