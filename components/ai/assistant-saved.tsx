"use client";

import { useEffect, useState } from "react";
import { EmptyLine, InlineError, SkeletonRows } from "@/components/kit/data/states";
import { loadSavedQuestions, type SavedQuestion } from "@/components/ai/assistant-transport";
import type { AskInput } from "@/components/ai/assistant-types";

/**
 * ✦ dock › שמורים. F0 STUB with the final props; P7 builds §4.9 (owner-scoped saved reports {name, kind, params}
 * re-run without the LLM, POST/DELETE on /api/admin/ai/saved-questions after Q6 = yes).
 * The stub shows the existing read-only list (moved here from the cut BINA AI tab).
 */
export type AssistantSavedProps = {
  /** Run a saved question (shows its label in the thread). */
  onRun: (input: AskInput) => void;
};

export function AssistantSaved({ onRun }: AssistantSavedProps) {
  const [rows, setRows] = useState<SavedQuestion[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    loadSavedQuestions(controller.signal).then(setRows).catch(() => {
      if (!controller.signal.aborted) setError(true);
    });
    return () => controller.abort();
  }, [attempt]);

  if (error) return <InlineError className="px-4" onRetry={() => { setError(false); setAttempt((value) => value + 1); }} />;
  if (!rows) return <SkeletonRows count={5} variant="compact" />;
  if (!rows.length) return <EmptyLine text="אין שאלות שמורות." />;
  return (
    <ul className="divide-y">
      {rows.map((row) => (
        <li key={row.id}>
          <button type="button" onClick={() => onRun({ prompt: row.prompt, label: row.label })} className="flex min-h-11 w-full items-center gap-2 px-4 text-start text-[13px] hover:bg-sunken">
            <span aria-hidden className="text-primary">✦</span>
            <span className="min-w-0 flex-1 truncate">{row.label}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
