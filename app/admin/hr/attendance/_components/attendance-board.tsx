"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { ScopeSwitch } from "@/components/kit/page/scope-switch";
import { ActiveFilterChips, type ActiveChip } from "@/components/kit/page/active-filter-chips";
import { DataTable, type DataColumn } from "@/components/kit/data/data-table";
import { FigureStrip, type FigureItem } from "@/components/kit/data/figure-strip";
import { Duration, Money, Pct, IdCell, Dash } from "@/components/kit/data/cells";
import { StatusMark } from "@/components/kit/data/status-mark";
import { EmptyLine, Footnote, RefreshingHint } from "@/components/kit/data/states";
import { ExportButton } from "@/components/kit/data/export-button";
import { AskChip } from "@/components/ai/ask-chip";
import { useToast } from "@/components/kit/feedback/toast";
import { cn } from "@/lib/utils";
import { date, hm, pct, time, weekdayDate } from "@/lib/format/display";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import type { JobLaborSummary } from "@/lib/data/labor-report";
import {
  addDays, isDayKey, israelToday, rangeLabel, sendJson, useJson, useUrlParams, weekNumber, weekStartOf,
} from "@/app/admin/hr/labor/_components/hr-data";
import {
  byWorker, decorate, deviationOf, isOnShift, minutesOf, NET_OVER_GROSS_TITLE, netOverGross, netShare, payrollSheets, SOURCE_LABELS, totalsOf,
  type AttendanceResponse, type DecoratedRow, type WorkerWeek,
} from "./attendance-model";
import { AttendanceDrawer } from "./attendance-drawer";
import { AttendanceSettingsSheet } from "./attendance-settings";

type Tab = "week" | "log";

/** One flagged day in words: "נטו מעל ברוטו", "סטייה 38%", "חסרה יציאה"… (never just the header word "לבדיקה"). */
const dayWord = (row: DecoratedRow) => {
  const exception = row.exception;
  if (!exception) return "";
  if (exception.key === "netOverGross") return "נטו מעל ברוטו";
  if (exception.key === "toCheck") return deviationOf(row) === null ? exception.text : `סטייה ${pct(deviationOf(row))}`;
  return exception.text;
};

/**
 * The words behind a worker's tinted cells this week (§1.9: no colour without a word). One flagged day: "ג׳ 8.12 ·
 * סטייה 38%"; more: "3 ימים לבדיקה" (each day in the tooltip). Net over gross for the week, "במשמרת".
 */
function weekWords(week: WorkerWeek): Array<{ text: string; tone: "late" | "due" | "neutral"; title?: string }> {
  const flagged = Object.values(week.days).filter((row) => row.exception?.flagged).sort((a, b) => a.work_date.localeCompare(b.work_date));
  const words: Array<{ text: string; tone: "late" | "due" | "neutral"; title?: string }> = [];
  if (flagged.length) {
    const late = flagged.some((row) => row.exception?.tone === "late");
    words.push({
      text: flagged.length === 1 ? `${weekdayDate(flagged[0].work_date)} · ${dayWord(flagged[0])}` : `${flagged.length} ימים לבדיקה`,
      tone: late ? "late" : "due",
      title: flagged.map((row) => `${weekdayDate(row.work_date)}: ${dayWord(row)}`).join("\n"),
    });
  }
  if (netOverGross(week.gross, week.net) && !flagged.some((row) => row.exception?.key === "netOverGross")) words.push({ text: "נטו מעל ברוטו", tone: "due", title: NET_OVER_GROSS_TITLE });
  if (week.onShift) words.push({ text: "במשמרת", tone: "neutral" });
  return words;
}
type StatusFilter = "all" | "flagged" | "on_shift";

const TONE_CELL: Record<string, string> = {
  late: "bg-late-tint text-late",
  due: "bg-due-tint text-due",
  neutral: "",
  muted: "",
  ok: "",
};

const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "הכל" },
  { value: "flagged", label: "לבדיקה" },
  { value: "on_shift", label: "במשמרת" },
];

const matches = (q: string, ...values: (string | null | undefined)[]) => {
  const needle = q.trim().toLowerCase();
  return !needle || values.some((value) => value?.toLowerCase().includes(needle));
};

