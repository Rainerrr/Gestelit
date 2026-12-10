"use client";

import { useMemo, type ReactNode } from "react";
import Link from "next/link";
import { DataTable, type DataColumn } from "@/components/kit/data/data-table";
import { DueCell, IdCell } from "@/components/kit/data/cells";
import { RouteTrack } from "@/components/kit/data/route-track";
import { EmptyLine, Footnote, InlineError, RefreshingHint } from "@/components/kit/data/states";
import { tokens } from "@/components/kit/tokens";
import { cn } from "@/lib/utils";
import { int } from "@/lib/format/display";
import { currentStation, routeSteps, type QueueRow } from "./today-data";

/** The top of the floor board on היום (§6.1): PKA · customer · product · delivery · route · good/target. */

export const QUEUE_LIMIT = 15;

const jobHref = (row: QueueRow) => `/admin/jobs?job=${encodeURIComponent(row.job.job_number)}`;

export const queueColumns: DataColumn<QueueRow>[] = [
  { key: "job", header: "פק״ע", width: 88, cell: (row) => <IdCell value={row.job.job_number} />, exportType: "id", exportValue: (row) => row.job.job_number },
  { key: "customer", header: "לקוח", cell: (row) => <bdi className="block truncate">{row.job.customer_name || "—"}</bdi>, exportValue: (row) => row.job.customer_name ?? null },
  { key: "product", header: "מוצר", hideBelow: "xl", cell: (row) => <bdi className="block truncate text-muted-foreground">{row.job.description || "—"}</bdi>, exportValue: (row) => row.job.description ?? null },
  { key: "due", header: "אספקה", width: 112, cell: (row) => <DueCell value={row.job.due_date ?? null} />, exportType: "date", exportValue: (row) => row.job.due_date?.slice(0, 10) ?? null },
  { key: "route", header: "מסלול", width: 210, cell: (row) => (row.needsSetup && !routeSteps(row).length ? <span className="text-[12px] font-medium text-due">חסרה הגדרה</span> : <RouteTrack steps={routeSteps(row)} />), exportLabel: "תחנה נוכחית", exportValue: (row) => currentStation(row) ?? (row.needsSetup ? "חסרה הגדרה" : null) },
  {
    key: "good",
    header: "תקינות / יעד",
    width: 128,
    numeric: true,
    value: (row) => row.good,
    cell: (row) => <bdi dir="ltr" className="num whitespace-nowrap">{int(row.good)} / {row.planned > 0 ? int(row.planned) : "—"}</bdi>,
    exportLabel: "תקינות",
    exportType: "integer",
  },
];

/** Excel: the same columns plus the target as its own numeric column (no "120 / 250" text in a number column). */
export const queueExportColumns: DataColumn<QueueRow>[] = [
  ...queueColumns,
  { key: "planned", header: "יעד", numeric: true, cell: () => null, value: (row) => (row.planned > 0 ? row.planned : null), exportType: "integer" },
  { key: "scrap", header: "פסולים", numeric: true, cell: () => null, value: (row) => row.scrap, exportType: "integer" },
];

export function WorkQueue({ rows, loading, refreshing, error, onRetry, exportSlot }: {
  rows: QueueRow[] | null;
  loading: boolean;
  refreshing: boolean;
  error: boolean;
  onRetry: () => void;
  /** The ghost "⤓" on the table title row (spec §3.2). */
  exportSlot?: ReactNode;
}) {
  const shown = useMemo(() => (rows ?? []).slice(0, QUEUE_LIMIT), [rows]);
  const total = rows?.length ?? null;
  return (
    <section aria-labelledby="queue-title" className="space-y-2">
      {/* The Section look, plus the table title row's ⤓ (Section's action slot takes one link only). */}
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border pb-1.5">
        <h2 id="queue-title" className="flex min-w-0 items-baseline gap-1.5">
          <span className={tokens.sectionTitle}>תור העבודה</span>
          {total !== null ? <span className="num text-[13px] text-muted-foreground">({int(total)})</span> : null}
        </h2>
        <div className="flex shrink-0 items-center gap-3">
          {refreshing ? <RefreshingHint /> : null}
          {exportSlot}
          <Link href="/admin/jobs" className={cn("inline-flex min-h-9 items-center text-[13px] text-primary hover:underline", tokens.focusRing)}>כל העבודות ›</Link>
        </div>
      </div>
      {error && !rows ? (
        <InlineError text="לא הצלחנו לטעון את תור העבודה." onRetry={onRetry} />
      ) : (
        <DataTable
          caption="תור העבודה"
          density="compact"
          columns={queueColumns}
          rows={shown}
          rowKey={(row) => row.job.id}
          rowHref={jobHref}
          loading={loading}
          empty={<EmptyLine text="אין עבודות פתוחות ברצפה. עבודות חדשות מגיעות משחרור מ-BINA." action={<Link href="/admin/release" className="text-primary hover:underline">לשחרור ›</Link>} />}
          screenContext={{ kind: "jobs", params: { scope: "queue", sort: "urgency" }, rowCount: total ?? 0 }}
        />
      )}
      {total !== null && total > QUEUE_LIMIT ? (
        <Footnote>{`מוצגות ${QUEUE_LIMIT} מתוך ${int(total)}, לפי דחיפות כמו בעבודות: באיחור (הוותיקות קודם), להיום, ואז לפי תאריך אספקה.`}</Footnote>
      ) : null}
    </section>
  );
}
