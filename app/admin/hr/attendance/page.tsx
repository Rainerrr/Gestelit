"use client";

import { useState, type ChangeEvent } from "react";
import Link from "next/link";
import { CalendarClock } from "lucide-react";
import type { DateRange } from "react-day-picker";
import { parseISO } from "date-fns";
import { AdminLayout } from "@/app/admin/_components/admin-layout";
import { useAdminGuard } from "@/hooks/useAdminGuard";
import { usePortal } from "@/contexts/PortalContext";
import { canAccessHr } from "@/lib/auth/hr-access";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatClockHe, formatMinutesHe, type DeviationStatus } from "@/lib/labor/labor-math";
import type { WorkerDayRow } from "@/lib/labor/reconciliation";
import { CSV_ERROR_LABELS } from "@/lib/labor/attendance-csv";
import { hebrewDate } from "@/lib/format/hebrew";
import {
  DataGrid,
  EmptyState,
  GROSS_SOURCE_LABELS,
  LaborHeader,
  RangeBar,
  StatusDot,
  Td,
  Th,
  defaultRange,
  formatNumberHe,
  rangeKeys,
  useLaborData,
  type TabOption,
} from "@/app/admin/reports/labor/_components/labor-ui";

type TabId = "recon" | "import" | "rates" | "settings";
const TABS: TabOption<TabId>[] = [
  { id: "recon", label: "התאמת נוכחות" },
  { id: "import", label: "ייבוא קובץ נוכחות" },
  { id: "rates", label: "תעריפים ומזהים" },
  { id: "settings", label: "ספי סטייה" },
];

type Settings = { ignorePct: number; alertPct: number; lowOutputPct: number; updatedAt: string | null };
type AttendanceRow = WorkerDayRow & {
  deviation_pct: number | null;
  status: DeviationStatus;
  notified_at: string | null;
};

const STATUS_VIEW: Record<DeviationStatus, { tone: "ok" | "watch" | "alert" | "muted"; label: string }> = {
  ok: { tone: "ok", label: "תקין" },
  watch: { tone: "watch", label: "לבדיקה" },
  alert: { tone: "alert", label: "חריגה" },
  no_clock: { tone: "muted", label: "אין נוכחות" },
};

const sendJson = async (url: string, method: "POST" | "PUT", body: unknown) => {
  const response = await fetch(url, {
    method,
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "REQUEST_FAILED");
  return payload;
};

const ReconTab = ({ range }: { range: { from: string; to: string } }) => {
  const [revision, setRevision] = useState(0);
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const { data, loading, error } = useLaborData<{ settings: Settings; rows: AttendanceRow[] }>(
    `/api/admin/hr/attendance?from=${range.from}&to=${range.to}`,
    revision,
  );
  const rows = data?.rows ?? [];

  const handleReconcile = async () => {
    setRunning(true);
    setMessage(null);
    try {
      const result = await sendJson("/api/admin/hr/attendance/reconcile", "POST", range);
      setMessage(
        `נבדקו ${result.checked} ימי עבודה, ${result.alerts} בחריגה, נשלחו ${result.notified} התראות חדשות` +
          (result.notifyFailed > 0 ? ` (${result.notifyFailed} התראות לא נשלחו)` : "") +
          ".",
      );
      setRevision((v) => v + 1);
    } catch {
      setMessage("ההתאמה לא הושלמה. נסו שוב.");
    } finally {
      setRunning(false);
    }
  };

  return (
    <section className="space-y-3" aria-label="התאמת נוכחות">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          סטייה = חלק מזמן הנוכחות שלא היה עבודה בתחנה.
          {data ? ` עד ${formatNumberHe(data.settings.ignorePct)}% תקין, מעל ${formatNumberHe(data.settings.ignorePct)}% לבדיקה, מ-${formatNumberHe(data.settings.alertPct)}% חריגה עם התראה.` : ""}
          {" "}התראות נשלחות רק על ימים שהסתיימו.
        </p>
        <Button variant="outline" onClick={() => void handleReconcile()} disabled={running}>
          {running ? "מריץ התאמה…" : "הרצת התאמה ושליחת התראות"}
        </Button>
      </div>
      {message && <p role="status" className="text-sm">{message}</p>}
      <div role="status" className="text-sm text-muted-foreground">
        {error ? <span className="text-destructive">{error}</span> : loading ? "טוען נתונים…" : null}
      </div>
      {!loading && !error && rows.length === 0 && <EmptyState>אין נתוני נוכחות או עבודה בטווח שנבחר.</EmptyState>}
      {rows.length > 0 && (
        <DataGrid label="התאמת נוכחות">
          <thead>
            <tr>
              <Th>תאריך</Th><Th>עובד</Th><Th>מקור</Th><Th>כניסה</Th><Th>יציאה</Th><Th>נוכחות</Th>
              <Th>בתחנה</Th><Th>ייצור (נטו)</Th><Th>סטייה</Th><Th>מצב</Th><Th>התראה</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const view = STATUS_VIEW[row.status];
              return (
                <tr key={`${row.worker_id}-${row.work_date}`} className="hover:bg-muted/40">
                  <Td>{hebrewDate(row.work_date)}</Td>
                  <Td><span className="font-medium">{row.worker_name}</span> <span className="text-xs text-muted-foreground"><bdi>{row.worker_code}</bdi></span></Td>
                  <Td>{row.gross_source ? GROSS_SOURCE_LABELS[row.gross_source] : "—"}</Td>
                  <Td>{formatClockHe(row.clock_in_at)}</Td>
                  <Td>{formatClockHe(row.clock_out_at)}</Td>
                  <Td>{formatMinutesHe(row.gross_seconds)}</Td>
                  <Td>{formatMinutesHe(row.station_seconds)}</Td>
                  <Td>{formatMinutesHe(row.production_seconds)}</Td>
                  <Td>{row.deviation_pct === null ? "—" : `${formatNumberHe(row.deviation_pct, 1)}%`}</Td>
                  <Td><StatusDot tone={view.tone} label={view.label} /></Td>
                  <Td>{row.notified_at ? "נשלחה" : "—"}</Td>
                </tr>
              );
            })}
          </tbody>
        </DataGrid>
      )}
    </section>
  );
};

