"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronLeft, Timer } from "lucide-react";
import type { DateRange } from "react-day-picker";
import { AdminLayout } from "@/app/admin/_components/admin-layout";
import { useAdminGuard } from "@/hooks/useAdminGuard";
import { usePortal } from "@/contexts/PortalContext";
import { canAccessHr } from "@/lib/auth/hr-access";
import { formatClockHe, formatMinutesHe } from "@/lib/labor/labor-math";
import type { WorkerDayRow } from "@/lib/labor/reconciliation";
import type { JobLaborSummary, RankedReason, WorkerComparisonRow } from "@/lib/data/labor-report";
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
  formatCurrencyHe,
  formatNumberHe,
  rangeKeys,
  useLaborData,
  type TabOption,
} from "./_components/labor-ui";

type TabId = "day" | "jobs" | "compare";
const TABS: TabOption<TabId>[] = [
  { id: "day", label: "יום עובד" },
  { id: "jobs", label: "עלות פק״ע" },
  { id: "compare", label: "השוואת עובדים" },
];

const MACHINE_STATE_LABEL = { setup: "הכנה", stoppage: "עצירה" } as const;

const ReasonsText = ({ reasons }: { reasons: RankedReason[] }) =>
  reasons.length === 0 ? (
    <span className="text-muted-foreground">—</span>
  ) : (
    <span className="whitespace-normal text-xs leading-5">
      {reasons.map((r) => `${r.label} (${MACHINE_STATE_LABEL[r.machineState]}, ${formatMinutesHe(r.seconds)})`).join(" · ")}
    </span>
  );

const LoadState = ({ loading, error }: { loading: boolean; error: string | null }) => (
  <div role="status" className="text-sm text-muted-foreground">
    {error ? <span className="text-destructive">{error}</span> : loading ? "טוען נתונים…" : null}
  </div>
);

const WorkerDayTab = ({ range }: { range: { from: string; to: string } }) => {
  const { data, loading, error } = useLaborData<{ rows: WorkerDayRow[] }>(
    `/api/admin/labor/worker-day?from=${range.from}&to=${range.to}`,
  );
  const rows = data?.rows ?? [];
  return (
    <section className="min-w-0 space-y-3" aria-label="יום עובד">
      <p className="max-w-4xl text-sm leading-6 text-muted-foreground">
        נוכחות (ברוטו) מתחילה בכניסה לעבודה: שעון הנוכחות אם קיים, אחרת הפעולה הראשונה של העובד באפליקציה באותו יום.
        ייצור (נטו), הכנה ועצירה הם זמני הסטטוסים שהעובד דיווח בתחנה. &quot;לא מנוצל&quot; הוא זמן נוכחות שלא היה בתחנה.
      </p>
      <LoadState loading={loading} error={error} />
      {!loading && !error && rows.length === 0 && <EmptyState>אין ימי עבודה בטווח שנבחר. ימים מופיעים רק כשעובדים נכנסים לאפליקציה או כשנטען קובץ נוכחות.</EmptyState>}
      {rows.length > 0 && (
        <DataGrid label="יום עובד">
          <thead>
            <tr>
              <Th>תאריך</Th><Th>עובד</Th><Th>כניסה</Th><Th>יציאה</Th><Th>נוכחות</Th><Th>בתחנה</Th>
              <Th>ייצור (נטו)</Th><Th>הכנה</Th><Th>עצירה</Th><Th>לא מנוצל</Th><Th>עד ייצור ראשון</Th><Th>יח׳ טובות</Th><Th>מקור הנוכחות</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={`${row.worker_id}-${row.work_date}`} className="hover:bg-muted/40">
                <Td>{hebrewDate(row.work_date)}</Td>
                <Td><span className="font-medium">{row.worker_name}</span> <span className="text-xs text-muted-foreground"><bdi>{row.worker_code}</bdi></span></Td>
                <Td>{formatClockHe(row.clock_in_at)}</Td>
                <Td>{formatClockHe(row.clock_out_at)}</Td>
                <Td>{formatMinutesHe(row.gross_seconds)}</Td>
                <Td>{formatMinutesHe(row.station_seconds)}</Td>
                <Td className="font-medium">{formatMinutesHe(row.production_seconds)}</Td>
                <Td>{formatMinutesHe(row.setup_seconds)}</Td>
                <Td>{formatMinutesHe(row.stoppage_seconds)}</Td>
                <Td>{formatMinutesHe(row.idle_seconds)}</Td>
                <Td>{formatMinutesHe(row.first_production_delay_seconds)}</Td>
                <Td>{formatNumberHe(row.good_units)}</Td>
                <Td>{row.gross_source ? GROSS_SOURCE_LABELS[row.gross_source] : <span className="text-muted-foreground">אין כניסה</span>}</Td>
              </tr>
            ))}
          </tbody>
        </DataGrid>
      )}
    </section>
  );
};

