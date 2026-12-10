"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Paperclip, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { StatusKey } from "@/lib/sales/labels";
import type { ActivityView } from "@/lib/sales/data/activity";
import { StatusTextMenu } from "@/components/sales/outcome-text";
import { tokens } from "@/components/sales/ui/tokens";
import { CallbackDate, customerHref } from "./activity-cells";

/** The row's own note element: the desktop row just above the expansion, or the phone row around it. */
const findRowNote = (node: HTMLElement): HTMLElement | null => {
  const item = node.closest("li");
  if (item) return item.querySelector<HTMLElement>("[data-activity-note]");
  const expansion = node.closest("tr");
  return expansion?.previousElementSibling?.querySelector<HTMLElement>("[data-activity-note]") ?? null;
};

const isClipped = (element: HTMLElement) =>
  element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1;

/** Whether the row shows the note cut (ellipsis / line clamp): only then the expansion repeats it in full. */
function useNoteTruncated(note: string | null) {
  const ref = useRef<HTMLDivElement>(null);
  // Before measuring: long or multi-line notes are assumed cut.
  const [truncated, setTruncated] = useState(() => Boolean(note && (note.length > 60 || note.includes("\n"))));
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || !note) return;
    const measure = () => {
      const element = findRowNote(node);
      if (element) setTruncated(isClipped(element));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [note]);
  return { ref, truncated };
}

const empty = <span className="text-muted-foreground">—</span>;

/**
 * Expanded row (spec §4.5): the full note (only when the row cuts it) · הצעד הבא · איש קשר · סיבת פנייה · קבצים,
 * each "—" when empty (and חזרה where the column is hidden), then [פתיחת הלקוח] [שינוי מצב ▾] [עריכה]. Status and
 * edit only on rows the viewer logged.
 */
export function ActivityExpanded({ row, canEdit, canWrite, onStatus, onEdit }: {
  row: ActivityView;
  canEdit: boolean;
  canWrite: boolean;
  onStatus: (row: ActivityView, status: StatusKey) => void;
  onEdit: (row: ActivityView) => void;
}) {
  const href = customerHref(row);
  const { ref, truncated } = useNoteTruncated(row.note);
  const details: { key: string; label: string; value: ReactNode; className?: string }[] = [];
  // The חזרה column shows from xl; between md and xl it lives here (the phone row already shows it).
  if (row.callbackDate) details.push({ key: "callback", label: "חזרה", value: <CallbackDate row={row} />, className: "max-md:hidden xl:hidden" });
  details.push({ key: "next", label: "הצעד הבא", value: row.nextStep || empty });
  details.push({ key: "contact", label: "איש קשר", value: row.contactPerson || empty });
  details.push({ key: "reason", label: "סיבת פנייה", value: row.contactReason || empty });
  details.push({
    key: "files",
    label: "קבצים",
    value: row.attachments.length ? (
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
    ) : empty,
  });

  const editable = canEdit && canWrite;

  return (
    <div ref={ref} data-row-stop className="cursor-default space-y-3 text-[15px] md:text-sm" onClick={(event) => event.stopPropagation()}>
      {row.note && truncated ? <p className="whitespace-pre-line break-words">{row.note}</p> : null}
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
            <StatusTextMenu row={row} onChange={(status) => onStatus(row, status)} className="h-8 rounded-md border border-border px-2" />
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
