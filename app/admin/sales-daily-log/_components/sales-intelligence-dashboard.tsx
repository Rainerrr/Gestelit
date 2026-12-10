"use client";

import { useState } from "react";
import Link from "next/link";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { count as formatCount, money, shortDate, since } from "@/lib/sales/format";
import { pct } from "@/lib/format/display";
import { SALES_EVENT_TYPE_LABELS, type SalesEventType, type SalesStatus } from "@/lib/data/sales-log-utils";
import type { SalesActivityLog, SalesSummary } from "@/lib/data/sales-log";
import { Section } from "@/components/kit/page/section";
import { DataTable, type DataColumn } from "@/components/kit/data/data-table";
import { DueCell, Money, Num } from "@/components/kit/data/cells";
import { InCellBar } from "@/components/kit/data/in-cell-bar";
import { ChartFrame } from "@/components/kit/data/chart-frame";
import { EmptyLine, Footnote } from "@/components/kit/data/states";
import { tokens } from "@/components/kit/tokens";

/**
 * יומן מכירות › סקירה (admin spec §5.22, transitional until /sales/team parity, Q3). Sections, not cards (R10),
 * tables first: "למי לחזור היום" first, then the team, the priority list, activity over time (one column chart, no
 * bar+line combo, R9), activity types and customer fit as ranked tables with in-cell bars, and report completeness.
 * Money is exact (R6) and one currency at a time (R7). Every count links to the matching reports list (R13).
 */

type Analytics = SalesSummary["analytics"];
type Rep = Analytics["reps"][number];
type Opportunity = Analytics["opportunities"][number];
type Segment = Analytics["icpSegments"][number];
type EventMixRow = Analytics["eventMix"][number];

export type ReportsLink = (patch: { status?: string; type?: string; client?: string; rep?: string }) => string;

const eventLabel = (type: string) => SALES_EVENT_TYPE_LABELS[type as SalesEventType] ?? type;

const CONFIDENCE_LABELS: Record<Segment["confidence"], string | null> = {
  reliable: null,
  developing: "מתחיל להסתמן",
  early_signal: "מידע ראשוני",
};

/** ⋯ on a follow-up row: the outcomes that are not the one visible action (H4). */
function FollowUpMenu({ activity, onMarkStatus, compact }: { activity: SalesActivityLog; onMarkStatus: (activity: SalesActivityLog, status: SalesStatus) => void; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const item = "flex min-h-10 w-full items-center rounded px-2 text-start text-[14px] hover:bg-sunken focus-visible:bg-sunken focus-visible:outline-none";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className={compact ? "h-6 w-6" : "h-8 w-8"} aria-label={`פעולות נוספות על ${activity.customer_name}`}>
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent dir="rtl" align="end" className="w-44 p-1">
        <button type="button" className={item} onClick={() => { setOpen(false); onMarkStatus(activity, "won"); }}>נסגר</button>
        <button type="button" className={item} onClick={() => { setOpen(false); onMarkStatus(activity, "lost"); }}>לא נסגר</button>
      </PopoverContent>
    </Popover>
  );
}

