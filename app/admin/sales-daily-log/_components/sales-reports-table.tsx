"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { date as formatDate, dateTime, money } from "@/lib/sales/format";
import { SALES_EVENT_TYPE_LABELS, type SalesEventType, type SalesStatus } from "@/lib/data/sales-log-utils";
import type { SalesActivityLog } from "@/lib/data/sales-log";
import { DataTable, type DataColumn, type Paging } from "@/components/kit/data/data-table";
import { Money } from "@/components/kit/data/cells";
import { StatusMark } from "@/components/kit/data/status-mark";
import { israelDate } from "@/lib/sales/dates";

/**
 * יומן מכירות › דיווחים (admin spec §5.22): the reports as one compact DataTable (was a card per report), start →
 * end: מועד · לקוח · איש מכירות · סוג · מצב (exceptions only, R4) · שווי · סיכום. A row expands to the full note,
 * the next step, attachments and the outcome buttons. Money sums only when the rows share one currency (R7).
 */

const eventLabel = (type: string) => SALES_EVENT_TYPE_LABELS[type as SalesEventType] ?? type;

/** R4: "פתוח" / "חדש" are the normal state and render nothing. */
function StatusCell({ row }: { row: SalesActivityLog }) {
  switch (row.status) {
    case "follow_up": {
      const today = israelDate();
      const late = row.next_action_date && row.next_action_date < today;
      return <StatusMark text={late ? "חזרה באיחור" : "צריך לחזור"} tone={late ? "late" : "due"} />;
    }
    case "won":
      return <StatusMark text="נסגר" tone="ok" />;
    case "lost":
      return <StatusMark text="לא נסגר" tone="muted" />;
    case "done":
      return <StatusMark text="בוצע" tone="muted" />;
    default:
      return null;
  }
}

const amountOf = (row: SalesActivityLog) => row.actual_revenue ?? row.estimated_revenue ?? null;

const OUTCOMES: { status: SalesStatus; label: string }[] = [
  { status: "follow_up", label: "צריך לחזור" },
  { status: "won", label: "נסגר" },
  { status: "lost", label: "לא נסגר" },
  { status: "done", label: "בוצע" },
];

