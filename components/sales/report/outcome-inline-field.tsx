"use client";

import { useId } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { LOST_REASONS, OUTCOMES } from "@/lib/sales/labels";
import { tokens } from "@/components/sales/ui/tokens";
import { CALLBACK_OPTIONS, CallbackChips, MEETING_OPTIONS, QUOTE_CALLBACK_OPTIONS } from "./callback-chips";
import { quoteFieldsVisible, type FollowUpChoice, type ReportState } from "./report-model";

/**
 * The one inline field an outcome reveals (spec §5 last column), pre-filled: לא ענה → מתי לחזור (מחר ✓),
 * נקבעה פגישה → מועד הפגישה, שלחתי הצעה → מס׳ הצעה + סכום + מתי לחזור (2 ימים ✓), סגרתי → שווי עסקה,
 * לא נסגר → סיבה. Quote number/amount only on the rep's own customer (the quotes API takes own customers only).
 */

const fieldLabel = "text-[14px] font-medium";
const inputClass = cn("h-12 w-full rounded-md border border-input bg-background px-3 lg:h-10", tokens.input, tokens.focusRing);

export function OutcomeInlineField({ state, onFollowUp, onChange, suggestedDate, disabled }: {
  state: ReportState;
  onFollowUp: (choice: FollowUpChoice | null, date: string | null) => void;
  onChange: (patch: Partial<Pick<ReportState, "quoteNo" | "quoteAmount" | "dealValue" | "lostReason">>) => void;
  suggestedDate?: string | null;
  disabled?: boolean;
}) {
  const baseId = useId();
  if (!state.outcome) return null;
  const field = OUTCOMES[state.outcome].inlineField;

  if (field === "callback" || field === "meeting_time") {
    const meeting = field === "meeting_time";
    return (
      <div className="space-y-2">
        <p id={`${baseId}-l`} className={fieldLabel}>{meeting ? "מועד הפגישה" : "מתי לחזור"}</p>
        <CallbackChips
          labelId={`${baseId}-l`}
          options={meeting ? MEETING_OPTIONS : CALLBACK_OPTIONS}
          choice={state.followUpChoice}
          date={state.followUpDate}
          onChange={onFollowUp}
          suggestedDate={suggestedDate}
          disabled={disabled}
        />
      </div>
    );
  }

  if (field === "quote") {
    return (
      <div className="space-y-3">
        {quoteFieldsVisible(state) ? (
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1.5">
              <span className={fieldLabel}>מס׳ הצעה</span>
              <input
                inputMode="numeric"
                dir="ltr"
                autoComplete="off"
                value={state.quoteNo}
                disabled={disabled}
                onChange={(event) => onChange({ quoteNo: event.target.value })}
                className={cn(inputClass, "text-right")}
              />
            </label>
            <label className="space-y-1.5">
              <span className={fieldLabel}>סכום ₪</span>
              <input
                inputMode="decimal"
                dir="ltr"
                autoComplete="off"
                value={state.quoteAmount}
                disabled={disabled}
                onChange={(event) => onChange({ quoteAmount: event.target.value })}
                className={cn(inputClass, "text-right tabular-nums")}
              />
            </label>
          </div>
        ) : null}
        <div className="space-y-2">
          <p id={`${baseId}-q`} className={fieldLabel}>מתי לחזור</p>
          <CallbackChips
            labelId={`${baseId}-q`}
            options={QUOTE_CALLBACK_OPTIONS}
            choice={state.followUpChoice}
            date={state.followUpDate}
            onChange={onFollowUp}
            suggestedDate={suggestedDate}
            disabled={disabled}
          />
        </div>
      </div>
    );
  }

  if (field === "deal_value") {
    return (
      <label className="block max-w-[260px] space-y-1.5">
        <span className={fieldLabel}>שווי עסקה ₪</span>
        <input
          inputMode="decimal"
          dir="ltr"
          autoComplete="off"
          value={state.dealValue}
          disabled={disabled}
          onChange={(event) => onChange({ dealValue: event.target.value })}
          className={cn(inputClass, "text-right tabular-nums")}
        />
      </label>
    );
  }

  if (field === "lost_reason") {
    return (
      <div className="space-y-2">
        <p id={`${baseId}-r`} className={fieldLabel}>סיבה</p>
        <div role="radiogroup" aria-labelledby={`${baseId}-r`} className="flex flex-wrap gap-2">
          {LOST_REASONS.map((reason) => {
            const selected = state.lostReason === reason;
            return (
              <button
                key={reason}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={disabled}
                onClick={() => onChange({ lostReason: selected ? null : reason })}
                className={cn(tokens.chip, selected ? tokens.chipSelected : tokens.chipIdle, tokens.focusRing)}
              >
                {selected ? <Check className="h-3.5 w-3.5" aria-hidden /> : null}
                {reason}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return null;
}