const JobsTab = ({ range }: { range: { from: string; to: string } }) => {
  const { data, loading, error } = useLaborData<{ includeCost: boolean; jobs: JobLaborSummary[] }>(
    `/api/admin/labor/jobs?from=${range.from}&to=${range.to}`,
  );
  const [open, setOpen] = useState<string | null>(null);
  const jobs = data?.jobs ?? [];
  const showCost = data?.includeCost === true;
  return (
    <section className="min-w-0 space-y-3" aria-label="עלות פק״ע">
      <p className="max-w-4xl text-sm leading-6 text-muted-foreground">
        שעות בפק״ע הן סכום זמני העבודה בתחנות עבור הפק״ע בטווח שנבחר. {showCost ? "העלות מחושבת לפי שעות בפק״ע כפול תעריף השעה של כל עובד באותו יום; שעות של עובד ללא תעריף מוצגות בנפרד ולא מתומחרות." : ""}
      </p>
      <LoadState loading={loading} error={error} />
      {!loading && !error && jobs.length === 0 && <EmptyState>אין עבודה מדווחת על פק״עות בטווח שנבחר.</EmptyState>}
      {jobs.length > 0 && (
        <DataGrid label="עלות פק״ע">
          <thead>
            <tr>
              <Th><span className="sr-only">פירוט</span></Th>
              <Th>פק״ע</Th><Th>לקוח</Th><Th>עובדים</Th><Th>שעות בפק״ע</Th><Th>ייצור</Th><Th>הכנה</Th><Th>עצירה</Th>
              <Th>יח׳ טובות</Th><Th>יח׳ לשעת ייצור</Th>
              {showCost && <><Th>עלות עבודה</Th><Th>עלות ליחידה</Th><Th>ללא תעריף</Th></>}
              <Th>סיבות הכנה ועצירה מובילות</Th>
            </tr>
          </thead>
          <tbody>
            {jobs.map((job) => {
              const isOpen = open === job.jobId;
              const perHour = job.productionSeconds > 0 ? job.goodUnits / (job.productionSeconds / 3600) : null;
              return (
                <Fragment key={job.jobId}>
                  <tr className="hover:bg-muted/40">
                    <Td>
                      <button type="button" aria-expanded={isOpen} aria-label={`פירוט פק״ע ${job.jobNumber}`} onClick={() => setOpen(isOpen ? null : job.jobId)} className="rounded p-1 text-muted-foreground hover:bg-muted">
                        {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
                      </button>
                    </Td>
                    <Td className="font-medium"><bdi>{job.jobNumber}</bdi></Td>
                    <Td>{job.customerName ?? "—"}</Td>
                    <Td>{job.workerCount}</Td>
                    <Td className="font-medium">{formatMinutesHe(job.totalSeconds)}</Td>
                    <Td>{formatMinutesHe(job.productionSeconds)}</Td>
                    <Td>{formatMinutesHe(job.setupSeconds)}</Td>
                    <Td>{formatMinutesHe(job.stoppageSeconds)}</Td>
                    <Td>{formatNumberHe(job.goodUnits)}</Td>
                    <Td>{formatNumberHe(perHour)}</Td>
                    {showCost && (
                      <>
                        <Td>{job.cost ? formatCurrencyHe(job.cost.amount) : "—"}</Td>
                        <Td>{job.cost && job.goodUnits > 0 ? `${formatNumberHe(job.cost.amount / job.goodUnits, 2)} ₪` : "—"}</Td>
                        <Td>{job.cost && job.cost.uncostedSeconds > 0 ? formatMinutesHe(job.cost.uncostedSeconds) : "—"}</Td>
                      </>
                    )}
                    <Td className="min-w-[220px]"><ReasonsText reasons={job.reasons} /></Td>
                  </tr>
                  {isOpen &&
                    job.lines.map((line) => (
                      <tr key={`${job.jobId}-${line.workerCode}-${line.stationName}`} className="bg-muted/30">
                        <Td />
                        <Td className="text-muted-foreground" >{line.stationName ?? "—"}</Td>
                        <Td>{line.workerName}</Td>
                        <Td />
                        <Td>{formatMinutesHe(line.totalSeconds)}</Td>
                        <Td>{formatMinutesHe(line.productionSeconds)}</Td>
                        <Td>{formatMinutesHe(line.setupSeconds)}</Td>
                        <Td>{formatMinutesHe(line.stoppageSeconds)}</Td>
                        <Td>{formatNumberHe(line.goodUnits)}</Td>
                        <Td />
                        {showCost && <><Td /><Td /><Td /></>}
                        <Td />
                      </tr>
                    ))}
                </Fragment>
              );
            })}
          </tbody>
        </DataGrid>
      )}
    </section>
  );
};

const CompareTab = ({ range }: { range: { from: string; to: string } }) => {
  const { data, loading, error } = useLaborData<{ lowOutputPct: number; rows: WorkerComparisonRow[]; reasons: RankedReason[] }>(
    `/api/admin/labor/compare?from=${range.from}&to=${range.to}`,
  );
  const rows = data?.rows ?? [];
  const lowPct = data?.lowOutputPct ?? 80;
  return (
    <section className="space-y-4" aria-label="השוואת עובדים">
      <p className="max-w-4xl text-sm leading-6 text-muted-foreground">
        התפוקה לשעת ייצור מושווית לקצב המדורג של כל תחנה (נקבע במסך ניהול ← תחנות). תפוקה מתחת ל-{formatNumberHe(lowPct)}% מהקצב המדורג מסומנת. תחנה בלי קצב מדורג לא מושווית.
      </p>
      <LoadState loading={loading} error={error} />
      {!loading && !error && rows.length === 0 && <EmptyState>אין זמני ייצור בטווח שנבחר.</EmptyState>}
      {rows.length > 0 && (
        <DataGrid label="השוואת עובדים">
          <thead>
            <tr>
              <Th>תחנה</Th><Th>עובד</Th><Th>שעות ייצור</Th><Th>יח׳ טובות</Th><Th>יח׳ לשעה בפועל</Th><Th>קצב מדורג</Th>
              <Th>מהקצב המדורג</Th><Th>הכנה</Th><Th>עצירה</Th><Th>סיבות מובילות</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={`${row.workerId}-${row.stationId}`} className="hover:bg-muted/40">
                <Td>{row.stationName ?? "—"}</Td>
                <Td><span className="font-medium">{row.workerName}</span> <span className="text-xs text-muted-foreground"><bdi>{row.workerCode}</bdi></span></Td>
                <Td>{formatMinutesHe(row.productionSeconds)}</Td>
                <Td>{formatNumberHe(row.goodUnits)}</Td>
                <Td>{formatNumberHe(row.unitsPerHour)}</Td>
                <Td>{row.ratedUnitsPerHour ? formatNumberHe(row.ratedUnitsPerHour) : <span className="text-muted-foreground">לא הוגדר</span>}</Td>
                <Td>
                  {row.pctOfRated === null ? (
                    <StatusDot tone="muted" label="אין השוואה" />
                  ) : (
                    <StatusDot tone={row.isLow ? "watch" : "ok"} label={`${formatNumberHe(row.pctOfRated)}%`} />
                  )}
                </Td>
                <Td>{formatMinutesHe(row.setupSeconds)}</Td>
                <Td>{formatMinutesHe(row.stoppageSeconds)}</Td>
                <Td className="min-w-[220px]"><ReasonsText reasons={row.reasons} /></Td>
              </tr>
            ))}
          </tbody>
        </DataGrid>
      )}
      {data && data.reasons.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-sm font-semibold text-foreground">זמני הכנה ועצירה לפי סיבה</h2>
          <DataGrid label="זמני הכנה ועצירה לפי סיבה">
            <thead>
              <tr><Th>סיבה</Th><Th>סוג</Th><Th>זמן מצטבר</Th><Th>מספר פעמים</Th></tr>
            </thead>
            <tbody>
              {data.reasons.map((reason) => (
                <tr key={`${reason.machineState}-${reason.label}`}>
                  <Td>{reason.label}</Td>
                  <Td>{MACHINE_STATE_LABEL[reason.machineState]}</Td>
                  <Td>{formatMinutesHe(reason.seconds)}</Td>
                  <Td>{formatNumberHe(reason.eventCount)}</Td>
                </tr>
              ))}
            </tbody>
          </DataGrid>
        </div>
      )}
    </section>
  );
};

