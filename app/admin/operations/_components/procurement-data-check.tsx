"use client";
import { useState } from "react";
import { ClipboardCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { hebrewDate, hebrewDateRange, hebrewTimestamp } from "@/lib/format/hebrew";
import { cn } from "@/lib/utils";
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
const statusDot: Record<ProcurementCheckGrain["status"], { className: string; label: string }> = {
  synced: { className: "bg-emerald-600", label: "מסונכרן" },
  synced_unmapped: { className: "bg-amber-500", label: "מסונכרן, עמודות לא מזוהות" },
  not_synced: { className: "bg-muted-foreground/50", label: "לא מסונכרן" },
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
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[860px] text-right text-sm">
          <thead className="bg-muted/40 text-xs text-muted-foreground">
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
                  <span className="flex items-center gap-2 font-medium">
                    <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", statusDot[grain.status].className)} />
                    {grain.grainLabel}
                  </span>
                  <span className="sr-only">{statusDot[grain.status].label}</span>
                  <p className="mt-1 max-w-[260px] text-xs leading-5 text-muted-foreground">{grainNotes[grain.grain] ?? ""}</p>
                </td>
                <td className="p-2.5"><bdi>{grain.rows == null ? "—" : number(grain.rows)}</bdi>{grain.status !== "synced" && grain.rows != null && <p className="text-xs text-muted-foreground">כל השורות המסונכרנות</p>}</td>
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

export function ProcurementDataCheckButton({ from, to, search }: { from: string; to: string; search: string }) {
  const [open, setOpen] = useState(false);
  const [check, setCheck] = useState<CheckResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const handleOpen = async () => {
    setOpen(true); setBusy(true); setError(null);
    try {
      const response = await fetch(`/api/admin/operations?${new URLSearchParams({ view: "procurement-check", from, to, search })}`);
      if (!response.ok) throw Error();
      setCheck(await response.json());
    } catch {
      setError("לא הצלחנו להריץ את הבדיקה. בדקו את התאריכים ונסו שוב.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button type="button" variant="outline" className="gap-2" onClick={() => void handleOpen()}>
        <ClipboardCheck size={16} aria-hidden />
        בדיקת נתוני רכש
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-[min(1100px,calc(100vw-32px))] sm:max-w-[min(1100px,calc(100vw-32px))] lg:max-w-[min(1100px,calc(100vw-32px))]" dir="rtl">
          <DialogHeader>
            <DialogTitle>בדיקת נתוני רכש</DialogTitle>
            <DialogDescription>
              {hebrewDateRange(from, to)}{search ? ` · חיפוש: ${search} (פריט וספק בחשבוניות ובבקשות, שם ספק בתעודות קליטה)` : ""}
            </DialogDescription>
          </DialogHeader>
          {busy && <p role="status" className="text-sm text-muted-foreground">בודק נתונים…</p>}
          {error && <p role="alert" className="text-sm">{error}</p>}
          {check && !busy && <ProcurementDataCheckTable check={check} />}
        </DialogContent>
      </Dialog>
    </>
  );
}
