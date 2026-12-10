"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ChevronDown, ChevronLeft, Paperclip, Pencil } from "lucide-react";
import { cn } from "@/lib/utils";
import { canEditActivity } from "@/lib/sales/permissions";
import { useSalesSession } from "@/lib/sales/use-sales-session";
import { outcomeLabel, ownerOf, statusLabel, type StatusKey } from "@/lib/sales/labels";
import { relative, dateTime, shortDate } from "@/lib/sales/format";
import type { ActivityView } from "@/lib/sales/data/activity";
import { TouchPill } from "./pills";
import { OutcomeText, StatusTextMenu } from "@/components/sales/outcome-text";
import { SkeletonRows } from "./states";
import { tokens } from "./tokens";

/**
 * One activity in any list (spec §3.3): touch label + the outcome as plain text, note clamp (1 line table,
 * 2 lines item/timeline, ▸ expands), next step, callback, "רשם/ה: X". Owner subline "של X" only when
 * owner ≠ logger. Edit/status only for rows the viewer logged.
 */

export type ActivityRowProps = {
  row: ActivityView;
  variant: "table" | "item" | "compact" | "timeline";
  showCustomer?: boolean;
  showLogger?: boolean;
  ownerSubline?: boolean;
  onEdit?: (row: ActivityView) => void;
  onStatus?: (row: ActivityView, status: StatusKey) => void;
};

const customerHref = (row: ActivityView) => (row.clientRef ? `/sales/clients/${encodeURIComponent(row.clientRef)}` : null);

const ownerDiffers = (row: ActivityView) =>
  Boolean(row.ownerName) && (row.ownerId ? row.ownerId !== row.loggerId : row.ownerName !== row.loggerName);

function CustomerName({ row, className, stretched }: { row: ActivityView; className?: string; stretched?: boolean }) {
  const href = customerHref(row);
  if (!href) return <span className={cn("truncate font-medium", className)}>{row.customerName}</span>;
  return (
    <Link
      href={href}
      onClick={(event) => event.stopPropagation()}
      // `stretched`: the link covers the whole (relative) row, so the full 44px row opens the customer (H4, H8).
      className={cn("truncate font-medium hover:underline", stretched && "after:absolute after:inset-0", tokens.focusRing, className)}
    >
      {row.customerName}
    </Link>
  );
}

function StatusOrOutcome({ row, editable, onStatus }: { row: ActivityView; editable: boolean; onStatus?: ActivityRowProps["onStatus"] }) {
  // Plain text, never a capsule (admin §1.9); the viewer's own rows get the same text as a quiet menu button.
  if (editable && onStatus) return <StatusTextMenu row={row} onChange={(status) => onStatus(row, status)} />;
  return <OutcomeText row={row} className="inline" />;
}

function Note({ text, lines, className }: { text: string; lines: 1 | 2; className?: string }) {
  const [open, setOpen] = useState(false);
  if (!text) return null;
  const long = text.length > (lines === 1 ? 60 : 110) || text.includes("\n");
  return (
    <div className={cn("flex min-w-0 items-start gap-1", className)}>
      <p className={cn("min-w-0 flex-1 whitespace-pre-line break-words", !open && (lines === 1 ? "line-clamp-1" : "line-clamp-2"))}>{text}</p>
      {long ? (
        <button
          type="button"
          aria-expanded={open}
          aria-label={open ? "הצגת פחות" : "הצגת ההערה המלאה"}
          onClick={(event) => {
            event.stopPropagation();
            setOpen((value) => !value);
          }}
          className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent", tokens.focusRing)}
        >
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
      ) : null}
    </div>
  );
}

function Meta({ row, showLogger }: { row: ActivityView; showLogger?: boolean }) {
  const parts: ReactNode[] = [];
  if (row.nextStep) parts.push(<span key="next">הצעד הבא: {row.nextStep}</span>);
  if (row.callbackDate) parts.push(<span key="cb">חזרה {shortDate(row.callbackDate)}</span>);
  if (showLogger) parts.push(<span key="logger">רשם/ה: {row.loggerName}</span>);
  if (row.attachments.length) parts.push(<span key="files" className="inline-flex items-center gap-0.5"><Paperclip className="h-3 w-3" aria-hidden />{row.attachments.length}</span>);
  if (!parts.length) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 text-[13px] text-muted-foreground">
      {parts.map((part, index) => <span key={index} className="inline-flex items-center gap-1.5">{index > 0 ? <span aria-hidden>·</span> : null}{part}</span>)}
    </p>
  );
}

/**
 * The edit slot at the row end: the pencil on rows the viewer may edit, an empty spacer of the same width on the rest,
 * so the timestamp before it sits in one column down the list. No slot when the list has no edit action.
 */
function EditSlot({ row, editable, onEdit }: { row: ActivityView; editable: boolean; onEdit?: (row: ActivityView) => void }) {
  if (!onEdit) return null;
  if (editable) return <EditButton row={row} onEdit={onEdit} />;
  return <span aria-hidden className="min-h-11 min-w-11 shrink-0 lg:min-h-8 lg:min-w-8" />;
}

function EditButton({ row, onEdit }: { row: ActivityView; onEdit: (row: ActivityView) => void }) {
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onEdit(row);
      }}
      aria-label="עריכה"
      className={cn("flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent lg:min-h-8 lg:min-w-8", tokens.focusRing)}
    >
      <Pencil className="h-4 w-4" />
    </button>
  );
}

