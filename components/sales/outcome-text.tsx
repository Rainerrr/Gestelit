"use client";

import { useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { OUTCOMES, STATUS, STATUS_KEYS, outcomeLabel, type OutcomeKey, type StatusKey } from "@/lib/sales/labels";
import { tokens } from "@/components/kit/tokens";

/**
 * The outcome / status of an activity as plain text (admin spec §1.9 kill list: no per-row normal-state pills).
 * Everything reads as 13px text in the row's colour; a closed-lost or handled row is muted. Colour for exceptions
 * (a late callback) lives in the callback cell, not here.
 */

const MUTED = new Set<string>(["lost", "done"]);

export function outcomeOrStatusText(row: { outcome?: OutcomeKey | null; status?: string | null; type?: string | null }) {
  if (row.outcome && OUTCOMES[row.outcome]) return outcomeLabel(row.outcome, row.type);
  return STATUS[row.status as StatusKey]?.label ?? (row.status || "—");
}

const mutedOf = (row: { outcome?: OutcomeKey | null; status?: string | null }) =>
  row.outcome ? row.outcome === "lost" : MUTED.has(String(row.status));

export function OutcomeText({ row, className }: { row: { outcome?: OutcomeKey | null; status?: string | null; type?: string | null }; className?: string }) {
  const text = outcomeOrStatusText(row);
  return (
    <span title={text} className={cn("block truncate text-[13px]", mutedOf(row) ? "text-muted-foreground" : "text-foreground", className)}>
      {text}
    </span>
  );
}

/**
 * The same text as a quiet menu button (rows the viewer logged): "דיברתי ⌄". Opens the status list; no capsule.
 */
export function StatusTextMenu({ row, onChange, disabled, className }: {
  row: { outcome?: OutcomeKey | null; status?: string | null; type?: string | null };
  onChange: (status: StatusKey) => void;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const text = outcomeOrStatusText(row);
  const status = row.status as StatusKey;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={`מצב: ${text}. שינוי מצב`}
          onClick={(event) => event.stopPropagation()}
          className={cn(
            "inline-flex max-w-full items-center gap-0.5 rounded text-[13px] hover:text-primary disabled:opacity-60",
            mutedOf(row) ? "text-muted-foreground" : "text-foreground",
            tokens.focusRing,
            className,
          )}
        >
          <span className="truncate">{text}</span>
          <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden />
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
