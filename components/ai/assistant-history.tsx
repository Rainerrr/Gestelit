"use client";

import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { relative } from "@/lib/format/display";
import { tokens } from "@/components/kit/tokens";
import { EmptyLine, InlineError, SkeletonRows } from "@/components/kit/data/states";
import { loadHistory, type HistoryRow } from "@/components/ai/assistant-transport";

/**
 * ✦ dock › היסטוריה (admin spec §4.9): a search field, the chips עם טבלה · השבוע · במסך הזה, and rows
 * "{label} · {screen} · {relative date} · ⤓" (⤓ marks a conversation that built a table; its file downloads from the
 * conversation, and links no longer expire). Empty "שיחה חדשה" rows are hidden; there is no 8-thread local cap:
 * the list is the server's (last 30 conversations of this user and role).
 */
export type AssistantHistoryProps = {
  /** Open a past conversation in the שיחה tab. */
  onOpen: (id: string) => void;
  /** The current screen label (for the "במסך הזה" chip). */
  screen?: string | null;
};

type Chip = "table" | "week" | "screen";
const CHIPS: Array<{ id: Chip; label: string }> = [
  { id: "table", label: "עם טבלה" },
  { id: "week", label: "השבוע" },
  { id: "screen", label: "במסך הזה" },
];
const WEEK_MS = 7 * 86_400_000;

export function filterHistory(rows: HistoryRow[], options: { q: string; chips: Set<Chip>; screen?: string | null; now?: number }) {
  const q = options.q.trim().toLocaleLowerCase("he");
  const now = options.now ?? Date.now();
  return rows.filter((row) => {
    if (!row.label || row.label === "שיחה חדשה") return false;
    if (q && !`${row.label} ${row.screen ?? ""}`.toLocaleLowerCase("he").includes(q)) return false;
    if (options.chips.has("table") && !row.hasTable) return false;
    if (options.chips.has("week") && !(row.startedAt && now - Date.parse(row.startedAt) <= WEEK_MS)) return false;
    if (options.chips.has("screen") && options.screen && row.screen !== options.screen) return false;
    return true;
  });
}

export function AssistantHistory({ onOpen, screen }: AssistantHistoryProps) {
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [q, setQ] = useState("");
  const [chips, setChips] = useState<Set<Chip>>(() => new Set());

  useEffect(() => {
    const controller = new AbortController();
    loadHistory(controller.signal)
      .then((list) => {
        setRows(list);
        setError(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [attempt]);

  const shown = useMemo(() => (rows ? filterHistory(rows, { q, chips, screen }) : []), [rows, q, chips, screen]);
  const toggle = (chip: Chip) => setChips((previous) => {
    const next = new Set(previous);
    if (next.has(chip)) next.delete(chip);
    else next.add(chip);
    return next;
  });

  return (
    <div className="flex min-h-0 flex-col">
      <div className="space-y-2 border-b px-4 py-3">
        <input
          type="search"
          value={q}
          onChange={(event) => setQ(event.target.value)}
          placeholder="חיפוש בשיחות"
          aria-label="חיפוש בשיחות"
          className={cn("h-9 w-full rounded-md border bg-background px-3 text-[16px] lg:text-[14px]", tokens.focusRing)}
        />
        <div className="flex flex-wrap gap-2" role="group" aria-label="סינון שיחות">
          {CHIPS.filter((chip) => chip.id !== "screen" || screen).map((chip) => (
            <button
              key={chip.id}
              type="button"
              aria-pressed={chips.has(chip.id)}
              onClick={() => toggle(chip.id)}
              className={cn("h-8 rounded-md border px-2.5 text-[13px]", chips.has(chip.id) ? "border-primary bg-primary-tint text-foreground" : "text-muted-foreground hover:bg-sunken", tokens.focusRing)}
            >
              {chip.label}
            </button>
          ))}
        </div>
      </div>
      {error ? (
        <InlineError className="px-4" onRetry={() => { setError(false); setAttempt((value) => value + 1); }} />
      ) : !rows ? (
        <SkeletonRows count={6} variant="compact" />
      ) : !shown.length ? (
        <EmptyLine text={rows.some((row) => row.label && row.label !== "שיחה חדשה") ? "אין שיחות שמתאימות לסינון." : "עדיין אין שיחות שמורות. כל שאלה נשמרת כאן."} />
      ) : (
        <ul className="divide-y">
          {shown.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                onClick={() => onOpen(row.id)}
                className={cn("flex min-h-11 w-full items-center gap-2 px-4 py-1.5 text-start text-[13px] hover:bg-sunken", tokens.focusRing)}
              >
                <span className="min-w-0 flex-1 truncate" title={row.label}>{row.label}</span>
                {row.screen ? <span className="max-w-[7rem] shrink-0 truncate text-[12px] text-muted-foreground">{row.screen}</span> : null}
                {row.startedAt ? <span className="shrink-0 num text-[12px] text-ink-3">{relative(row.startedAt)}</span> : null}
                {row.hasTable ? <span className="shrink-0 text-[12px] text-ink-2" title="השיחה כוללת טבלה לאקסל" aria-label="כוללת טבלה">⤓</span> : null}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