export function SalesOverview({ summary, followUps, currency, loading, error, onRetry, onMarkStatus, reportsLink, canEditFollowUps = true }: {
  summary: SalesSummary | null;
  followUps: SalesActivityLog[];
  currency: string;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onMarkStatus: (activity: SalesActivityLog, status: SalesStatus) => void;
  reportsLink: ReportsLink;
  canEditFollowUps?: boolean;
}) {
  const analytics = summary?.analytics;
  const reps = (analytics?.reps ?? []).filter((row) => row.currency === currency);
  const opportunities = (analytics?.opportunities ?? []).filter((row) => row.currency === currency).slice(0, 10);
  const segments = (analytics?.icpSegments ?? []).filter((row) => row.currency === currency && row.segment !== "לא מסווג").slice(0, 8);
  const daily = (analytics?.daily ?? []).filter((row) => row.currency === currency);
  const eventMix = analytics?.eventMix ?? [];
  const funnel = analytics?.funnel ?? { open: 0, won: 0, lost: 0, winRate: 0 };
  // A win rate without any reported loss is not a rate: shown as "—" with the reason.
  const outcomeRateReliable = (analytics?.dataQuality.lostOutcomeCount ?? 0) > 0 || funnel.won === 0;
  const moneyCell = (value: number | null | undefined) => <Money value={value ?? null} currency={currency} />;

  /* ---------- למי לחזור היום ---------- */
  const followUpColumns: DataColumn<SalesActivityLog>[] = [
    { key: "customer", header: "לקוח", cell: (row) => <span className="truncate font-medium">{row.customer_name}</span> },
    { key: "rep", header: "איש מכירות", width: 140, cell: (row) => <span className="truncate">{row.salesperson}</span> },
    { key: "due", header: "מועד", width: 120, cell: (row) => <DueCell value={row.next_action_date} /> },
    { key: "next", header: "הצעד הבא", hideBelow: "lg", cell: (row) => <span className="truncate text-muted-foreground" title={row.ai_next_action || row.ai_summary || row.raw_note}>{row.ai_next_action || row.ai_summary || row.raw_note}</span> },
  ];
  if (canEditFollowUps)
    followUpColumns.push({
      key: "actions",
      header: <span className="sr-only">פעולות</span>,
      width: 112,
      align: "end",
      noExport: true,
      cell: (row) => (
        <span className="inline-flex items-center gap-1">
          {/* 24px controls keep the compact row at 36px (R11: ≥10 rows under the tabs at 1093×700). */}
          <Button variant="ghost" size="sm" className="h-6 px-2 text-[13px]" onClick={() => onMarkStatus(row, "done")}>בוצע</Button>
          <FollowUpMenu activity={row} onMarkStatus={onMarkStatus} compact />
        </span>
      ),
    });

  /* ---------- Team ---------- */
  const repColumns: DataColumn<Rep>[] = [
    { key: "rep", header: "איש מכירות", cell: (row) => <Link href={reportsLink({ rep: row.salesperson })} className="truncate font-medium hover:underline">{row.salesperson}</Link> },
    { key: "activities", header: "דיווחים", width: 88, numeric: true, sum: true, value: (row) => row.activityCount, cell: (row) => <Num value={row.activityCount} /> },
    { key: "clients", header: "לקוחות", width: 80, numeric: true, cell: (row) => <Num value={row.uniqueClients} /> },
    { key: "won", header: "נסגרו", width: 72, numeric: true, sum: true, value: (row) => row.wonCount, cell: (row) => <Num value={row.wonCount} /> },
    {
      key: "rate", header: "אחוז סגירה", width: 96, numeric: true, hideBelow: "lg",
      cell: (row) => (outcomeRateReliable || row.wonCount === 0 ? pct(row.conversionRate * 100) : <span className="text-muted-foreground" title="דווחו עסקאות שנסגרו אבל לא עסקאות שלא נסגרו">—</span>),
    },
    { key: "pipeline", header: `פתוחות (${currency === "ILS" ? "₪" : currency})`, width: 128, numeric: true, sum: true, value: (row) => row.estimatedPipeline, formatTotal: (total) => money(total, currency), cell: (row) => moneyCell(row.estimatedPipeline) },
    {
      key: "overdue", header: "חזרות באיחור", width: 104, numeric: true, sum: true, value: (row) => row.overdueFollowUps,
      formatTotal: (total) => <span className={total > 0 ? "text-late" : undefined}>{formatCount(total)}</span>,
      cell: (row) => (row.overdueFollowUps > 0 ? <span className="text-late">{formatCount(row.overdueFollowUps)}</span> : <span className="text-muted-foreground">0</span>),
    },
    { key: "last", header: "דיווח אחרון", width: 112, hideBelow: "xl", cell: (row) => (row.lastActivityAt ? <span className="num">{since(row.lastActivityAt)}</span> : <span className="text-muted-foreground">—</span>) },
  ];

  /* ---------- Priority list ---------- */
  const opportunityColumns: DataColumn<Opportunity>[] = [
    { key: "customer", header: "לקוח", cell: (row) => <Link href={reportsLink({ client: row.customerName })} className="truncate font-medium hover:underline">{row.customerName}</Link> },
    { key: "rep", header: "איש מכירות", width: 130, cell: (row) => <span className="truncate">{row.salesperson}</span> },
    { key: "group", header: "קבוצה", width: 120, hideBelow: "xl", cell: (row) => <span className="truncate text-muted-foreground">{row.customerGroup}</span> },
    { key: "inactive", header: "פעילות אחרונה", width: 112, cell: (row) => <span className={cn("num", row.inactiveDays > 90 && "text-due")}>{row.inactiveDays <= 0 ? "היום" : row.inactiveDays === 1 ? "אתמול" : `לפני ${formatCount(row.inactiveDays)} ימים`}</span> },
    { key: "overdue", header: "באיחור", width: 80, numeric: true, cell: (row) => (row.overdueFollowUps > 0 ? <span className="text-late">{formatCount(row.overdueFollowUps)}</span> : <span className="text-muted-foreground">0</span>) },
    { key: "pipeline", header: `שווי פתוח (${currency === "ILS" ? "₪" : currency})`, width: 128, numeric: true, cell: (row) => moneyCell(row.estimatedPipeline) },
    { key: "priority", header: "עדיפות", width: 76, numeric: true, hideBelow: "lg", cell: (row) => <Num value={row.priorityScore} /> },
  ];

  /* ---------- Activity types ---------- */
  const maxMix = Math.max(0, ...eventMix.map((row) => row.activityCount));
  const mixColumns: DataColumn<EventMixRow>[] = [
    // The row is the link (rowHref below); a link in the cell too would nest <a> in <a>.
    { key: "type", header: "סוג", cell: (row) => <span className="truncate">{eventLabel(row.eventType)}</span> },
    { key: "count", header: "דיווחים", width: 104, numeric: true, sum: true, value: (row) => row.activityCount, cell: (row) => <InCellBar value={row.activityCount} max={maxMix}>{formatCount(row.activityCount)}</InCellBar> },
    { key: "clients", header: "לקוחות", width: 80, numeric: true, cell: (row) => <Num value={row.uniqueClients} /> },
    { key: "won", header: "נסגרו", width: 72, numeric: true, sum: true, value: (row) => row.wonCount, cell: (row) => <Num value={row.wonCount} /> },
  ];

  /* ---------- Customer fit ---------- */
  const segmentColumns: DataColumn<Segment>[] = [
    { key: "segment", header: "פלח", cell: (row) => <span className="truncate font-medium">{row.segment}</span> },
    { key: "dimension", header: "לפי", width: 72, cell: (row) => <span className="text-muted-foreground">{row.dimension === "area" ? "אזור" : "קבוצה"}</span> },
    { key: "clients", header: "לקוחות", width: 76, numeric: true, cell: (row) => <Num value={row.uniqueClients} /> },
    { key: "activity", header: "דיווחים", width: 80, numeric: true, hideBelow: "lg", cell: (row) => <Num value={row.activityCount} /> },
    { key: "won", header: "נסגרו", width: 68, numeric: true, cell: (row) => <Num value={row.wonCount} /> },
    {
      key: "fit", header: "התאמה", width: 112, numeric: true,
      cell: (row) => (
        <span className="inline-flex items-center gap-2">
          {CONFIDENCE_LABELS[row.confidence] ? <span className="text-[12px] text-ink-3">{CONFIDENCE_LABELS[row.confidence]}</span> : null}
          <InCellBar value={row.fitScore} max={100}>{formatCount(row.fitScore)}</InCellBar>
        </span>
      ),
    },
  ];

  /* ---------- Report completeness ---------- */
  type Quality = { key: string; label: string; value: number };
  const quality: Quality[] = analytics ? [
    { key: "client", label: "נבחר לקוח מהרשימה", value: analytics.dataQuality.clientLinkRate },
    { key: "value", label: "הוזן סכום לעסקה", value: analytics.dataQuality.valueCaptureRate },
    { key: "contact", label: "הוזן איש קשר", value: analytics.dataQuality.contactCaptureRate },
    { key: "next", label: "נקבע צעד הבא", value: analytics.dataQuality.nextActionRate },
    { key: "outcome", label: "עודכן אם העסקה נסגרה", value: analytics.dataQuality.outcomeClosureRate },
  ] : [];
  const qualityTone = (value: number) => (value < 55 ? "late" : value < 80 ? "due" : null);
  const qualityColumns: DataColumn<Quality>[] = [
    { key: "label", header: "שדה בדיווח", cell: (row) => row.label },
    {
      key: "value", header: "מולא", width: 112, numeric: true,
      cell: (row) => <InCellBar value={row.value} max={100} tone={qualityTone(row.value)}><span className={cn(qualityTone(row.value) === "late" && "text-late", qualityTone(row.value) === "due" && "text-due")}>{pct(row.value)}</span></InCellBar>,
    },
  ];

  const noActivity = Boolean(analytics && analytics.filteredCount === 0);
  const tableState = { loading: loading && !summary, refreshing: false, error, onRetry };

  return (
    <div className="space-y-6">
      {analytics?.isTruncated ? (
        <p role="status" className="text-[13px] text-due">יותר מדי דיווחים לחישוב אחד. בחרו תקופה קצרה יותר, איש מכירות או לקוח כדי לראות מספרים מדויקים.</p>
      ) : null}

      <Section compact title="למי לחזור היום" count={followUps.length || null} action={followUps.length ? { label: "לכל החזרות ←", href: reportsLink({ status: "follow_up" }) } : undefined}>
        <DataTable
          caption="למי לחזור היום"
          density="compact"
          columns={followUpColumns}
          rows={followUps}
          rowKey={(row) => row.id}
          mobileRow={(row) => (
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-[15px] font-medium">{row.customer_name}</span>
                  <DueCell value={row.next_action_date} className="shrink-0 text-[13px]" />
                </div>
                <p className="truncate text-[13px] text-muted-foreground">{row.salesperson} · {row.ai_next_action || row.ai_summary || row.raw_note}</p>
              </div>
              {canEditFollowUps ? <FollowUpMenu activity={row} onMarkStatus={onMarkStatus} /> : null}
            </div>
          )}
          {...tableState}
          empty={<EmptyLine text="אין חזרות שהגיע זמנן. חזרות עתידיות מופיעות ברשימת הדיווחים." />}
          screenContext={{ kind: "sales_activity", params: { status: "follow_up", due: "today" } }}
        />
      </Section>

      <Section compact title="פעילות הצוות" count={reps.length || null}>
        <DataTable
          caption="פעילות הצוות"
          density="compact"
          columns={repColumns}
          rows={reps}
          rowKey={(row) => `${row.salesperson}-${row.currency}`}
          totals={reps.length > 1}
          {...tableState}
          empty={<EmptyLine text={noActivity ? "אין דיווחים לפי הסינון הזה. נסו תקופה אחרת." : "אין דיווחים במטבע הזה בתקופה."} />}
        />
      </Section>

      <Section compact title="לקוחות לחזרה לפי עדיפות" count={opportunities.length || null} footnote={opportunities.length ? <Footnote>עדיפות = איחור בחזרה, סכום פתוח וזמן מאז הקשר האחרון.</Footnote> : null}>
        <DataTable
          caption="לקוחות לחזרה לפי עדיפות"
          density="compact"
          columns={opportunityColumns}
          rows={opportunities}
          rowKey={(row) => `${row.clientKey}-${row.currency}`}
          {...tableState}
          empty={<EmptyLine text="אין עסקאות פתוחות שמחכות לחזרה." />}
        />
      </Section>

      <div className="grid gap-6 xl:grid-cols-2">
        <Section title="דיווחים ביום">
          {loading && !summary ? <div className="h-40 animate-pulse rounded-lg bg-sunken" aria-hidden /> : daily.length > 1 ? (
            <ChartFrame
              kind="column"
              title="דיווחים ביום"
              data={daily.map((row) => ({ key: row.date, label: shortDate(row.date), value: row.activityCount }))}
              footnote={
                <span className="num">
                  {formatCount(funnel.open)} פתוחות · {formatCount(funnel.won)} נסגרו · {formatCount(funnel.lost)} לא נסגרו
                  {outcomeRateReliable && funnel.won + funnel.lost > 0 ? ` · אחוז סגירה ${pct(funnel.winRate * 100)}` : ""}
                </span>
              }
            />
          ) : (
            <div className={tokens.surface}><EmptyLine text="אין מספיק ימים עם דיווחים כדי להציג מגמה." /></div>
          )}
        </Section>
        <Section title="סוגי פעילות">
          <DataTable
            caption="סוגי פעילות"
            density="compact"
            columns={mixColumns}
            rows={eventMix}
            rowKey={(row) => row.eventType}
            rowHref={(row) => reportsLink({ type: row.eventType })}
            {...tableState}
            empty={<EmptyLine text="אין דיווחים בתקופה." />}
          />
        </Section>
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Section title="אילו לקוחות מתאימים לנו" footnote={segments.length ? <Footnote>כיוון לבדיקה, לא מסקנה: לפי מספר הלקוחות, הפעילות, העסקאות שנסגרו וגודל העסקה.</Footnote> : null}>
          <DataTable
            caption="התאמת לקוחות"
            density="compact"
            columns={segmentColumns}
            rows={segments}
            rowKey={(row) => `${row.dimension}-${row.segment}`}
            {...tableState}
            empty={<EmptyLine text="צריך עוד דיווחים עם קבוצת לקוח ואזור כדי לזהות דפוס." />}
          />
        </Section>
        <Section
          title="שלמות הדיווחים"
          footnote={analytics ? <Footnote>{formatCount(analytics.dataQuality.total)} דיווחים נבדקו. לקוח, סכום וצעד הבא הם מה שמאפשר לזהות לקוחות מתאימים.</Footnote> : null}
        >
          <DataTable caption="שלמות הדיווחים" density="compact" columns={qualityColumns} rows={quality} rowKey={(row) => row.key} {...tableState} empty={<EmptyLine text="אין דיווחים לבדיקה." />} />
        </Section>
      </div>
    </div>
  );
}
