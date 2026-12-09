"use client";

import { useId, useRef, useState } from "react";
import { Check, ChevronDown, Paperclip, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CONTACT_REASONS, eventTypeLabel, OUTCOMES, type StatusKey } from "@/lib/sales/labels";
import { date as formatDate, dateTime } from "@/lib/sales/format";
import { StatusPill } from "@/components/sales/ui/pills";
import { tokens } from "@/components/sales/ui/tokens";
import { AddToCalendarButton } from "@/components/sales/add-to-calendar-button";
import { CALLBACK_OPTIONS, CallbackChips } from "./callback-chips";
import { derivedStatus, toLocalInput, type FollowUpChoice, type ReportState } from "./report-model";

/**
 * פרטים נוספים (spec §4.4, H6): collapsed in create mode, open in edit mode. All optional.
 * מתי לחזור moves up next to the outcome when the outcome reveals it; here it then shows the date and the ICS button.
 */

export const MAX_FILES = 5;
export const MAX_FILES_BYTES = 25 * 1024 * 1024;

const fieldLabel = "text-[14px] font-medium";
const inputClass = cn("h-12 w-full rounded-md border border-input bg-background px-3 lg:h-10", tokens.input, tokens.focusRing);

export function MoreDetails({
  state, mode, defaultOpen, onChange, onFollowUp, contactSuggestions, files, onFiles, canAskAi, onTidy, tidying, salesperson, disabled,
}: {
  state: ReportState;
  mode: "create" | "edit";
  defaultOpen: boolean;
  onChange: (patch: Partial<Pick<ReportState, "contactPerson" | "contactReason" | "nextAction" | "estimatedValue" | "occurredAt" | "statusOverride">>) => void;
  onFollowUp: (choice: FollowUpChoice | null, date: string | null) => void;
  contactSuggestions: string[];
  files: File[];
  onFiles: (files: File[]) => void;
  canAskAi: boolean;
  onTidy: () => void;
  tidying: boolean;
  salesperson?: string | null;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [editingTime, setEditingTime] = useState(Boolean(state.occurredAt) && mode === "create");
  const [nowLocal] = useState(() => toLocalInput(new Date().toISOString()));
  const baseId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const inlineFollowUp = state.outcome ? ["callback", "meeting_time", "quote"].includes(OUTCOMES[state.outcome].inlineField) : false;
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);

  const handleFiles = (list: FileList | null) => {
    if (!list) return;
    const next = [...files];
    for (const file of Array.from(list)) {
      if (next.length >= MAX_FILES) break;
      if (next.reduce((sum, item) => sum + item.size, 0) + file.size > MAX_FILES_BYTES) continue;
      if (!next.some((item) => item.name === file.name && item.size === file.size)) next.push(file);
    }
    onFiles(next);
  };

  return (
    <section className="border-t pt-3">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`${baseId}-body`}
        onClick={() => setOpen((value) => !value)}
        className={cn("flex min-h-11 w-full items-center gap-1.5 rounded text-[15px] font-medium text-foreground lg:min-h-9 lg:text-sm", tokens.focusRing)}
      >
        <ChevronDown className={cn("h-4 w-4 transition-transform", !open && "rotate-90")} aria-hidden />
        פרטים נוספים
      </button>
      {open ? (
        <div id={`${baseId}-body`} className="space-y-5 pt-3">
          {mode === "edit" ? (
            <div className="flex items-center gap-3">
              <span className={fieldLabel}>מצב</span>
              <StatusPill status={derivedStatus(state)} menu disabled={disabled} onChange={(status: StatusKey) => onChange({ statusOverride: status })} />
            </div>
          ) : null}

          <label className="block space-y-1.5">
            <span className={fieldLabel}>איש קשר</span>
            <input
              list={contactSuggestions.length ? `${baseId}-contacts` : undefined}
              autoComplete="off"
              value={state.contactPerson}
              disabled={disabled}
              onChange={(event) => onChange({ contactPerson: event.target.value })}
              className={inputClass}
            />
            {contactSuggestions.length ? (
              <datalist id={`${baseId}-contacts`}>
                {contactSuggestions.map((name) => <option key={name} value={name} />)}
              </datalist>
            ) : null}
          </label>

          <div className="space-y-2">
            <p id={`${baseId}-reason`} className={fieldLabel}>סיבת פנייה</p>
            <div role="radiogroup" aria-labelledby={`${baseId}-reason`} className="flex flex-wrap gap-2">
              {CONTACT_REASONS.map((reason) => {
                const selected = state.contactReason === reason;
                return (
                  <button
                    key={reason}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={disabled}
                    onClick={() => onChange({ contactReason: selected ? null : reason })}
                    className={cn(tokens.chip, selected ? tokens.chipSelected : tokens.chipIdle, tokens.focusRing)}
                  >
                    {selected ? <Check className="h-3.5 w-3.5" aria-hidden /> : null}
                    {reason}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <p id={`${baseId}-callback`} className={fieldLabel}>מתי לחזור</p>
            {inlineFollowUp ? (
              <p className={tokens.meta}>{state.followUpDate ? formatDate(state.followUpDate) : "—"}</p>
            ) : (
              <CallbackChips
                labelId={`${baseId}-callback`}
                options={CALLBACK_OPTIONS}
                choice={state.followUpChoice}
                date={state.followUpDate}
                onChange={onFollowUp}
                disabled={disabled}
              />
            )}
            {state.followUpDate ? (
              <AddToCalendarButton
                date={state.followUpDate}
                customerName={state.customer?.name}
                customerCode={state.customer?.code}
                nextAction={state.nextAction || null}
                eventTypeLabel={eventTypeLabel(state.type)}
                contactPerson={state.contactPerson || null}
                salesperson={salesperson}
                className="-ms-2"
              />
            ) : null}
          </div>

          <label className="block space-y-1.5">
            <span className={fieldLabel}>הצעד הבא</span>
            <input
              autoComplete="off"
              maxLength={300}
              value={state.nextAction}
              disabled={disabled}
              onChange={(event) => onChange({ nextAction: event.target.value })}
              className={inputClass}
            />
          </label>

          <label className="block max-w-[260px] space-y-1.5">
            <span className={fieldLabel}>שווי משוער ₪</span>
            <input
              inputMode="decimal"
              dir="ltr"
              autoComplete="off"
              value={state.estimatedValue}
              disabled={disabled}
              onChange={(event) => onChange({ estimatedValue: event.target.value })}
              className={cn(inputClass, "text-right tabular-nums")}
            />
          </label>

          <div className="space-y-1.5">
            <p className={fieldLabel}>מועד הפעילות</p>
            {editingTime || mode === "edit" ? (
              <input
                type="datetime-local"
                aria-label="מועד הפעילות"
                value={state.occurredAt ?? nowLocal ?? ""}
                max={nowLocal ?? undefined}
                disabled={disabled}
                onChange={(event) => onChange({ occurredAt: event.target.value || null })}
                className={cn(inputClass, "max-w-[260px]")}
              />
            ) : (
              <p className="flex items-center gap-2 text-[15px] lg:text-sm">
                <span>{state.occurredAt ? dateTime(new Date(state.occurredAt).toISOString()) : "עכשיו"}</span>
                <span aria-hidden className="text-muted-foreground">·</span>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => setEditingTime(true)}
                  className={cn("min-h-11 rounded px-1 text-primary hover:underline lg:min-h-8", tokens.focusRing)}
                >
                  שינוי
                </button>
              </p>
            )}
          </div>

          {mode === "create" ? (
            <div className="space-y-2">
              <p className={fieldLabel}>קבצים</p>
              {files.length ? (
                <ul className="flex flex-wrap gap-2">
                  {files.map((file) => (
                    <li key={`${file.name}-${file.size}`} className={cn(tokens.chip, "max-w-[240px] border-border bg-muted/50 pe-1")}>
                      <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="truncate">{file.name}</span>
                      <button
                        type="button"
                        disabled={disabled}
                        aria-label={`הסרת ${file.name}`}
                        onClick={() => onFiles(files.filter((item) => item !== file))}
                        className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-full hover:bg-accent", tokens.focusRing)}
                      >
                        <X className="h-3.5 w-3.5" aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              {files.length < MAX_FILES && totalBytes < MAX_FILES_BYTES ? (
                <>
                  <Button type="button" variant="outline" disabled={disabled} className="h-11 gap-1.5 lg:h-9" onClick={() => fileRef.current?.click()}>
                    <Paperclip className="h-4 w-4" aria-hidden />
                    קבצים
                  </Button>
                  <input
                    ref={fileRef}
                    type="file"
                    multiple
                    className="sr-only"
                    tabIndex={-1}
                    aria-hidden
                    onChange={(event) => {
                      handleFiles(event.target.files);
                      event.target.value = "";
                    }}
                  />
                </>
              ) : null}
            </div>
          ) : null}

          {canAskAi ? (
            <Button
              type="button"
              variant="ghost"
              disabled={disabled || tidying || !state.note.trim()}
              onClick={onTidy}
              className="-ms-2 h-11 gap-1.5 text-primary lg:h-9"
            >
              <Sparkles className="h-4 w-4" aria-hidden />
              {tidying ? "מסדר…" : "סדרו לי את הטקסט"}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