export function AttendanceBoard() {
  const url = useUrlParams();
  const { toast } = useToast();
  const today = israelToday();

  /* ---------- URL state (R13) ---------- */
  const dayFilter = isDayKey(url.get("date")) ? (url.get("date") as string) : null;
  const weekParam = url.get("week");
  const week = weekStartOf(isDayKey(weekParam) ? weekParam : dayFilter ?? today);
  const statusParam = url.get("status");
  const status: StatusFilter = statusParam === "flagged" || statusParam === "on_shift" ? statusParam : "all";
  const tabParam = url.get("tab");
  const tab: Tab = tabParam === "log" || (!tabParam && (status !== "all" || dayFilter)) ? "log" : "week";
  const q = url.get("q") ?? "";
  const openKey = url.get("day");
  const settingsOpen = url.get("settings") === "1";

  const from = week;
  const to = addDays(week, 6);
  const isCurrentWeek = today >= from && today <= to;
  const [revision, setRevision] = useState(0);
  const [qDraft, setQDraft] = useState(q);

  const attendance = useJson<AttendanceResponse>(`/api/admin/hr/attendance?from=${from}&to=${to}`, revision);
  const labour = useJson<{ includeCost: boolean; jobs: JobLaborSummary[] }>(`/api/admin/labor/jobs?from=${from}&to=${to}`, revision);

  /* ---------- Derived rows ---------- */
  // The React Compiler memoizes these; no manual useMemo.
  const all = decorate(attendance.data?.rows ?? [], today);
  const searched = all.filter((row) => matches(q, row.worker_name, row.worker_code));
  const logRows = searched.filter((row) => (status === "flagged" ? row.exception?.flagged : status === "on_shift" ? isOnShift(row.exception) : true) && (!dayFilter || row.work_date === dayFilter));
  const weeks = byWorker(searched);
  const totals = totalsOf(all);
  const labourCost = labour.data?.includeCost ? labour.data.jobs.reduce((sum, job) => sum + (job.cost?.amount ?? 0), 0) : null;
  const uncosted = labour.data?.includeCost ? labour.data.jobs.reduce((sum, job) => sum + (job.cost?.uncostedSeconds ?? 0), 0) : 0;
  const openRow = openKey ? all.find((row) => row.key === openKey) ?? null : null;
  const hasSaturday = all.some((row) => row.work_date === to);
  const days = Array.from({ length: hasSaturday ? 7 : 6 }, (_, index) => addDays(week, index));
  const showSource = all.some((row) => row.gross_source && row.gross_source !== "app");
  const thresholds = attendance.data?.settings;

  /* ---------- Actions ---------- */
  const openDay = (key: string) => url.set({ day: key });
  const handleSaved = (text: string) => {
    toast({ text });
    setRevision((n) => n + 1);
  };
  const handleReconcile = async () => {
    try {
      const result = await sendJson<{ checked: number; alerts: number; notified: number; notifyFailed: number }>("/api/admin/hr/attendance/reconcile", "POST", { from, to: today < to ? today : to });
      toast({ text: `נבדקו ${result.checked} ימי עבודה · ${result.alerts} בחריגה · נשלחו ${result.notified} התראות${result.notifyFailed ? ` (${result.notifyFailed} לא נשלחו)` : ""}` });
      setRevision((n) => n + 1);
    } catch {
      toast({ text: "ההתאמה לא הושלמה. נסו שוב.", tone: "danger" });
    }
  };

  /* ---------- Figures (every figure is a filter) ---------- */
  const figures: FigureItem[] = [
    { key: "toCheck", label: "לבדיקה", value: totals.flagged, tone: totals.flagged ? "due" : "neutral", href: url.hrefWith({ tab: "log", status: "flagged", day: null }), active: tab === "log" && status === "flagged" },
    ...(isCurrentWeek ? [{ key: "onShift", label: "במשמרת עכשיו", value: totals.onShift, href: url.hrefWith({ tab: "log", status: "on_shift", date: today, day: null }), active: tab === "log" && status === "on_shift" } satisfies FigureItem] : []),
    { key: "gross", label: "ברוטו (ש:ד)", value: hm(minutesOf(totals.gross)), title: "זמן נוכחות לפי השעון או הכניסה באפליקציה. משמרות פתוחות לא נספרות." },
    { key: "net", label: netShare(totals.gross, totals.net) === null ? "נטו (ש:ד)" : `נטו (ש:ד) · ${Math.round(netShare(totals.gross, totals.net) ?? 0)}% מהברוטו`, value: hm(minutesOf(totals.net)), title: "זמן עבודה בתחנות: הכנה, ייצור ועצירה" },
    ...(labourCost !== null ? [{ key: "cost", label: "עלות עבודה", value: <Money value={labourCost} />, href: `/admin/hr/labor?period=custom&from=${from}&to=${to}`, title: uncosted ? `שעות ללא תעריף לא מתומחרות (${hm(uncosted / 60)})` : undefined } satisfies FigureItem] : []),
  ];

  /* ---------- Week grid ---------- */
  const dayColumns: DataColumn<WorkerWeek>[] = days.map((day) => ({
    key: day,
    header: <span className={cn(day === today && "text-foreground")}>{weekdayDate(day)}</span>,
    exportLabel: date(day),
    width: 72,
    numeric: true,
    value: (week) => minutesOf(week.days[day]?.station_seconds),
    cell: (week) => {
      const row = week.days[day];
      if (!row) return null;
      const exception = row.exception;
      const open = isOnShift(exception);
      return (
        <button
          type="button"
          onClick={() => openDay(row.key)}
          title={exception?.title ?? exception?.text ?? `נטו ${hm(minutesOf(row.station_seconds))} · ברוטו ${hm(minutesOf(row.gross_seconds))}`}
          aria-label={`${week.name}, ${weekdayDate(day)}: ${open ? "במשמרת" : `נטו ${hm(minutesOf(row.station_seconds))}`}${exception?.flagged ? `, ${exception.text}` : ""}`}
          className={cn(
            "-mx-1.5 inline-flex h-6 min-w-12 items-center justify-end gap-1 rounded px-1.5 num hover:ring-1 hover:ring-rule-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            exception?.flagged && TONE_CELL[exception.tone],
            openKey === row.key && "ring-2 ring-primary",
          )}
        >
          {open ? <span className="inline-flex items-center gap-1 text-[12px]"><span aria-hidden className="h-1.5 w-1.5 rounded-full bg-primary" />במשמרת</span> : hm(minutesOf(row.station_seconds))}
        </button>
      );
    },
  }));

  const weekColumns: DataColumn<WorkerWeek>[] = [
    {
      key: "worker",
      header: "עובד",
      width: 160,
      exportLabel: "עובד",
      exportValue: (week) => week.name,
      cell: (week) => (
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className="truncate font-medium">{week.name}</span>
          <IdCell value={week.code} className="shrink-0 text-[12px] text-muted-foreground" />
        </span>
      ),
    },
    ...dayColumns,
    { key: "net", header: "נטו (ש:ד)", width: 80, numeric: true, sum: true, value: (week) => week.net / 60, formatTotal: (total) => hm(total), exportType: "hours", exportValue: (week) => Math.round(week.net / 36) / 100, cell: (week) => <Duration minutes={week.net / 60} className="font-medium" /> },
    { key: "gross", header: "ברוטו (ש:ד)", width: 80, numeric: true, sum: true, value: (week) => week.gross / 60, formatTotal: (total) => hm(total), exportType: "hours", exportValue: (week) => Math.round(week.gross / 36) / 100, cell: (week) => (week.gross ? <Duration minutes={week.gross / 60} /> : <Dash reason="אין נוכחות רשומה" />) },
    { key: "share", header: "% נטו", width: 64, numeric: true, value: (week) => netShare(week.gross, week.net), cell: (week) => (netOverGross(week.gross, week.net)
      ? <span className="rounded bg-due-tint px-1 text-due" title={NET_OVER_GROSS_TITLE}><Pct value={netShare(week.gross, week.net)} /></span>
      : <Pct value={netShare(week.gross, week.net)} reason="אין נוכחות רשומה" />), hideBelow: "lg" },
    // The tinted day cells and % cells say why in words here (§1.9: no colour without a word): "2 ימים לבדיקה",
    // "נטו מעל ברוטו", "במשמרת". A normal week renders nothing.
    {
      key: "why",
      header: "לבדיקה",
      width: 170,
      exportValue: (week) => weekWords(week).map((word) => word.text).join(" · "),
      cell: (week) => {
        const words = weekWords(week);
        if (!words.length) return null;
        return (
          <span className="inline-flex min-w-0 flex-wrap items-center gap-x-2">
            {words.map((word) => <StatusMark key={word.text} text={word.text} tone={word.tone} title={word.title} />)}
          </span>
        );
      },
    },
  ];

  /* ---------- Daily log ---------- */
  const logColumns: DataColumn<DecoratedRow>[] = [
    { key: "date", header: "תאריך", width: 76, exportType: "date", exportValue: (row) => row.work_date, cell: (row) => <span className="num">{weekdayDate(row.work_date)}</span> },
    {
      key: "worker",
      header: "עובד",
      exportValue: (row) => row.worker_name,
      cell: (row) => (
        <button type="button" onClick={() => openDay(row.key)} className="flex min-w-0 max-w-full items-baseline gap-1.5 text-start hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="truncate font-medium">{row.worker_name}</span>
          <IdCell value={row.worker_code} className="shrink-0 text-[12px] text-muted-foreground" />
        </button>
      ),
    },
    { key: "in", header: "כניסה", width: 64, exportType: "datetime", exportValue: (row) => row.clock_in_at, cell: (row) => (row.clock_in_at ? <span className="num">{time(row.clock_in_at)}</span> : <Dash reason="אין כניסה" />) },
    {
      key: "out",
      header: "יציאה",
      width: 72,
      exportType: "datetime",
      exportValue: (row) => (isOnShift(row.exception) ? null : row.clock_out_at),
      cell: (row) => (isOnShift(row.exception) ? <span className="text-[12px]">במשמרת</span> : row.clock_out_at ? <span className="num">{time(row.clock_out_at)}</span> : <Dash reason="אין יציאה" />),
    },
    { key: "gross", header: "ברוטו (ש:ד)", width: 84, numeric: true, sum: true, value: (row) => (isOnShift(row.exception) ? null : minutesOf(row.gross_seconds)), formatTotal: (total) => hm(total), exportType: "hours", exportValue: (row) => (isOnShift(row.exception) || row.gross_seconds === null ? null : Math.round(row.gross_seconds / 36) / 100), cell: (row) => (isOnShift(row.exception) ? <Dash reason="המשמרת עדיין פתוחה" /> : <Duration minutes={minutesOf(row.gross_seconds)} reason="אין נוכחות רשומה" />) },
    { key: "net", header: "נטו (ש:ד)", width: 80, numeric: true, sum: true, value: (row) => minutesOf(row.station_seconds), formatTotal: (total) => hm(total), exportType: "hours", exportValue: (row) => Math.round(row.station_seconds / 36) / 100, cell: (row) => <Duration minutes={minutesOf(row.station_seconds)} className="font-medium" /> },
    {
      key: "deviation",
      header: "סטייה",
      width: 64,
      numeric: true,
      hideBelow: "lg",
      value: (row) => deviationOf(row),
      exportType: "percent",
      exportValue: (row) => (deviationOf(row) === null ? null : (deviationOf(row) as number) / 100),
      // Net above gross: a deviation of "0%" next to "לבדיקה" contradicts itself, so the cell says why instead.
      cell: (row) => (netOverGross(row.gross_seconds, row.station_seconds)
        ? <span className="text-due" title={NET_OVER_GROSS_TITLE}>—</span>
        : <Pct value={deviationOf(row)} />),
    },
    { key: "status", header: "מצב", width: 104, exportValue: (row) => row.exception?.text ?? "", cell: (row) => <StatusMark text={row.exception?.text} tone={row.exception?.tone ?? "neutral"} title={row.exception?.title} /> },
    ...(showSource ? [{ key: "source", header: "מקור", width: 88, hideBelow: "xl", exportValue: (row: DecoratedRow) => (row.gross_source ? SOURCE_LABELS[row.gross_source] : ""), cell: (row: DecoratedRow) => (row.gross_source && row.gross_source !== "app" ? SOURCE_LABELS[row.gross_source] : null) } satisfies DataColumn<DecoratedRow>] : []),
    {
      key: "action",
      header: <span className="sr-only">פעולה</span>,
      width: 64,
      noExport: true,
      cell: (row) => (
        <Button variant="ghost" size="sm" className="h-6 px-2 text-[13px]" onClick={() => openDay(row.key)}>
          {row.gross_source === "app" || row.gross_source === null ? "תיקון" : "פירוט"}
        </Button>
      ),
    },
  ];

  /* ---------- Chips and header ---------- */
  const chips: ActiveChip[] = [
    ...(dayFilter ? [{ key: "date", label: `יום ${weekdayDate(dayFilter)}`, onRemove: () => url.set({ date: null }) }] : []),
    ...(q ? [{ key: "q", label: `חיפוש: ${q}`, onRemove: () => { setQDraft(""); url.set({ q: null }); } }] : []),
  ];
  const thresholdText = thresholds ? `לבדיקה מעל ${Math.round(thresholds.ignorePct)}% סטייה, התראה מ-${Math.round(thresholds.alertPct)}%.` : null;
  // One line (R1): the thresholds live in the tooltip and the ⓘ footnote, not in the header.
  // Short range ("6.12–12.12", the year is in the tooltip) so the line survives a pushed page (drawer open).
  const shortDay = (key: string) => key.slice(8).replace(/^0/, "") + "." + key.slice(5, 7).replace(/^0/, "");
  const context = <span className="num whitespace-nowrap" title={[rangeLabel(from, to), thresholdText].filter(Boolean).join(" · ")}>שבוע {weekNumber(week)} · {shortDay(from)}–{shortDay(to)}</span>;
  const exportRows = tab === "log" ? logRows : searched;
  const statusLabel = STATUS_OPTIONS.find((option) => option.value === status)?.label;

  const weekNav = (
    <span className="inline-flex shrink-0 items-center gap-1" key="week-nav">
      <Button asChild variant="outline" size="icon" className="h-9 w-9" aria-label="שבוע קודם">
        <Link href={url.hrefWith({ week: addDays(week, -7), date: null, day: null })} scroll={false}><ChevronRight /></Link>
      </Button>
      {!isCurrentWeek ? (
        <Button asChild variant="ghost" size="sm">
          <Link href={url.hrefWith({ week: null, date: null, day: null })} scroll={false}>השבוע</Link>
        </Button>
      ) : null}
      <Button asChild variant="outline" size="icon" className="h-9 w-9" aria-label="שבוע הבא" aria-disabled={isCurrentWeek} tabIndex={isCurrentWeek ? -1 : undefined}>
        <Link href={url.hrefWith({ week: addDays(week, 7), date: null, day: null })} scroll={false} className={cn(isCurrentWeek && "pointer-events-none opacity-40")}><ChevronLeft /></Link>
      </Button>
    </span>
  );

  return (
    <AppPage variant="fluid" className="space-y-2 lg:pt-2">
      <PageHeader
        title="נוכחות ושעות"
        context={context}
        showTitleOnPhone
        actions={[<span key="week-nav" className="contents max-lg:hidden">{weekNav}</span>]}
        exportSlot={
          <ExportButton
            label="ייצוא לשכר"
            filename={xlsxFilename("נוכחות ושעות", { search: q || null, from, to })}
            sheets={payrollSheets(exportRows)}
            disabled={!exportRows.length}
            details={{
              title: "נוכחות ושעות",
              range: rangeLabel(from, to),
              filters: [
                ...(tab === "log" && status !== "all" && statusLabel ? [["מצב", statusLabel] as [string, string]] : []),
                ...(dayFilter ? [["יום", date(dayFilter)] as [string, string]] : []),
                ...(q ? [["חיפוש", q] as [string, string]] : []),
              ],
              source: "שעון הנוכחות, הכניסה באפליקציה ודיווחי התחנות",
              caveats: [
                "שעות ברוטו ונטו בשעות עשרוניות (7.50 = 7 שעות ו-30 דקות).",
                "נטו = זמן עבודה בתחנות (הכנה, ייצור ועצירה).",
                "משמרת פתוחה מופיעה בלי יציאה ובלי שעות ברוטו.",
              ],
            }}
          />
        }
        overflow={[
          { label: "הגדרות: ייבוא, תעריפים וספים", href: url.hrefWith({ settings: "1" }) },
          { label: "הרצת התאמה ושליחת התראות", onSelect: () => void handleReconcile() },
          { label: "עלות עבודה", href: `/admin/hr/labor?period=custom&from=${from}&to=${to}` },
        ]}
        nudge={
          totals.flagged > 0 ? (
            <AskChip
              variant="nudge"
              requires="get_labour_table"
              label={`${totals.flagged} ימים לבדיקה · מי חרג ולמה? ›`}
              // Phone: the ✦ tab is one tap away; the nudge line would push the first row below the fold.
              className="max-lg:hidden"
              prompt={`טבלה של ימי העבודה שחרגו בשבוע ${rangeLabel(from, to)}: עובד, תאריך, ברוטו, נטו וסטייה, ממוינת לפי הסטייה.`}
            />
          ) : undefined
        }
        tabs={{
          tabs: [
            { id: "week", label: "שבוע לפי עובד", count: weeks.length || null },
            { id: "log", label: "יומן יומי", count: all.length || null },
          ],
          value: tab,
          onChange: (id) => url.set({ tab: id === "week" ? null : id, status: id === "week" ? null : url.get("status"), date: id === "week" ? null : url.get("date") }),
          ariaLabel: "תצוגת נוכחות",
        }}
        screen={{
          screen: "attendance",
          tab,
          filters: { שבוע: rangeLabel(from, to), ...(status !== "all" && statusLabel ? { מצב: statusLabel } : {}), ...(q ? { חיפוש: q } : {}) },
          counts: { toCheck: totals.flagged, flagged: totals.flagged, onShift: totals.onShift, rows: tab === "log" ? logRows.length : weeks.length },
        }}
      />

      <FigureStrip items={figures} loading={attendance.loading} ariaLabel="סיכום השבוע" />

      <div className="flex flex-wrap items-center gap-2">
        {tab === "log" ? <ScopeSwitch size="sm" ariaLabel="מצב" options={STATUS_OPTIONS} value={status} onChange={(value) => url.set({ status: value === "all" ? null : value, day: null })} /> : null}
        <form
          role="search"
          className="min-w-0 flex-1 basis-40 sm:max-w-[260px]"
          onSubmit={(event) => {
            event.preventDefault();
            url.set({ q: qDraft.trim() || null });
          }}
        >
          <Input
            type="search"
            aria-label="חיפוש עובד"
            placeholder="חיפוש עובד או מספר עובד"
            value={qDraft}
            onChange={(event) => {
              setQDraft(event.target.value);
              if (!event.target.value) url.set({ q: null });
            }}
            onBlur={() => qDraft.trim() !== q && url.set({ q: qDraft.trim() || null })}
            className="md:h-8"
          />
        </form>
        <span className="contents lg:hidden">{weekNav}</span>
        <ActiveFilterChips chips={chips} onClearAll={() => { setQDraft(""); url.set({ q: null, date: null, status: null }); }} />
        {attendance.refreshing ? <RefreshingHint /> : null}
      </div>

      {tab === "week" ? (
        <DataTable
          density="compact"
          scrollX
          totals={{ label: `סה״כ (${weeks.length} עובדים)` }}
          caption="שבוע לפי עובד"
          columns={weekColumns}
          rows={weeks}
          rowKey={(week) => week.key}
          loading={attendance.loading}
          refreshing={attendance.refreshing}
          error={attendance.error}
          onRetry={attendance.retry}
          selectedKey={openRow?.worker_id ?? null}
          screenContext={{ kind: "labour_day", params: { from, to, view: "week", q: q || undefined } }}
          mobileRow={(week) => (
            <div className="min-w-0">
              <div className="flex items-baseline justify-between gap-3 text-[15px]">
                <span className="truncate font-medium">{week.name}</span>
                <span className="num shrink-0">נטו {hm(week.net / 60)}</span>
              </div>
              <div className="mt-0.5 flex flex-wrap gap-x-2 text-[13px] text-muted-foreground">
                <span className="num">ברוטו {week.gross ? hm(week.gross / 60) : "—"}</span>
                <span className="num">· {Object.keys(week.days).length} ימים</span>
                {week.flagged ? <span className="text-due">· {week.flagged} לבדיקה</span> : null}
                {week.onShift ? <span>· במשמרת</span> : null}
              </div>
            </div>
          )}
          empty={<EmptyLine text={q ? `לא נמצא עובד בשם "${q}" בשבוע הזה.` : "אין ימי עבודה בשבוע הזה. יום נרשם כשעובד נכנס לאפליקציה או כשנטען קובץ נוכחות."} action={q ? undefined : <Link href={url.hrefWith({ settings: "1" })} className="text-primary hover:underline">ייבוא קובץ נוכחות</Link>} />}
        />
      ) : (
        <DataTable
          density="compact"
          totals
          caption="יומן יומי"
          columns={logColumns}
          rows={logRows}
          rowKey={(row) => row.key}
          loading={attendance.loading}
          refreshing={attendance.refreshing}
          error={attendance.error}
          onRetry={attendance.retry}
          selectedKey={openKey}
          screenContext={{ kind: "labour_day", params: { from, to, view: "log", status: status === "all" ? undefined : status, date: dayFilter ?? undefined, q: q || undefined } }}
          mobileRow={(row) => (
            <button type="button" onClick={() => openDay(row.key)} className="block w-full min-w-0 text-start">
              <span className="flex items-baseline justify-between gap-3 text-[15px]">
                <span className="truncate font-medium">{row.worker_name} <span className="num text-[13px] font-normal text-muted-foreground">· {weekdayDate(row.work_date)}</span></span>
                <span className="num shrink-0">נטו {hm(minutesOf(row.station_seconds))}</span>
              </span>
              <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[13px] text-muted-foreground">
                <span className="num">{row.clock_in_at ? time(row.clock_in_at) : "—"}–{isOnShift(row.exception) ? "במשמרת" : row.clock_out_at ? time(row.clock_out_at) : "—"}</span>
                {!isOnShift(row.exception) && row.gross_seconds !== null ? <span className="num">· ברוטו {hm(minutesOf(row.gross_seconds))}</span> : null}
                {row.exception && !isOnShift(row.exception) ? <StatusMark text={row.exception.text} tone={row.exception.tone} /> : null}
              </span>
            </button>
          )}
          empty={<EmptyLine text={status === "flagged" ? "אין ימים לבדיקה בשבוע הזה: כל הימים בתוך הספים." : status === "on_shift" ? "אף עובד לא במשמרת עכשיו." : dayFilter ? `אין ימי עבודה ב-${date(dayFilter)}.` : "אין ימי עבודה בשבוע הזה."} />}
        />
      )}

      <Footnote info={`ברוטו מגיע משעון הנוכחות (קונקטים או קובץ), ואם אין, מהכניסה הראשונה באפליקציה ועד היציאה או הפעולה האחרונה. נטו הוא סכום הזמן במשמרות בתחנות. סטייה = החלק מהברוטו שלא היה עבודה בתחנה.${thresholdText ? ` ${thresholdText}` : ""}`}>
        נטו = זמן עבודה בתחנות.{thresholdText ? ` ${thresholdText}` : ""} ההתראות נשלחות רק על ימים שהסתיימו.
      </Footnote>

      <AttendanceDrawer key={openRow?.key ?? "none"} row={openRow} onClose={() => url.set({ day: null })} onSaved={handleSaved} />
      <AttendanceSettingsSheet open={settingsOpen} onOpenChange={(next) => url.set({ settings: next ? "1" : null })} onDone={handleSaved} />
    </AppPage>
  );
}
