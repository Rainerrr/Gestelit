"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { Paperclip, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { StatusKey } from "@/lib/sales/labels";
import type { ActivityView } from "@/lib/sales/data/activity";
import { StatusPill } from "@/components/sales/ui/pills";
import { tokens } from "@/components/sales/ui/tokens";
import { CallbackDate, customerHref } from "./activity-cells";

/**
 * Expanded row (spec §4.5): full note · הצעד הבא · איש קשר · סיבת פנייה · קבצים (and חזרה where the column is
 * hidden), then [פתיחת הלקוח] [שינוי מצב ▾] [עריכה]. Status and edit only on rows the viewer logged.
 */
export function ActivityExpanded({ row, canEdit, canWrite, onStatus, onEdit }: {
  row: ActivityView;
  canEdit: boolean;
  canWrite: boolean;
  onStatus: (row: ActivityView, status: StatusKey) => void;
  onEdit: (row: ActivityView) => void;
}) {
  const href = customerHref(row);
  const details: { key: string; label: string; value: ReactNode; className?: string }[] = [];
  // The חזרה column shows from xl; between md and xl it lives here (the phone row already shows it).
  if (row.callbackDate) details.push({ key: "callback", label: "חזרה", value: <CallbackDate row={row} />, className: "max-md:hidden xl:hidden" });
  if (row.nextStep) details.push({ key: "next", label: "הצעד הבא", value: row.nextStep });
  if (row.contactPerson) details.push({ key: "contact", label: "איש קשר", value: row.contactPerson });
  if (row.contactReason) details.push({ key: "reason", label: "סיבת פנייה", value: row.contactReason });
  if (row.attachments.length)
    details.push({
      key: "files",
      label: "קבצים",
      value: (
        <span className="flex flex-wrap gap-x-3 gap-y-1">
          {row.attachments.map((file) => (
            <a
              key={file.id}
              href={file.public_url || `/api/sales/attachments/${encodeURIComponent(file.id)}`}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => event.stopPropagation()}
              className={cn("inline-flex min-h-9 items-center gap-1 text-primary hover:underline", tokens.focusRing)}
            >
              <Paperclip className="h-3.5 w-3.5" aria-hidden />
              <span className="max-w-[16rem] truncate">{file.file_name || "קובץ"}</span>
            </a>
          ))}
        </span>
      ),
    });

  const editable = canEdit && canWrite;

  return (
    <div data-row-stop className="cursor-default space-y-3 text-[15px] md:text-sm" onClick={(event) => event.stopPropagation()}>
      {row.note ? <p className="whitespace-pre-line break-words">{row.note}</p> : null}
      {details.length ? (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5">
          {details.map((item) => (
            <div key={item.key} className={cn("contents", item.className)}>
              <dt className={cn(tokens.meta, item.className)}>{item.label}</dt>
              <dd className={cn("min-w-0 break-words", item.className)}>{item.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {href ? (
          <Button asChild variant="outline" size="sm" className="h-11 md:h-8">
            <Link href={href}>פתיחת הלקוח</Link>
          </Button>
        ) : null}
        {editable ? (
          <span className="inline-flex min-h-11 items-center gap-2 md:min-h-8">
            <span className={tokens.meta}>שינוי מצב</span>
            <StatusPill status={row.status as StatusKey} menu onChange={(status) => onStatus(row, status)} />
          </span>
        ) : null}
        {editable ? (
          <Button variant="ghost" size="sm" className="h-11 gap-1.5 md:h-8" onClick={() => onEdit(row)}>
            <Pencil className="h-4 w-4" aria-hidden />
            עריכה
          </Button>
        ) : null}
      </div>
    </div>
  );
}
