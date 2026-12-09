"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DetailDrawer } from "@/components/kit/data/detail-drawer";
import { DataTable, type DataColumn } from "@/components/kit/data/data-table";
import { Duration, IdCell, Num, Pct } from "@/components/kit/data/cells";
import { EmptyLine } from "@/components/kit/data/states";
import { time, weekdayDate, hm, date } from "@/lib/format/display";
import { jerusalemDayStartIso } from "@/lib/complaints/filters";
import { CLOCK_IN_ERROR_LABELS } from "@/lib/labor/clock-in-correction";
import { sendJson, useJson } from "@/app/admin/hr/labor/_components/hr-data";
import { isOnShift, minutesOf, netShare, SOURCE_LABELS, type DecoratedRow } from "./attendance-model";

type DaySession = {
  id: string;
  jobNumber: string;
  stationName: string;
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  productionTimeSeconds: number;
  forcedClosedAt: string | null;
};

const israelClock = (value: string | null) => (value ? time(value) : "");

const SESSION_COLUMNS: DataColumn<DaySession>[] = [
  { key: "station", header: "תחנה", cell: (s) => s.stationName || "—" },
  { key: "job", header: "פק״ע", width: 72, cell: (s) => <IdCell value={s.jobNumber} /> },
  { key: "span", header: "שעות", width: 96, cell: (s) => <span className="num">{time(s.startedAt)}–{time(s.endedAt)}</span> },
  { key: "duration", header: "משך (ש:ד)", width: 72, numeric: true, cell: (s) => <Duration minutes={s.durationSeconds / 60} /> },
];