const ImportTab = () => {
  const [fileName, setFileName] = useState<string | null>(null);
  const [csv, setCsv] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ valid: number; errors: { line: number; error: string; worker?: string }[] } | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    setPreview(null);
    setResult(null);
    if (!file) return;
    if (file.size > 1_000_000) {
      setResult("הקובץ גדול מדי (עד 1MB).");
      return;
    }
    setFileName(file.name);
    const text = await file.text();
    setCsv(text);
    setBusy(true);
    try {
      const payload = await sendJson("/api/admin/hr/attendance/import", "POST", { csv: text, dryRun: true });
      setPreview({ valid: payload.valid, errors: payload.errors });
    } catch {
      setResult("לא הצלחנו לקרוא את הקובץ.");
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async () => {
    if (!csv) return;
    setBusy(true);
    try {
      const payload = await sendJson("/api/admin/hr/attendance/import", "POST", { csv, dryRun: false });
      setPreview({ valid: payload.written, errors: payload.errors });
      setResult(`נשמרו ${payload.written} רשומות נוכחות${payload.workDates.length ? ` לימים ${payload.workDates.map((d: string) => hebrewDate(d)).join(", ")}` : ""}. ייבוא חוזר של אותו קובץ לא יוצר כפילויות.`);
    } catch {
      setResult("הייבוא נכשל. לא נשמר דבר מעבר למה שדווח.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="max-w-3xl space-y-4" aria-label="ייבוא קובץ נוכחות">
      <p className="text-sm leading-6 text-muted-foreground">
        לפיילוט, עד שיהיה חיבור ישיר לקונקטים: קובץ CSV עם עמודות &quot;קוד עובד&quot; (או &quot;מזהה עובד&quot; כפי שמוגדר בתעריפים ומזהים), &quot;תאריך&quot;, &quot;כניסה&quot; ו&quot;יציאה&quot;. שעות לפי שעון ישראל. יציאה מוקדמת מהכניסה נחשבת למחרת (משמרת לילה).
      </p>
      <div className="space-y-1.5">
        <Label htmlFor="attendance-csv">קובץ נוכחות</Label>
        <Input id="attendance-csv" type="file" accept=".csv,text/csv" onChange={(e) => void handleFile(e)} disabled={busy} />
      </div>
      {busy && <p role="status" className="text-sm text-muted-foreground">מעבד…</p>}
      {preview && (
        <div className="space-y-2">
          <p className="text-sm">
            {fileName}: {preview.valid} שורות תקינות{preview.errors.length > 0 ? `, ${preview.errors.length} שורות עם בעיה` : ""}.
          </p>
          {preview.errors.length > 0 && (
            <DataGrid label="שורות עם בעיה">
              <thead><tr><Th>שורה</Th><Th>בעיה</Th><Th>עובד</Th></tr></thead>
              <tbody>
                {preview.errors.slice(0, 50).map((e) => (
                  <tr key={`${e.line}-${e.error}`}><Td>{e.line}</Td><Td>{CSV_ERROR_LABELS[e.error] ?? "שורה לא תקינה"}</Td><Td><bdi>{e.worker ?? ""}</bdi></Td></tr>
                ))}
              </tbody>
            </DataGrid>
          )}
          {!result && preview.valid > 0 && (
            <Button variant="outline" onClick={() => void handleImport()} disabled={busy}>
              ייבוא {preview.valid} שורות
            </Button>
          )}
        </div>
      )}
      {result && <p role="status" className="text-sm">{result}</p>}
    </section>
  );
};

type RateWorker = {
  id: string;
  fullName: string;
  workerCode: string;
  department: string | null;
  externalHrId: string | null;
  hourlyRate: number | null;
};

const RateRow = ({ worker, onSaved }: { worker: RateWorker; onSaved: (message: string) => void }) => {
  const [rate, setRate] = useState(worker.hourlyRate === null ? "" : String(worker.hourlyRate));
  const [hrId, setHrId] = useState(worker.externalHrId ?? "");
  const [saving, setSaving] = useState(false);
  const changed = rate !== (worker.hourlyRate === null ? "" : String(worker.hourlyRate)) || hrId !== (worker.externalHrId ?? "");

  const handleSave = async () => {
    setSaving(true);
    try {
      const body: Record<string, unknown> = { workerId: worker.id };
      if (hrId !== (worker.externalHrId ?? "")) body.externalHrId = hrId.trim() || null;
      if (rate.trim() !== "" && rate !== String(worker.hourlyRate ?? "")) body.hourlyRate = Number(rate);
      await sendJson("/api/admin/hr/rates", "POST", body);
      onSaved(`נשמר עבור ${worker.fullName}.`);
    } catch (error) {
      onSaved(error instanceof Error && error.message === "EXTERNAL_ID_TAKEN" ? "המזהה כבר משויך לעובד אחר." : "השמירה נכשלה.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <tr className="hover:bg-muted/40">
      <Td><span className="font-medium">{worker.fullName}</span> <span className="text-xs text-muted-foreground"><bdi>{worker.workerCode}</bdi></span></Td>
      <Td>{worker.department ?? "—"}</Td>
      <Td>
        <Input aria-label={`תעריף לשעה ${worker.fullName}`} inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} className="h-8 w-28" placeholder="₪ לשעה" />
      </Td>
      <Td>
        <Input aria-label={`מזהה עובד בשעון הנוכחות ${worker.fullName}`} value={hrId} onChange={(e) => setHrId(e.target.value)} className="h-8 w-36" dir="ltr" />
      </Td>
      <Td>
        <Button variant="outline" size="sm" disabled={!changed || saving} onClick={() => void handleSave()}>
          {saving ? "שומר…" : "שמירה"}
        </Button>
      </Td>
    </tr>
  );
};

const RatesTab = () => {
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const { data, loading, error } = useLaborData<{ workers: RateWorker[] }>("/api/admin/hr/rates", revision);
  return (
    <section className="space-y-3" aria-label="תעריפים ומזהים">
      <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
        תעריף שעה משמש לחישוב עלות עבודה לפק״ע ונראה רק למורשי משאבי אנוש. שינוי תעריף נשמר מהיום והלאה; ימים קודמים נשארים בתעריף הקודם.
        מזהה העובד בשעון הנוכחות משמש להתאמת קובץ נוכחות או קונקטים לעובד.
      </p>
      {message && <p role="status" className="text-sm">{message}</p>}
      <div role="status" className="text-sm text-muted-foreground">
        {error ? <span className="text-destructive">{error}</span> : loading ? "טוען נתונים…" : null}
      </div>
      {data && data.workers.length === 0 && <EmptyState>אין עובדים פעילים.</EmptyState>}
      {data && data.workers.length > 0 && (
        <DataGrid label="תעריפים ומזהים">
          <thead><tr><Th>עובד</Th><Th>מחלקה</Th><Th>תעריף לשעה (₪)</Th><Th>מזהה בשעון הנוכחות</Th><Th><span className="sr-only">פעולה</span></Th></tr></thead>
          <tbody>
            {data.workers.map((w) => (
              <RateRow key={`${w.id}-${revision}`} worker={w} onSaved={(m) => { setMessage(m); setRevision((v) => v + 1); }} />
            ))}
          </tbody>
        </DataGrid>
      )}
    </section>
  );
};

const SettingsForm = ({ initial }: { initial: Settings }) => {
  const [ignorePct, setIgnorePct] = useState(String(initial.ignorePct));
  const [alertPct, setAlertPct] = useState(String(initial.alertPct));
  const [lowOutputPct, setLowOutputPct] = useState(String(initial.lowOutputPct));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const handleSave = async () => {
    setSaving(true);
    setMessage(null);
    try {
      await sendJson("/api/admin/hr/settings", "PUT", {
        ignorePct: Number(ignorePct),
        alertPct: Number(alertPct),
        lowOutputPct: Number(lowOutputPct),
      });
      setMessage("הספים נשמרו. ההתאמה הבאה תשתמש בהם.");
    } catch (err) {
      const code = err instanceof Error ? err.message : "";
      setMessage(code === "IGNORE_ABOVE_ALERT" ? "סף ההתעלמות חייב להיות נמוך מסף ההתראה." : "ערכים לא תקינים. השתמשו באחוזים בין 0 ל-100.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="ignore-pct">סטייה תקינה עד (%)</Label>
          <Input id="ignore-pct" inputMode="decimal" value={ignorePct} onChange={(e) => setIgnorePct(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="alert-pct">התראה מ- (%)</Label>
          <Input id="alert-pct" inputMode="decimal" value={alertPct} onChange={(e) => setAlertPct(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="low-output-pct">תפוקה נמוכה מתחת ל- (% מהקצב המדורג)</Label>
          <Input id="low-output-pct" inputMode="decimal" value={lowOutputPct} onChange={(e) => setLowOutputPct(e.target.value)} />
        </div>
      </div>
      <Button variant="outline" onClick={() => void handleSave()} disabled={saving}>
        {saving ? "שומר…" : "שמירת ספים"}
      </Button>
      {message && <p role="status" className="text-sm">{message}</p>}
    </>
  );
};

const SettingsTab = () => {
  const { data, loading, error } = useLaborData<{ settings: Settings }>("/api/admin/hr/settings");
  return (
    <section className="max-w-xl space-y-4" aria-label="ספי סטייה">
      <p className="text-sm leading-6 text-muted-foreground">גסטליט מחליטה מה תקין. ברירת המחדל מהפגישה: עד 10% לא להתריע, מ-50% להתריע.</p>
      <div role="status" className="text-sm text-muted-foreground">
        {error ? <span className="text-destructive">{error}</span> : loading ? "טוען נתונים…" : null}
      </div>
      {data && <SettingsForm initial={data.settings} />}
    </section>
  );
};

const initialRange = (): DateRange | undefined => {
  // Deep link from an attendance_deviation notification: ?date=YYYY-MM-DD
  if (typeof window !== "undefined") {
    const date = new URLSearchParams(window.location.search).get("date");
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      const day = parseISO(date);
      return { from: day, to: day };
    }
  }
  return defaultRange(7);
};

export default function AttendancePage() {
  const { hasAccess } = useAdminGuard();
  const { user } = usePortal();
  const [tab, setTab] = useState<TabId>("recon");
  const [range, setRange] = useState<DateRange | undefined>(initialRange);

  if (!hasAccess) return null;
  const keys = rangeKeys(range);

  return (
    <AdminLayout
      header={
        <LaborHeader
          icon={CalendarClock}
          title="נוכחות והתאמה"
          tabs={canAccessHr(user) ? TABS : undefined}
          activeTab={tab}
          onTabChange={setTab}
          actions={<Link href="/admin/reports/labor" className="text-sm text-foreground underline underline-offset-4">שעות עבודה ועלות</Link>}
        />
      }
    >
      <div dir="rtl" className="space-y-4">
        {!canAccessHr(user) ? (
          <EmptyState>נתוני נוכחות ותעריפים זמינים למורשי משאבי אנוש בלבד.</EmptyState>
        ) : tab === "recon" ? (
          <>
            <RangeBar value={range} onChange={setRange} />
            {keys ? <ReconTab range={keys} /> : <EmptyState>בחרו טווח תאריכים.</EmptyState>}
          </>
        ) : tab === "import" ? (
          <ImportTab />
        ) : tab === "rates" ? (
          <RatesTab />
        ) : (
          <SettingsTab />
        )}
      </div>
    </AdminLayout>
  );
}
