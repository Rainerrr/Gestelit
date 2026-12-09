"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import type { StageLine } from "@/components/ai/assistant-types";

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
                {stage.done && typeof stage.rows === "number" ? <> · <bdi dir="ltr" className="num">{stage.rows.toLocaleString("he-IL")}</bdi> שורות</> : null}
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

/** A finished turn's stages collapse to one line: "✓ קורא חשבוניות · 23 ✓ טבלה · 12". */
export function StagesSummary({ stages }: { stages?: StageLine[] }) {
  if (!stages?.length) return null;
  return (
    <p className="text-[12px] text-ink-3">
      {stages.map((stage, index) => (
        <span key={`${stage.tool}-${index}`} className={cn("me-3", stage.failed && "text-late")}>
          {stage.failed ? "✕" : "✓"} {stage.label}
          {typeof stage.rows === "number" ? <> · <bdi dir="ltr" className="num">{stage.rows}</bdi></> : null}
        </span>
      ))}
    </p>
  );
}
