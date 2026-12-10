"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import type { StageLine } from "@/components/ai/assistant-types";

/** "· 24 שורות" / "· שורה אחת" after a stage. */
const rowsSuffix = (rows: number) => (rows === 1 ? " · שורה אחת" : null);

/**
 * Waiting, designed (admin spec §4.8, A9): an elapsed timer "0:24", "עצירה", stage lines from the stream
 * ("✓ קורא חשבוניות פתוחות · 23 שורות"), and at 45 s the reassurance line. Without streaming (before P7) one line
 * "קורא נתונים…" stands in for the stages.
 */

export const ASK_LIMIT_MS = 180_000;
const REASSURE_AFTER_S = 45;

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

export function useElapsed(startedAt: number | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!startedAt) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [startedAt]);
  return startedAt ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0;
}

export function AskProgress({ startedAt, stages, onStop, className }: {
  startedAt: number;
  stages: StageLine[];
  onStop?: () => void;
  className?: string;
}) {
  const elapsed = useElapsed(startedAt);
  return (
    <div role="status" aria-live="polite" className={cn("space-y-1 text-[13px] text-muted-foreground", className)}>
      {stages.length ? (
        <ul className="space-y-0.5">
          {stages.map((stage, index) => (
            <li key={`${stage.tool}-${index}`} className={cn("flex items-center gap-1.5", stage.failed && "text-late")}>
              <span aria-hidden className="w-3 text-center">{stage.failed ? "✕" : stage.done ? "✓" : "·"}</span>
              <span>
                {stage.failed ? `לא הצלחתי לקרוא ${stage.label.replace(/^קורא\s+/, "")}. שאר התשובה מבוססת על מה שכן נקרא.` : stage.label}
                {stage.done && typeof stage.rows === "number" ? (rowsSuffix(stage.rows) ?? <> · <bdi dir="ltr" className="num">{stage.rows.toLocaleString("he-IL")}</bdi> שורות</>) : null}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p>קורא נתונים…</p>
      )}
      <div className="flex items-center gap-3">
        <span className="num text-foreground" aria-label={`עברו ${elapsed} שניות`}>{clock(elapsed)}</span>
        {onStop ? <button type="button" onClick={onStop} className="rounded px-1.5 text-[13px] text-foreground underline-offset-2 hover:underline">עצירה</button> : null}
      </div>
      {elapsed >= REASSURE_AFTER_S ? <p>עדיין עובד. אפשר להמשיך לעבוד, ואפשר לסגור. התשובה תישמר בהיסטוריה.</p> : null}
    </div>
  );
}

/**
 * A finished turn's stages collapse to one line: "✓ קורא חשבוניות · 23 שורות ✓ טבלה · 12 שורות". Stages with the
 * same label merge (their rows add up), a stage that read 0 rows is dropped (noise), failures always show.
 */
export function StagesSummary({ stages }: { stages?: StageLine[] }) {
  if (!stages?.length) return null;
  const merged: Array<{ label: string; rows: number | null; failed: boolean }> = [];
  for (const stage of stages) {
    const failed = Boolean(stage.failed);
    const existing = merged.find((entry) => entry.label === stage.label && entry.failed === failed);
    const rows = typeof stage.rows === "number" ? stage.rows : null;
    if (existing) existing.rows = rows === null ? existing.rows : (existing.rows ?? 0) + rows;
    else merged.push({ label: stage.label, rows, failed });
  }
  const shown = merged.filter((entry) => entry.failed || entry.rows !== 0);
  if (!shown.length) return null;
  return (
    <p className="truncate text-[12px] text-ink-3">
      {shown.map((entry, index) => (
        <span key={`${entry.label}-${index}`} className={cn("whitespace-nowrap", entry.failed && "text-late")}>
          {/* A visible separator between stages (also in the text, so copy and screen readers keep them apart). */}
          {index > 0 ? <span aria-hidden className="mx-2 text-rule-strong">|</span> : null}
          {index > 0 ? <span className="sr-only"> · </span> : null}
          {entry.failed ? "✕" : "✓"} {entry.label}
          {entry.rows !== null ? (rowsSuffix(entry.rows) ?? <> · <bdi dir="ltr" className="num">{entry.rows.toLocaleString("he-IL")}</bdi> שורות</>) : null}
        </span>
      ))}
    </p>
  );
}