function Detail({ row, onMarkStatus }: { row: SalesActivityLog; onMarkStatus: (row: SalesActivityLog, status: SalesStatus) => void }) {
  const facts: { label: string; value: ReactNode }[] = [];
  if (row.contact_person) facts.push({ label: "איש קשר", value: row.contact_person });
  if (row.ai_next_action) facts.push({ label: "הצעד הבא", value: row.ai_next_action });
  if (row.next_action_date) facts.push({ label: "לחזור עד", value: <span className="num">{formatDate(row.next_action_date)}</span> });
  if (row.estimated_revenue !== null) facts.push({ label: "שווי משוער", value: <span className="num">{money(row.estimated_revenue, row.currency)}</span> });
  if (row.actual_revenue !== null) facts.push({ label: "נסגר בסכום", value: <span className="num">{money(row.actual_revenue, row.currency)}</span> });
  return (
    <div className="space-y-3 text-[13px]">
      {row.ai_summary && row.ai_summary !== row.raw_note ? <p className="leading-5">{row.ai_summary}</p> : null}
      <p className="whitespace-pre-wrap leading-5 text-muted-foreground">{row.raw_note}</p>
      {facts.length ? (
        <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
          {facts.map((fact) => (
            <div key={fact.label} className="flex gap-2">
              <dt className="shrink-0 text-[12px] text-ink-3">{fact.label}</dt>
              <dd className="min-w-0">{fact.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {row.attachments?.length ? (
        <p className="flex flex-wrap gap-x-3 gap-y-1">
          {row.attachments.map((attachment) => (
            <a key={attachment.id} href={attachment.public_url} target="_blank" rel="noreferrer" className="text-primary hover:underline">{attachment.file_name}</a>
          ))}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {OUTCOMES.filter((outcome) => outcome.status !== row.status).map((outcome) => (
          <Button key={outcome.status} variant="outline" size="sm" onClick={() => onMarkStatus(row, outcome.status)}>{outcome.label}</Button>
        ))}
      </div>
    </div>
  );
}

export function SalesReportsTable({ rows, paging, loading, refreshing, error, onRetry, empty, onMarkStatus }: {
  rows: SalesActivityLog[];
  paging?: Paging;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  onRetry: () => void;
  empty: ReactNode;
  onMarkStatus: (row: SalesActivityLog, status: SalesStatus) => void;
}) {
  const currencies = new Set(rows.filter((row) => amountOf(row) !== null).map((row) => row.currency || "ILS"));
  const single = currencies.size <= 1 ? [...currencies][0] ?? "ILS" : null;
  const columns: DataColumn<SalesActivityLog>[] = [
    // The date always shows in full; the time follows it and is the part that may be cut (title keeps both).
    { key: "at", header: "מועד", width: 136, truncate: false, cell: (row) => <time dateTime={row.event_at} title={dateTime(row.event_at)} className="num whitespace-nowrap">{dateTime(row.event_at)}</time>, exportType: "datetime", exportValue: (row) => row.event_at },
    { key: "customer", header: "לקוח", cell: (row) => <span className="truncate font-medium">{row.customer_name}</span>, exportValue: (row) => row.customer_name },
    { key: "rep", header: "איש מכירות", width: 132, hideBelow: "lg", cell: (row) => <span className="truncate">{row.salesperson}</span>, exportValue: (row) => row.salesperson },
    { key: "type", header: "סוג", width: 72, cell: (row) => eventLabel(row.event_type), exportValue: (row) => eventLabel(row.event_type) },
    { key: "status", header: "מצב", width: 108, cell: (row) => <StatusCell row={row} />, noExport: true },
    {
      key: "amount",
      header: single ? `שווי (${single === "ILS" ? "₪" : single})` : "שווי",
      width: 120,
      numeric: true,
      sum: Boolean(single),
      value: (row) => amountOf(row),
      formatTotal: (total) => money(total, single ?? "ILS"),
      cell: (row) => (amountOf(row) === null ? <span className="text-muted-foreground">—</span> : <Money value={amountOf(row)} currency={row.currency || "ILS"} />),
    },
    { key: "summary", header: "סיכום", hideBelow: "xl", cell: (row) => <span className="truncate text-muted-foreground">{row.ai_summary || row.raw_note}</span> },
  ];

  return (
    <DataTable
      caption="דיווחי מכירות"
      density="compact"
      columns={columns}
      rows={rows}
      rowKey={(row) => row.id}
      expandable={(row) => <Detail row={row} onMarkStatus={onMarkStatus} />}
      mobileRow={(row) => (
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-baseline justify-between gap-3">
            <span className="truncate text-[15px] font-medium">{row.customer_name}</span>
            {amountOf(row) !== null ? <span className="shrink-0 num text-[14px]">{money(amountOf(row), row.currency || "ILS")}</span> : null}
          </div>
          <p className={cn("flex flex-wrap items-center gap-x-1.5 text-[13px] text-muted-foreground")}>
            <span className="num">{dateTime(row.event_at)}</span>
            <span aria-hidden>·</span>
            <span>{eventLabel(row.event_type)}</span>
            <span aria-hidden>·</span>
            <span className="truncate">{row.salesperson}</span>
            <StatusCell row={row} />
          </p>
        </div>
      )}
      totals={single ? (paging && paging.total > rows.length ? { label: `סה״כ ${rows.length} הראשונות מתוך ${paging.total}` } : true) : false}
      paging={paging}
      loading={loading}
      refreshing={refreshing}
      error={error}
      onRetry={onRetry}
      empty={empty}
      screenContext={{ kind: "sales_activity", params: {} }}
    />
  );
}