export function ActivityRow({ row, variant, showCustomer = true, showLogger, ownerSubline = true, onEdit, onStatus }: ActivityRowProps) {
  const { user } = useSalesSession();
  const editable = canEditActivity(user, row);
  const subline = ownerSubline && ownerDiffers(row) ? ownerOf(row.ownerName ?? "") : null;
  const when = <time dateTime={row.at} title={dateTime(row.at)} className="shrink-0 tabular-nums">{relative(row.at)}</time>;
  const touch = <TouchPill type={row.type} seq={row.touchNo} label={row.touchLabel} />;

  if (variant === "compact") {
    // "היום 10:42 · גליל · שיחה 3 · דיברתי" (spec §4.2): the outcome (or, for rows without one, a decided status)
    // as muted meta.
    const result = row.outcome ? outcomeLabel(row.outcome, row.type) : row.status === "won" || row.status === "lost" || row.status === "follow_up" ? statusLabel(row.status) : null;
    return (
      <div className="relative flex min-h-11 min-w-0 items-center gap-2 text-[14px]">
        <span className="shrink-0 text-[13px] text-muted-foreground">{when}</span>
        {showCustomer ? <CustomerName row={row} stretched className="min-w-0 max-w-[45%]" /> : null}
        <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
          <span aria-hidden>·</span>{touch}
          {result ? <><span aria-hidden>·</span><span className="truncate text-[13px]">{result}</span></> : null}
        </span>
        {showLogger ? <span className="ms-auto shrink-0 truncate text-[12px] text-muted-foreground">{row.loggerName}</span> : null}
      </div>
    );
  }

  if (variant === "table") {
    return (
      <div className="flex min-h-11 min-w-0 items-center gap-3 text-sm">
        <span className="w-24 shrink-0 text-[13px] text-muted-foreground">{when}</span>
        {showCustomer ? (
          <span className="flex w-44 min-w-0 shrink-0 flex-col">
            <CustomerName row={row} />
            {subline ? <span className="truncate text-[12px] text-muted-foreground">{subline}</span> : null}
          </span>
        ) : null}
        <span className="w-20 shrink-0">{touch}</span>
        <span className="w-24 shrink-0"><StatusOrOutcome row={row} editable={editable} onStatus={onStatus} /></span>
        <Note text={row.note} lines={1} className="min-w-0 flex-1" />
        {row.callbackDate ? <span className="shrink-0 text-[13px] tabular-nums text-muted-foreground">{shortDate(row.callbackDate)}</span> : null}
        {showLogger ? <span className="w-24 shrink-0 truncate text-[13px] text-muted-foreground">{row.loggerName}</span> : null}
        <EditSlot row={row} editable={editable} onEdit={onEdit} />
      </div>
    );
  }

  if (variant === "item") {
    return (
      <div className="min-w-0 space-y-1 text-[15px] lg:text-sm">
        <div className="flex min-w-0 items-center justify-between gap-2">
          {showCustomer ? <CustomerName row={row} /> : <span className="flex items-center gap-1.5">{touch}</span>}
          <span className="text-[13px] text-muted-foreground">{when}</span>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <StatusOrOutcome row={row} editable={editable} onStatus={onStatus} />
          {showCustomer ? touch : null}
          {subline ? <span className="text-[13px] text-muted-foreground">{subline}</span> : null}
        </div>
        <Note text={row.note} lines={2} />
        <div className="flex items-center justify-between gap-2">
          <Meta row={row} showLogger={showLogger} />
          {editable && onEdit ? <EditButton row={row} onEdit={onEdit} /> : null}
        </div>
      </div>
    );
  }

  // timeline (customer page history)
  return (
    <div className="min-w-0 space-y-1.5 text-[15px] lg:text-sm">
      <div className="flex min-w-0 items-center gap-2">
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-[13px] text-muted-foreground">רשם/ה: {row.loggerName}</span>
          {touch}
          <StatusOrOutcome row={row} editable={editable} onStatus={onStatus} />
        </span>
        <span className="shrink-0 text-[13px] text-muted-foreground">{when}</span>
        <EditSlot row={row} editable={editable} onEdit={onEdit} />
      </div>
      <Note text={row.note} lines={2} />
      <Meta row={row} />
    </div>
  );
}

/** A list of ActivityRows on one surface (H5), with skeleton and empty slot. */
export function ActivityList({ rows, variant, loading, empty, className, ...rowProps }: {
  rows: ActivityView[];
  variant: ActivityRowProps["variant"];
  loading?: boolean;
  empty?: ReactNode;
  className?: string;
} & Omit<ActivityRowProps, "row" | "variant">) {
  if (loading && rows.length === 0) return <div className={cn(tokens.surface, className)}><SkeletonRows count={variant === "compact" ? 5 : 4} variant={variant === "compact" ? "compact" : "item"} /></div>;
  if (!rows.length) return empty ? <div className={cn(tokens.surface, className)}>{empty}</div> : null;
  return (
    <ul className={cn(tokens.surface, tokens.rowDivider, className)}>
      {rows.map((row) => (
        <li key={row.id} className={variant === "compact" ? "px-3" : "px-3 py-3"}>
          <ActivityRow row={row} variant={variant} {...rowProps} />
        </li>
      ))}
    </ul>
  );
}