/** HR correction of the in-app clock-in (Q11). The first recorded time and the reason are kept on the row. */
function ClockInForm({ row, onSaved }: { row: DecoratedRow; onSaved: (message: string) => void }) {
  const [value, setValue] = useState(israelClock(row.app_clock_in_at) || "07:00");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      await sendJson("/api/admin/hr/attendance/clock-in", "PUT", { workerId: row.worker_id, workDate: row.work_date, time: value, note });
      onSaved(`שעת הכניסה של ${row.worker_name} ב-${date(row.work_date)} עודכנה ל-${value}.`);
    } catch (err) {
      const code = err instanceof Error ? err.message : "";
      setError(CLOCK_IN_ERROR_LABELS[code] ?? "השמירה לא הצליחה. נסו שוב.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-label="תיקון שעת כניסה" className="space-y-3 border-t pt-4">
      <h3 className="text-[13px] font-semibold">{row.gross_source === "app" ? "תיקון שעת כניסה" : "הוספת שעת כניסה"}</h3>
      <div className="grid grid-cols-[112px_minmax(0,1fr)] gap-3">
        <div className="space-y-1">
          <Label htmlFor="drawer-clock-in" className="text-[12px] text-muted-foreground">שעת כניסה</Label>
          <Input id="drawer-clock-in" type="time" dir="ltr" value={value} onChange={(e) => setValue(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="drawer-clock-note" className="text-[12px] text-muted-foreground">סיבת התיקון</Label>
          <Input id="drawer-clock-note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="למשל: הגיע ב-07:00 ושכח לסמן" />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" size="sm" onClick={() => void handleSave()} disabled={saving || note.trim().length < 2}>
          {saving ? "שומר…" : "שמירת התיקון"}
        </Button>
        <span className="text-[12px] text-muted-foreground">השעה המקורית, מי תיקן ומתי נשמרים לביקורת.</span>
      </div>
      <p className="text-[12px] text-muted-foreground">היציאה באפליקציה נרשמת ביציאה מהמערכת, ואם אין, לפי הפעולה האחרונה של העובד. אין לה תיקון במסך הזה.</p>
      {error ? <p role="alert" className="text-[13px] text-late">{error}</p> : null}
    </section>
  );
}

export function AttendanceDrawer({ row, onClose, onSaved }: { row: DecoratedRow | null; onClose: () => void; onSaved: (message: string) => void }) {
  const sessionsUrl = row
    ? `/api/admin/dashboard/recent-sessions?workerId=${encodeURIComponent(row.worker_id)}&since=${encodeURIComponent(jerusalemDayStartIso(row.work_date))}&until=${encodeURIComponent(jerusalemDayStartIso(row.work_date, 1))}&limit=40`
    : null;
  const sessions = useJson<{ sessions: DaySession[] }>(sessionsUrl);
  if (!row) return null;

  const open = isOnShift(row.exception);
  const share = netShare(row.gross_seconds, row.station_seconds);
  const correctable = row.gross_source === "app" || row.gross_source === null;
  const list = [...(sessions.data?.sessions ?? [])].sort((a, b) => a.startedAt.localeCompare(b.startedAt));

  return (
    <DetailDrawer
      open
      onClose={onClose}
      title={`${row.worker_name} · ${weekdayDate(row.work_date)}`}
      headline={
        <span>
          נטו {hm(minutesOf(row.station_seconds))}
          <span className="text-muted-foreground"> · ברוטו {open ? "במשמרת" : hm(minutesOf(row.gross_seconds))}</span>
        </span>
      }
      warning={row.exception && row.exception.flagged ? row.exception.text : undefined}
      facts={[
        { label: "מספר עובד", value: <IdCell value={row.worker_code} /> },
        { label: "תאריך", value: date(row.work_date) },
        { label: "כניסה", value: row.clock_in_at ? <span className="num">{time(row.clock_in_at)}</span> : "חסרה" },
        { label: "יציאה", value: open ? "במשמרת" : row.clock_out_at ? <span className="num">{time(row.clock_out_at)}</span> : "חסרה" },
        { label: "נטו מתוך ברוטו", value: share === null ? null : <Pct value={share} /> },
        { label: "סטייה", value: row.deviation_pct === null ? null : <Pct value={row.deviation_pct} /> },
        { label: "ייצור (ש:ד)", value: <Duration minutes={minutesOf(row.production_seconds)} /> },
        { label: "הכנה (ש:ד)", value: row.setup_seconds ? <Duration minutes={minutesOf(row.setup_seconds)} /> : null },
        { label: "עצירה (ש:ד)", value: row.stoppage_seconds ? <Duration minutes={minutesOf(row.stoppage_seconds)} /> : null },
        { label: "עד ייצור ראשון (ש:ד)", value: row.first_production_delay_seconds ? <Duration minutes={minutesOf(row.first_production_delay_seconds)} /> : null },
        { label: "יח׳ טובות", value: row.good_units ? <Num value={row.good_units} /> : null },
        { label: "מקור הנוכחות", value: row.gross_source && row.gross_source !== "app" ? SOURCE_LABELS[row.gross_source] : null },
        { label: "התראה", value: row.notified_at ? `נשלחה ${date(row.notified_at)}` : null },
      ]}
      actions={
        <Button asChild variant="outline" size="sm">
          <Link href={`/admin/hr/labor?tab=workers&from=${row.work_date}&to=${row.work_date}&period=custom`}>עלות ותפוקה ביום הזה</Link>
        </Button>
      }
    >
      <section aria-label="משמרות בתחנות" className="space-y-2">
        <h3 className="text-[13px] font-semibold">
          משמרות בתחנות {list.length ? <span className="font-normal text-muted-foreground">({list.length})</span> : null}
        </h3>
        <DataTable
          density="compact"
          columns={SESSION_COLUMNS}
          rows={list}
          rowKey={(s) => s.id}
          rowHref={(s) => `/admin/session/${s.id}`}
          loading={sessions.loading}
          error={sessions.error}
          onRetry={sessions.retry}
          caption="משמרות בתחנות"
          mobileRow={(s) => (
            <div className="flex items-baseline justify-between gap-3 text-[14px]">
              <span className="truncate">{s.stationName} · <IdCell value={s.jobNumber} /></span>
              <span className="num shrink-0 text-muted-foreground">{time(s.startedAt)}–{time(s.endedAt)}</span>
            </div>
          )}
          empty={<EmptyLine text={open ? "משמרות פתוחות יופיעו כאן כשייסגרו." : "לא נרשמו משמרות שהסתיימו ביום הזה."} />}
        />
      </section>
      {correctable ? (
        <ClockInForm key={row.key} row={row} onSaved={onSaved} />
      ) : (
        <p className="border-t pt-4 text-[12px] text-muted-foreground">
          הנוכחות הגיעה מ{SOURCE_LABELS[row.gross_source ?? ""] ?? "שעון הנוכחות"}. תיקון כניסה או יציאה נעשה במקור, והייבוא הבא יעדכן כאן.
        </p>
      )}
    </DetailDrawer>
  );
}
