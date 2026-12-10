"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { tokens } from "@/components/kit/tokens";
import { EmptyLine, InlineError, SkeletonRows } from "@/components/kit/data/states";
import type { AskInput } from "@/components/ai/assistant-types";

/**
 * ✦ dock › שמורים (admin spec §4.9, decision Q6). Three groups:
 *  - "הדוחות שלי": saved reports (an AI table the user owns) open in /admin/ask/table/[id], which re-runs the stored
 *    spec without the model (1–3 s), with ⤓ for the file;
 *  - "השאלות שלי": saved questions, re-asked through ✦;
 *  - "שאלות מוכנות": the legacy shared list (from the cut BINA AI tab). Hidden by default (A6: never suggest what
 *    the tools can't answer; the generic seeds were role- and screen-blind and some answered from the wrong domain).
 *    The per-screen ✦ chips on the שיחה tab replace them. `showSeeds` brings the list back.
 * Only the user's own rows can be removed (the route scopes every write to the caller).
 */
export type AssistantSavedProps = {
  /** Run a saved question (shows its label in the thread). */
  onRun: (input: AskInput) => void;
  /** Close the dock when navigating to a report page (phone sheet). */
  onNavigate?: () => void;
  /** Show the legacy shared "שאלות מוכנות" list (default false). */
  showSeeds?: boolean;
};

export type SavedEntry = { id: string; label: string; prompt: string; owned: boolean; tableId: string | null };

const ENDPOINT = "/api/admin/ai/saved-questions";

export async function loadSavedEntries(signal?: AbortSignal): Promise<SavedEntry[]> {
  const response = await fetch(ENDPOINT, { credentials: "include", signal, cache: "no-store" });
  if (!response.ok) throw new Error("REQUEST_FAILED");
  const data = (await response.json()) as { questions?: Array<Record<string, unknown>> };
  return (data.questions ?? []).flatMap((row) => {
    const prompt = typeof row.prompt_he === "string" ? row.prompt_he : "";
    const label = typeof row.title_he === "string" ? row.title_he : prompt;
    if (!label) return [];
    return [{ id: String(row.id), label, prompt: prompt || label, owned: row.owned === true, tableId: typeof row.table_id === "string" ? row.table_id : null }];
  });
}

/** "☆ שמירה" on an answer or a table page: saves a report for the signed-in user only. */
export async function saveTableReport(input: { tableId: string; name: string; prompt?: string }): Promise<boolean> {
  const response = await fetch(ENDPOINT, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: input.name.slice(0, 80), prompt: input.prompt ?? input.name, tableId: input.tableId }),
  });
  return response.ok;
}

export async function removeSavedEntry(id: string): Promise<boolean> {
  const response = await fetch(`${ENDPOINT}?id=${encodeURIComponent(id)}`, { method: "DELETE", credentials: "include" });
  return response.ok;
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="bg-sunken px-4 py-1.5 text-[12px] font-semibold text-muted-foreground">{title}</h3>
      <ul className="divide-y">{children}</ul>
    </section>
  );
}

export function AssistantSaved({ onRun, onNavigate, showSeeds = false }: AssistantSavedProps) {
  const [rows, setRows] = useState<SavedEntry[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [failedRemove, setFailedRemove] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    loadSavedEntries(controller.signal)
      .then((list) => {
        setRows(list);
        setError(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [attempt]);

  const handleRemove = useCallback(async (id: string) => {
    setFailedRemove(null);
    const previous = rows;
    setRows((current) => current?.filter((row) => row.id !== id) ?? null);
    if (!(await removeSavedEntry(id))) {
      setRows(previous);
      setFailedRemove(id);
    }
  }, [rows]);

  if (error) return <InlineError className="px-4" onRetry={() => { setError(false); setAttempt((value) => value + 1); }} />;
  if (!rows) return <SkeletonRows count={5} variant="compact" />;

  const reports = rows.filter((row) => row.owned && row.tableId);
  const mine = rows.filter((row) => row.owned && !row.tableId);
  const seeds = showSeeds ? rows.filter((row) => !row.owned) : [];
  if (!reports.length && !mine.length && !seeds.length) return <EmptyLine text="אין עדיין שאלות או דוחות שמורים. שמרו טבלה מתשובה עם ☆ שמירה." />;

  const removeButton = (row: SavedEntry) => (
    <button type="button" onClick={() => void handleRemove(row.id)} aria-label={`מחיקה: ${row.label}`} className={cn("h-8 shrink-0 rounded px-2 text-[12px] text-muted-foreground hover:bg-sunken hover:text-foreground", tokens.focusRing)}>
      מחיקה
    </button>
  );

  return (
    <div>
      {failedRemove ? <p role="alert" className="px-4 py-2 text-[12px] text-late">לא הצלחנו למחוק. נסו שוב.</p> : null}
      {reports.length ? (
        <Group title="הדוחות שלי">
          {reports.map((row) => (
            <li key={row.id} className="flex min-h-11 items-center gap-2 px-4">
              <Link href={`/admin/ask/table/${encodeURIComponent(row.tableId!)}`} onClick={onNavigate} className={cn("min-w-0 flex-1 truncate text-[13px] hover:underline", tokens.focusRing)} title={row.label}>
                {row.label}
              </Link>
              <a href={`/api/admin/ai/tables/${encodeURIComponent(row.tableId!)}?format=xlsx`} download className={cn("h-8 shrink-0 rounded px-2 text-[12px] leading-8 text-foreground hover:bg-sunken", tokens.focusRing)} aria-label={`הורדה ל-Excel: ${row.label}`}>⤓</a>
              {removeButton(row)}
            </li>
          ))}
        </Group>
      ) : null}
      {mine.length ? (
        <Group title="השאלות שלי">
          {mine.map((row) => (
            <li key={row.id} className="flex min-h-11 items-center gap-2 px-4">
              <button type="button" onClick={() => onRun({ prompt: row.prompt, label: row.label })} className={cn("flex min-w-0 flex-1 items-center gap-2 text-start text-[13px] hover:underline", tokens.focusRing)}>
                <span aria-hidden className="text-primary">✦</span>
                <span className="truncate">{row.label}</span>
              </button>
              {removeButton(row)}
            </li>
          ))}
        </Group>
      ) : null}
      {seeds.length ? (
        <Group title="שאלות מוכנות">
          {seeds.map((row) => (
            <li key={row.id}>
              <button type="button" onClick={() => onRun({ prompt: row.prompt, label: row.label })} className={cn("flex min-h-11 w-full items-center gap-2 px-4 text-start text-[13px] hover:bg-sunken", tokens.focusRing)}>
                <span aria-hidden className="text-primary">✦</span>
                <span className="min-w-0 flex-1 truncate">{row.label}</span>
              </button>
            </li>
          ))}
        </Group>
      ) : null}
    </div>
  );
}
