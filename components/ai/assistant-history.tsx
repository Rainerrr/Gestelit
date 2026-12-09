"use client";

import { useEffect, useState } from "react";
import { relative } from "@/lib/format/display";
import { EmptyLine, InlineError, SkeletonRows } from "@/components/kit/data/states";
import { loadHistory, type HistoryRow } from "@/components/ai/assistant-transport";

/**
 * ✦ dock › היסטוריה. F0 STUB with the final props; P7 builds §4.9 (search, chips עם טבלה · השבוע · במסך הזה,
 * rows "{label} · {screen} · {relative date} · ⤓", empty "שיחה חדשה" rows hidden).
 * The stub lists the saved conversations so nothing is lost meanwhile.
 */
export type AssistantHistoryProps = {
  /** Open a past conversation in the שיחה tab. */
  onOpen: (id: string) => void;
  /** The current screen label (for the "במסך הזה" chip). */
  screen?: string | null;
};

export function AssistantHistory({ onOpen }: AssistantHistoryProps) {
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    loadHistory(controller.signal)
      .then((list) => setRows(list.filter((row) => row.label && row.label !== "שיחה חדשה")))
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [attempt]);

  if (error) return <InlineError className="px-4" onRetry={() => { setError(false); setAttempt((value) => value + 1); }} />;
  if (!rows) return <SkeletonRows count={6} variant="compact" />;
  if (!rows.length) return <EmptyLine text="עדיין אין שיחות שמורות." />;
  return (
    <ul className="divide-y">
      {rows.map((row) => (
        <li key={row.id}>
          <button type="button" onClick={() => onOpen(row.id)} className="flex min-h-11 w-full items-center gap-2 px-4 text-start text-[13px] hover:bg-sunken">
            <span className="min-w-0 flex-1 truncate">{row.label}</span>
            {row.screen ? <span className="shrink-0 text-[12px] text-muted-foreground">{row.screen}</span> : null}
            {row.startedAt ? <span className="shrink-0 num text-[12px] text-ink-3">{relative(row.startedAt)}</span> : null}
          </button>
        </li>
      ))}
    </ul>
  );
}
