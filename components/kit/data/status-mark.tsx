"use client";

import { useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import {
  DORMANCY,
  DUE,
  OUTCOMES,
  STATUS,
  STATUS_KEYS,
  MINE_LABEL,
  NO_OWNER_LABEL,
  outcomeLabel,
  ownerOf,
  touchLabelText,
  type DormancyBucket,
  type Due,
  type OutcomeKey,
  type StatusKey,
  type Tone,
} from "@/lib/sales/labels";
import { touchLabel } from "@/lib/sales/format";
import { tones, toneDot, tokens } from "@/components/kit/tokens";

/** Dot + label pills, h-6. Never buttons, except StatusPill with `menu`. */

const pillBase = "inline-flex h-6 max-w-full shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-[12px] font-medium";

export function Pill({ tone = "neutral", dot = true, children, className, title }: { tone?: Tone; dot?: boolean; children: React.ReactNode; className?: string; title?: string }) {
  return (
    <span className={cn(pillBase, tones[tone], className)} title={title}>
      {dot ? <span aria-hidden className={cn("h-1.5 w-1.5 shrink-0 rounded-full", toneDot[tone])} /> : null}
      <span className="truncate">{children}</span>
    </span>
  );
}

export function StatusPill({ status, menu, onChange, disabled }: { status: StatusKey | string; menu?: boolean; onChange?: (status: StatusKey) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const def = STATUS[status as StatusKey] ?? { label: status || "—", tone: "neutral" as Tone };
  if (!menu || !onChange) return <Pill tone={def.tone}>{def.label}</Pill>;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={`מצב: ${def.label}. שינוי מצב`}
          onClick={(event) => event.stopPropagation()}
          className={cn(pillBase, tones[def.tone], "cursor-pointer pe-1.5", tokens.focusRing)}
        >
          <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", toneDot[def.tone])} />
          {def.label}
          <ChevronDown className="h-3 w-3" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent dir="rtl" align="start" className="w-44 p-1" onClick={(event) => event.stopPropagation()}>
        <ul role="listbox" aria-label="שינוי מצב">
          {STATUS_KEYS.map((key) => (
            <li key={key}>
              <button
                type="button"
                role="option"
                aria-selected={key === status}
                onClick={() => {
                  setOpen(false);
                  if (key !== status) onChange(key);
                }}
                className="flex min-h-10 w-full items-center gap-2 rounded px-2 text-start text-[14px] hover:bg-accent"
              >
                <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", toneDot[STATUS[key].tone])} />
                <span className="flex-1">{STATUS[key].label}</span>
                {key === status ? <Check className="h-4 w-4 text-primary" aria-hidden /> : null}
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

export function OutcomePill({ outcome, type }: { outcome: OutcomeKey; type?: string | null }) {
  const def = OUTCOMES[outcome];
  if (!def) return null;
  return <Pill tone={def.tone}>{outcomeLabel(outcome, type)}</Pill>;
}

/** "שיחה 3" (or the touch label the backend returned). */
export function TouchPill({ type, seq, label }: { type: string; seq?: number | null; label?: string | null }) {
  return <Pill tone="neutral" dot={false} className="bg-transparent px-0 text-foreground">{touchLabelText(label) || touchLabel(type, seq)}</Pill>;
}

/** "שלי" for own customers; "של X" for others (lock icon is added by the caller for reps). */
export function OwnerBadge({ mine, name }: { mine: boolean; name?: string | null }) {
  if (mine) return <Pill tone="primary" dot={false}>{MINE_LABEL}</Pill>;
  if (!name) return <span className="truncate text-[13px] text-muted-foreground">{NO_OWNER_LABEL}</span>;
  return <span className="truncate text-[13px] text-muted-foreground">{ownerOf(name)}</span>;
}

export function DormancyPill({ bucket }: { bucket: DormancyBucket }) {
  const def = DORMANCY[bucket];
  if (!def) return null;
  return <Pill tone={def.tone}>{def.label}</Pill>;
}

/** Red/amber/neutral dot with a text label (H14). `label` overrides the default "באיחור"/"היום". */
export function DueDot({ due, label, className }: { due: Due; label?: string; className?: string }) {
  const def = DUE[due];
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-[13px]", due === "late" ? "text-late" : due === "today" ? "text-due" : "text-muted-foreground", className)}>
      <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", toneDot[def.tone])} />
      {label ?? def.label}
    </span>
  );
}

/* ---------- StatusMark (admin spec §3.3): dot + word, exceptions only ---------- */

export type StatusMarkTone = "late" | "due" | "ok" | "neutral" | "muted";

const MARK_TEXT: Record<StatusMarkTone, string> = {
  late: "text-late",
  due: "text-due",
  ok: "text-ok",
  neutral: "text-foreground",
  muted: "text-muted-foreground",
};
const MARK_DOT: Record<StatusMarkTone, string | null> = {
  late: "bg-late",
  due: "bg-due",
  ok: null,
  neutral: null,
  muted: null,
};

/**
 * 12/500 status word. Only late/due get the 6px dot. Normal states render nothing: pass `normal` (or no text)
 * and the component returns null. A system force-close is `tone="muted"` "נסגרה אוטומטית", never "הושלמה".
 */
export function StatusMark({ text, tone = "neutral", normal, title, className }: {
  text?: string | null;
  tone?: StatusMarkTone;
  /** True for a normal state: renders nothing (R4). */
  normal?: boolean;
  title?: string;
  className?: string;
}) {
  if (normal || !text) return null;
  const dot = MARK_DOT[tone];
  return (
    <span title={title} className={cn("inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] font-medium", MARK_TEXT[tone], className)}>
      {dot ? <span aria-hidden className={cn("h-1.5 w-1.5 shrink-0 rounded-full", dot)} /> : null}
      {text}
    </span>
  );
}