export default function LaborReportPage() {
  const { hasAccess } = useAdminGuard();
  const { user } = usePortal();
  const hr = canAccessHr(user);
  const [tab, setTab] = useState<TabId>("day");
  const [range, setRange] = useState<DateRange | undefined>(() => defaultRange(7));
  const keys = rangeKeys(range);

  if (!hasAccess) return null;

  return (
    <AdminLayout
      header={
        <LaborHeader
          icon={Timer}
          title="שעות עבודה ועלות"
          tabs={TABS}
          activeTab={tab}
          onTabChange={setTab}
          actions={hr ? <Link href="/admin/hr/attendance" className="text-sm text-foreground underline underline-offset-4">נוכחות והתאמה</Link> : undefined}
        />
      }
    >
      <div dir="rtl" className="space-y-4">
        <RangeBar value={range} onChange={setRange} />
        {!keys ? (
          <EmptyState>בחרו טווח תאריכים כדי להציג את הדוח.</EmptyState>
        ) : tab === "day" ? (
          hr ? <WorkerDayTab range={keys} /> : <EmptyState>נתוני נוכחות זמינים למורשי משאבי אנוש בלבד.</EmptyState>
        ) : tab === "jobs" ? (
          <JobsTab range={keys} />
        ) : (
          <CompareTab range={keys} />
        )}
      </div>
    </AdminLayout>
  );
}
