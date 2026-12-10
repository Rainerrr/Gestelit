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
import { CLOCK_OUT_ERROR_LABELS } from "@/lib/labor/clock-in-correction";
import { sendJson, useJson } from "@/app/admin/hr/labor/_components/hr-data";
import { deviationOf, isOnShift, minutesOf, NET_OVER_GROSS_TITLE, netOverGross, netShare, SOURCE_LABELS, type DecoratedRow } from "./attendance-model";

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
  { key: "span", header: "שעות", width: 112, truncate: false, cell: (s) => <bdi dir="ltr" className="num whitespace-nowrap">{time(s.startedAt)}–{time(s.endedAt)}</bdi> },
  { key: "duration", header: "משך (ש:ד)", width: 72, numeric: true, cell: (s) => <Duration minutes={s.durationSeconds / 60} /> },
];

/**
 * HR correction of the in-app day (Q11, §5.18): clock-in and clock-out, one reason, one save. The first recorded
 * time, who corrected it, when and why are kept on the row. Only the fields that changed are sent.
 */
function ClockForm({ row, open, onSaved }: { row: DecoratedRow; open: boolean; onSaved: (message: string) => void }) {
  const initialIn = israelClock(row.app_clock_in_at);
  const initialOut = open || row.gross_source !== "app" ? "" : israelClock(row.clock_out_at);
  const [clockIn, setClockIn] = useState(initialIn || "07:00");
  const [clockOut, setClockOut] = useState(initialOut);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const inChanged = !initialIn || clockIn !== initialIn;
  const outChanged = Boolean(clockOut) && clockOut !== initialOut;
  const outBeforeIn = Boolean(clockOut) && clockOut < clockIn;

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    const body = { workerId: row.worker_id, workDate: row.work_date, note };
    const done: string[] = [];
    try {
      if (inChanged) {
        await sendJson("/api/admin/hr/attendance/clock-in", "PUT", { ...body, time: clockIn });
        done.push(`כניסה ${clockIn}`);
      }
      if (outChanged) {
        await sendJson("/api/admin/hr/attendance/clock-out", "PUT", { ...body, time: clockOut });
        done.push(`יציאה ${clockOut}`);
      }
      onSaved(`${row.worker_name}, ${date(row.work_date)}: ${done.join(" · ")} נשמרו.`);
    } catch (err) {
      const code = err instanceof Error ? err.message : "";
      setError(`${done.length ? `${done.join(" · ")} נשמרו. ` : ""}${CLOCK_OUT_ERROR_LABELS[code] ?? "השמירה לא הצליחה. נסו שוב."}`);
      if (done.length) onSaved(`${row.worker_name}, ${date(row.work_date)}: ${done.join(" · ")} נשמרו.`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-label="תיקון כניסה ויציאה" className="space-y-3 border-t pt-4">
      <h3 className="text-[13px] font-semibold">{row.gross_source === "app" ? "תיקון כניסה ויציאה" : "הוספת כניסה ויציאה"}</h3>
      <div className="grid grid-cols-[96px_96px_minmax(0,1fr)] gap-3">
        <div className="space-y-1">
          <Label htmlFor="drawer-clock-in" className="text-[12px] text-muted-foreground">כניסה</Label>
          <Input id="drawer-clock-in" type="time" dir="ltr" value={clockIn} onChange={(e) => setClockIn(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="drawer-clock-out" className="text-[12px] text-muted-foreground">יציאה</Label>
          <Input id="drawer-clock-out" type="time" dir="ltr" value={clockOut} onChange={(e) => setClockOut(e.target.value)} aria-describedby="drawer-clock-out-hint" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="drawer-clock-note" className="text-[12px] text-muted-foreground">סיבת התיקון</Label>
          <Input id="drawer-clock-note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="למשל: יצא ב-16:30 ושכח לצאת מהמערכת" />
        </div>
      </div>
      <p id="drawer-clock-out-hint" className="text-[12px] text-muted-foreground">
        {initialOut ? "בלי תיקון, היציאה היא היציאה מהמערכת או הפעולה האחרונה של העובד." : "אין יציאה רשומה. אפשר להזין אותה כאן."}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" size="sm" onClick={() => void handleSave()} disabled={saving || note.trim().length < 2 || (!inChanged && !outChanged) || outBeforeIn}>
          {saving ? "שומר…" : "שמירת התיקון"}
        </Button>
        <span className="text-[12px] text-muted-foreground">{outBeforeIn ? "היציאה מוקדמת מהכניסה." : "השעה המקורית, מי תיקן ומתי נשמרים לביקורת."}</span>
      </div>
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
        {
          label: "סטייה",
          value: netOverGross(row.gross_seconds, row.station_seconds)
            ? <span className="text-due" title={NET_OVER_GROSS_TITLE}>נטו מעל ברוטו</span>
            : deviationOf(row) === null ? null : <Pct value={deviationOf(row)} />,
        },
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
          // scrollX: no sticky header inside the drawer's own scroll (it would cover the first session row).
          scrollX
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
              <bdi dir="ltr" className="num shrink-0 text-muted-foreground">{time(s.startedAt)}–{time(s.endedAt)}</bdi>
            </div>
          )}
          empty={<EmptyLine text={open ? "משמרות פתוחות יופיעו כאן כשייסגרו." : "לא נרשמו משמרות שהסתיימו ביום הזה."} />}
        />
      </section>
      {correctable ? (
        <ClockForm key={row.key} row={row} open={open} onSaved={onSaved} />
      ) : (
        <p className="border-t pt-4 text-[12px] text-muted-foreground">
          הנוכחות הגיעה מ{SOURCE_LABELS[row.gross_source ?? ""] ?? "שעון הנוכחות"}. תיקון כניסה או יציאה נעשה במקור, והייבוא הבא יעדכן כאן.{" "}
          <Link href="/admin/hr/attendance?settings=1" className="text-primary hover:underline">ייבוא קובץ נוכחות ›</Link>
        </p>
      )}
    </DetailDrawer>
  );
}
