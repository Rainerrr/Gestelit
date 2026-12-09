"use client";

import { useId, useRef } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { israelDate, addDays } from "@/lib/sales/dates";
import { shortDate } from "@/lib/sales/format";
import { tokens } from "@/components/sales/ui/tokens";
import { followUpDateFor, type FollowUpChoice } from "./report-model";

/**
 * Date chips for מתי לחזור / מועד הפגישה (spec §4.4, §5). "תאריך…" reveals a native date input (16px on phone,
 * Sunday-first in the OS picker). Tapping the selected chip clears it. A voice suggestion shows dashed.
 */

export type ChipOption = { choice: FollowUpChoice; label: string };

export const CALLBACK_OPTIONS: ChipOption[] = [
  { choice: "1", label: "מחר" },
  { choice: "3", label: "3 ימים" },
  { choice: "7", label: "שבוע" },
  { choice: "date", label: "תאריך…" },
];

/** שלחתי הצעה preselects 2 days (§0.14). */
export const QUOTE_CALLBACK_OPTIONS: ChipOption[] = [
  { choice: "1", label: "מחר" },
  { choice: "2", label: "2 ימים" },
  { choice: "3", label: "3 ימים" },
  { choice: "7", label: "שבוע" },
  { choice: "date", label: "תאריך…" },
];

export const MEETING_OPTIONS: ChipOption[] = [
  { choice: "1", label: "מחר" },
  { choice: "sunday", label: "יום א׳" },
  { choice: "date", label: "בחירת מועד" },
];

export function CallbackChips({ options, choice, date, onChange, suggestedDate, disabled, labelId }: {
  options: ChipOption[];
  choice: FollowUpChoice | null;
  date: string | null;
  onChange: (choice: FollowUpChoice | null, date: string | null) => void;
  /** Voice suggestion: the chip that would produce this date gets a dashed outline. */
  suggestedDate?: string | null;
  disabled?: boolean;
  labelId?: string;
}) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const today = israelDate();
  const suggestedChoice = suggestedDate
    ? options.find((option) => option.choice !== "date" && followUpDateFor(option.choice, today) === suggestedDate)?.choice ?? "date"
    : null;

  const handlePick = (option: ChipOption) => {
    if (choice === option.choice) {
      onChange(null, null);
      return;
    }
    if (option.choice === "date") {
      onChange("date", date && date >= today ? date : null);
      requestAnimationFrame(() => {
        const input = inputRef.current;
        if (!input) return;
        input.focus();
        try {
          input.showPicker?.();
        } catch {
          // showPicker needs a user gesture in some browsers; the focused input is enough.
        }
      });
      return;
    }
    onChange(option.choice, followUpDateFor(option.choice, today));
  };

  return (
    <div className="space-y-2">
      <div role="radiogroup" aria-labelledby={labelId} className="flex flex-wrap gap-2">
        {options.map((option) => {
          const selected = choice === option.choice;
          const label = option.choice === "date" && selected && date ? shortDate(date) : option.label;
          return (
            <button
              key={option.choice}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              onClick={() => handlePick(option)}
              className={cn(
                tokens.chip,
                selected ? tokens.chipSelected : tokens.chipIdle,
                suggestedChoice === option.choice && !selected && "border-2 border-dashed border-primary",
                tokens.focusRing,
              )}
            >
              {selected ? <Check className="h-3.5 w-3.5" aria-hidden /> : null}
              {label}
            </button>
          );
        })}
      </div>
      {choice === "date" ? (
        <input
          ref={inputRef}
          id={inputId}
          type="date"
          aria-label="תאריך"
          min={today}
          max={addDays(today, 365)}
          value={date ?? ""}
          disabled={disabled}
          onChange={(event) => onChange("date", event.target.value || null)}
          className={cn("h-11 w-full max-w-[220px] rounded-md border border-input bg-background px-3 lg:h-9", tokens.input, tokens.focusRing)}
        />
      ) : null}
    </div>
  );
}
