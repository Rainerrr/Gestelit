"use client";

import { useState, type ChangeEvent } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { EmptyLine, InlineError, SkeletonRows } from "@/components/kit/data/states";
import { IdCell } from "@/components/kit/data/cells";
import { cn } from "@/lib/utils";
import { date } from "@/lib/format/display";
import { CSV_ERROR_LABELS } from "@/lib/labor/attendance-csv";
import { sendJson, useJson } from "@/app/admin/hr/labor/_components/hr-data";
import type { HrSettings } from "./attendance-model";

/**
 * Attendance settings (§5.18, `?settings=1`): one sheet from the left with the import file, rates and IDs, and
 * the deviation thresholds. Rates and thresholds save together with ONE button (not one per row).
 */

type RateWorker = { id: string; fullName: string; workerCode: string; department: string | null; externalHrId: string | null; hourlyRate: number | null };

const sectionTitle = "text-[15px] font-semibold";

function ImportSection({ onImported }: { onImported: (message: string) => void }) {
  const [fileName, setFileName] = useState<string | null>(null);
  const [csv, setCsv] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ valid: number; errors: { line: number; error: string; worker?: string }[] } | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    setPreview(null);
    setMessage(null);
    if (!file) return;
    if (file.size > 1_000_000) {
      setMessage("הקובץ גדול מדי (עד 1MB).");
      return;
    }
    setFileName(file.name);
    const text = await file.text();
    setCsv(text);
    setBusy(true);
    try {
      const payload = await sendJson<{ valid: number; errors: { line: number; error: string; worker?: string }[] }>("/api/admin/hr/attendance/import", "POST", { csv: text, dryRun: true });
      setPreview({ valid: payload.valid, errors: payload.errors });
    } catch {
      setMessage("לא הצלחנו לקרוא את הקובץ.");
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async () => {
    if (!csv) return;
    setBusy(true);
    try {
      const payload = await sendJson<{ written: number; errors: { line: number; error: string; worker?: string }[]; workDates: string[] }>("/api/admin/hr/attendance/import", "POST", { csv, dryRun: false });
      setPreview({ valid: payload.written, errors: payload.errors });
      const days = payload.workDates.length ? ` לימים ${payload.workDates.map((d) => date(d)).join(", ")}` : "";
      setMessage(`נשמרו ${payload.written} רשומות נוכחות${days}. ייבוא חוזר של אותו קובץ לא יוצר כפילויות.`);
      onImported(`יובאו ${payload.written} רשומות נוכחות.`);
      setCsv(null);
    } catch {
      setMessage("הייבוא נכשל. לא נשמר דבר מעבר למה שדווח.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="settings-import" className="space-y-3">
      <h3 id="settings-import" className={sectionTitle}>ייבוא קובץ נוכחות</h3>
      <p className="text-[13px] leading-5 text-muted-foreground">
        CSV עם העמודות &quot;קוד עובד&quot; (או &quot;מזהה עובד&quot;), &quot;תאריך&quot;, &quot;כניסה&quot; ו&quot;יציאה&quot;, בשעון ישראל. יציאה מוקדמת מהכניסה נחשבת למחרת.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <input id="attendance-csv" type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => void handleFile(e)} disabled={busy} />
        <label htmlFor="attendance-csv" className={buttonVariants({ variant: "outline", size: "sm", className: busy ? "pointer-events-none opacity-50" : "cursor-pointer" })}>
          בחירת קובץ
        </label>
        <span className="truncate text-[13px] text-muted-foreground">{busy ? "מעבד…" : fileName ?? "לא נבחר קובץ"}</span>
      </div>
      {preview ? (
        <div className="space-y-2 text-[13px]">
          <p>
            <span className="num">{preview.valid}</span> שורות תקינות
            {preview.errors.length > 0 ? <span className="text-due"> · <span className="num">{preview.errors.length}</span> שורות עם בעיה</span> : null}
          </p>
          {preview.errors.length > 0 ? (
            <ul className="max-w-full divide-y rounded-lg border text-[13px]">
              {preview.errors.slice(0, 20).map((e) => (
                <li key={`${e.line}-${e.error}`} className="flex gap-3 px-3 py-1.5">
                  <span className="num w-12 shrink-0 text-muted-foreground">שורה {e.line}</span>
                  <span className="min-w-0 flex-1">{CSV_ERROR_LABELS[e.error] ?? "שורה לא תקינה"}</span>
                  {e.worker ? <bdi dir="ltr" className="num text-muted-foreground">{e.worker}</bdi> : null}
                </li>
              ))}
            </ul>
          ) : null}
          {csv && preview.valid > 0 ? (
            <Button variant="outline" size="sm" onClick={() => void handleImport()} disabled={busy}>
              ייבוא <span className="num">{preview.valid}</span> שורות
            </Button>
          ) : null}
        </div>
      ) : null}
      {message ? <p role="status" className="text-[13px]">{message}</p> : null}
    </section>
  );
}

type Draft = { rate: string; hrId: string };

function SettingsBody({ onDone }: { onDone: (message: string) => void }) {
  const [revision, setRevision] = useState(0);
  const rates = useJson<{ workers: RateWorker[] }>("/api/admin/hr/rates", revision);
  const settings = useJson<{ settings: HrSettings }>("/api/admin/hr/settings", revision);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [thresholds, setThresholds] = useState<{ ignorePct: string; alertPct: string; lowOutputPct: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: "ok" | "error" } | null>(null);

  const workers = rates.data?.workers ?? [];
  const base = settings.data?.settings;
  const currentThresholds = thresholds ?? (base ? { ignorePct: String(base.ignorePct), alertPct: String(base.alertPct), lowOutputPct: String(base.lowOutputPct) } : null);

  const original = (worker: RateWorker): Draft => ({ rate: worker.hourlyRate === null ? "" : String(worker.hourlyRate), hrId: worker.externalHrId ?? "" });
  const draftOf = (worker: RateWorker) => drafts[worker.id] ?? original(worker);
  const changedWorkers = workers.filter((worker) => {
    const draft = draftOf(worker);
    const before = original(worker);
    return draft.rate !== before.rate || draft.hrId !== before.hrId;
  });
  const thresholdsChanged = Boolean(base && thresholds && (Number(thresholds.ignorePct) !== base.ignorePct || Number(thresholds.alertPct) !== base.alertPct || Number(thresholds.lowOutputPct) !== base.lowOutputPct));
  const changeCount = changedWorkers.length + (thresholdsChanged ? 1 : 0);

  const handleSave = async () => {
    setSaving(true);
    setMessage(null);
    const failures: string[] = [];
    if (thresholdsChanged && thresholds) {
      try {
        await sendJson("/api/admin/hr/settings", "PUT", { ignorePct: Number(thresholds.ignorePct), alertPct: Number(thresholds.alertPct), lowOutputPct: Number(thresholds.lowOutputPct) });
      } catch (err) {
        failures.push(err instanceof Error && err.message === "IGNORE_ABOVE_ALERT" ? "סף ההתעלמות חייב להיות נמוך מסף ההתראה" : "ספי הסטייה לא תקינים (אחוזים בין 0 ל-100)");
      }
    }
    for (const worker of changedWorkers) {
      const draft = draftOf(worker);
      const before = original(worker);
      const body: Record<string, unknown> = { workerId: worker.id };
      if (draft.hrId !== before.hrId) body.externalHrId = draft.hrId.trim() || null;
      if (draft.rate.trim() !== "" && draft.rate !== before.rate) {
        const rate = Number(draft.rate);
        if (!Number.isFinite(rate) || rate < 0) {
          failures.push(`${worker.fullName}: תעריף לא תקין`);
          continue;
        }
        body.hourlyRate = rate;
      }
      try {
        await sendJson("/api/admin/hr/rates", "POST", body);
      } catch (err) {
        failures.push(`${worker.fullName}: ${err instanceof Error && err.message === "EXTERNAL_ID_TAKEN" ? "המזהה כבר משויך לעובד אחר" : "השמירה נכשלה"}`);
      }
    }
    setSaving(false);
    setDrafts({});
    setThresholds(null);
    setRevision((n) => n + 1);
    if (failures.length) setMessage({ text: `לא נשמר: ${failures.join(" · ")}`, tone: "error" });
    else onDone(`נשמרו ${changeCount} שינויים. ההתאמה הבאה תשתמש בהם.`);
  };

  const thresholdField = (key: "ignorePct" | "alertPct" | "lowOutputPct", label: string) => (
    <div className="space-y-1">
      <Label htmlFor={`threshold-${key}`} className="text-[12px] text-muted-foreground">{label}</Label>
      <Input
        id={`threshold-${key}`}
        inputMode="decimal"
        dir="ltr"
        className="num text-end"
        value={currentThresholds?.[key] ?? ""}
        disabled={!currentThresholds}
        onChange={(e) => currentThresholds && setThresholds({ ...currentThresholds, [key]: e.target.value })}
      />
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-4">
        <ImportSection onImported={(text) => { setRevision((n) => n + 1); onDone(text); }} />

        <section aria-labelledby="settings-thresholds" className="space-y-3 border-t pt-4">
          <h3 id="settings-thresholds" className={sectionTitle}>ספי סטייה</h3>
          <p className="text-[13px] text-muted-foreground">סטייה = חלק מזמן הנוכחות שלא היה עבודה בתחנה. התראות נשלחות רק על ימים שהסתיימו.</p>
          {settings.error ? <InlineError text={settings.error} onRetry={settings.retry} /> : (
            <div className="grid grid-cols-3 gap-3">
              {thresholdField("ignorePct", "תקין עד (%)")}
              {thresholdField("alertPct", "התראה מ- (%)")}
              {thresholdField("lowOutputPct", "תפוקה נמוכה מתחת ל- (% מהתקן)")}
            </div>
          )}
        </section>

        <section aria-labelledby="settings-rates" className="space-y-3 border-t pt-4">
          <h3 id="settings-rates" className={sectionTitle}>
            תעריפים ומזהים {workers.length ? <span className="text-[13px] font-normal text-muted-foreground">({workers.length})</span> : null}
          </h3>
          <p className="text-[13px] text-muted-foreground">תעריף חדש חל מהיום; ימים קודמים נשארים בתעריף הקודם. המזהה בשעון הנוכחות מתאים קובץ או קונקטים לעובד.</p>
          {rates.error ? <InlineError text={rates.error} onRetry={rates.retry} /> : rates.loading ? (
            <div className="rounded-lg border"><SkeletonRows count={6} variant="row" /></div>
          ) : workers.length === 0 ? (
            <div className="rounded-lg border"><EmptyLine text="אין עובדים פעילים. עובדים מוגדרים במסך עובדים." /></div>
          ) : (
            <table className="w-full table-fixed border-collapse rounded-lg border text-[13px]">
              <caption className="sr-only">תעריפים ומזהים</caption>
              <thead className="bg-sunken">
                <tr className="border-b border-rule-strong">
                  <th scope="col" className="h-9 px-3 text-start text-[12px] font-semibold text-muted-foreground">עובד</th>
                  <th scope="col" className="h-9 w-28 px-3 text-end text-[12px] font-semibold text-muted-foreground">₪ לשעה</th>
                  <th scope="col" className="h-9 w-36 px-3 text-start text-[12px] font-semibold text-muted-foreground">מזהה בשעון</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {workers.map((worker) => {
                  const draft = draftOf(worker);
                  const changed = changedWorkers.includes(worker);
                  return (
                    <tr key={worker.id} className={cn("h-11", changed && "bg-primary-tint")}>
                      <td className="truncate px-3">
                        {worker.fullName} <IdCell value={worker.workerCode} className="text-[12px] text-muted-foreground" />
                      </td>
                      <td className="px-2">
                        <Input aria-label={`תעריף לשעה ${worker.fullName}`} inputMode="decimal" dir="ltr" className="h-8 num text-end" value={draft.rate} placeholder="—" onChange={(e) => setDrafts({ ...drafts, [worker.id]: { ...draft, rate: e.target.value } })} />
                      </td>
                      <td className="px-2">
                        <Input aria-label={`מזהה בשעון הנוכחות ${worker.fullName}`} dir="ltr" className="h-8" value={draft.hrId} onChange={(e) => setDrafts({ ...drafts, [worker.id]: { ...draft, hrId: e.target.value } })} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
      </div>
      <footer className="flex flex-wrap items-center gap-3 border-t px-5 py-3">
        <Button onClick={() => void handleSave()} disabled={saving || changeCount === 0}>
          {saving ? "שומר…" : changeCount ? `שמירת ${changeCount} שינויים` : "שמירה"}
        </Button>
        {message ? <p role="alert" className={cn("min-w-0 flex-1 text-[13px]", message.tone === "error" ? "text-late" : "text-foreground")}>{message.text}</p> : null}
      </footer>
    </div>
  );
}

export function AttendanceSettingsSheet({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (open: boolean) => void; onDone: (message: string) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="left" dir="rtl" className="flex w-full flex-col gap-0 p-0 sm:max-w-[560px]">
        <div className="border-b px-5 py-4 pe-14">
          <SheetTitle className="text-[17px] font-semibold">הגדרות נוכחות</SheetTitle>
          <SheetDescription className="text-[13px] text-muted-foreground">ייבוא, תעריפים ומזהים, ספי סטייה</SheetDescription>
        </div>
        {open ? <SettingsBody onDone={onDone} /> : null}
      </SheetContent>
    </Sheet>
  );
}
