"use client";

import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { OUTCOME_KEYS, STATUS_KEYS, outcomeLabel, type EventTypeKey, type OutcomeKey, type StatusKey } from "@/lib/sales/labels";
import { SkeletonRows } from "@/components/sales/ui/states";
import { tokens } from "@/components/sales/ui/tokens";
import { SHEET_TYPES, statusText, typeLabel } from "./activity-filters";
import type { PersonOption } from "./use-activity-feed";

/**
 * Fields of the "סינון" sheet (spec §4.5): סוג · מצב · תוצאה · רושם (multi; manager, or rep in "הלקוחות שלי") ·
 * מנהל לקוח (manager, team scope). Filters apply live.
 * SPEC DEVIATION (§4.5 "סיבת פנייה" group): not offered. GET /api/sales/activities has no contact_reason filter
 * (the column is free text, read in a second query after paging), and filtering one page in the browser would make
 * the counts and pages wrong. Add the group once the feed accepts `reason=` (server filter on contact_reason).
 */

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-[13px] font-medium text-muted-foreground">{label}</legend>
      <div className="flex flex-wrap gap-2">{children}</div>
    </fieldset>
  );
}

function Choice({ selected, onClick, children, multi }: { selected: boolean; onClick: () => void; children: ReactNode; multi?: boolean }) {
  return (
    <button
      type="button"
      role={multi ? "checkbox" : "radio"}
      aria-checked={selected}
      onClick={onClick}
      className={cn(tokens.chip, tokens.focusRing, selected ? tokens.chipSelected : tokens.chipIdle)}
    >
      {multi && selected ? <Check className="h-3.5 w-3.5" aria-hidden /> : null}
      {children}
    </button>
  );
}

export type SheetValues = {
  type?: EventTypeKey;
  status?: StatusKey;
  outcome?: OutcomeKey;
  logger: string[];
  owner?: string;
};

export type SheetPatch = { type?: EventTypeKey | null; status?: StatusKey | null; outcome?: OutcomeKey | null; logger?: string[] | null; owner?: string | null };

export function ActivityFilterFields({ values, onChange, showLogger, showOwner, loggers, owners, loggersLoading, ownersLoading, names }: {
  values: SheetValues;
  onChange: (patch: SheetPatch) => void;
  showLogger: boolean;
  showOwner: boolean;
  loggers: PersonOption[];
  owners: PersonOption[];
  loggersLoading: boolean;
  ownersLoading: boolean;
  names: Map<string, string>;
}) {
  const toggleLogger = (id: string) => {
    const next = values.logger.includes(id) ? values.logger.filter((item) => item !== id) : [...values.logger, id];
    onChange({ logger: next });
  };
  // Selected loggers stay listed even when they have no entries in the current set.
  const loggerOptions = [...loggers];
  for (const id of values.logger) if (!loggerOptions.some((item) => item.id === id)) loggerOptions.push({ id, name: names.get(id) ?? "—" });

  return (
    <div className="space-y-5" role="group" aria-label="סינון">
      <Group label="סוג">
        {SHEET_TYPES.map((type) => (
          <Choice key={type} selected={values.type === type} onClick={() => onChange({ type: values.type === type ? null : type })}>{typeLabel(type)}</Choice>
        ))}
      </Group>
      <Group label="מצב">
        {STATUS_KEYS.map((status) => (
          <Choice key={status} selected={values.status === status} onClick={() => onChange({ status: values.status === status ? null : status })}>{statusText(status)}</Choice>
        ))}
      </Group>
      <Group label="תוצאה">
        {OUTCOME_KEYS.map((outcome) => (
          <Choice key={outcome} selected={values.outcome === outcome} onClick={() => onChange({ outcome: values.outcome === outcome ? null : outcome })}>
            {outcomeLabel(outcome, values.type)}
          </Choice>
        ))}
      </Group>
      {showLogger ? (
        <Group label="רושם">
          {loggersLoading && !loggerOptions.length ? <SkeletonRows count={1} variant="line" className="w-full" /> : null}
          {loggerOptions.map((person) => (
            <Choice key={person.id} multi selected={values.logger.includes(person.id)} onClick={() => toggleLogger(person.id)}>{person.name}</Choice>
          ))}
          {!loggersLoading && !loggerOptions.length ? <p className={tokens.meta}>—</p> : null}
        </Group>
      ) : null}
      {showOwner ? (
        <Group label="מנהל לקוח">
          {ownersLoading && !owners.length ? <SkeletonRows count={1} variant="line" className="w-full" /> : null}
          {owners.map((person) => (
            <Choice key={person.id} selected={values.owner === person.id} onClick={() => onChange({ owner: values.owner === person.id ? null : person.id })}>{person.name}</Choice>
          ))}
          {!ownersLoading && !owners.length ? <p className={tokens.meta}>—</p> : null}
        </Group>
      ) : null}
    </div>
  );
}
