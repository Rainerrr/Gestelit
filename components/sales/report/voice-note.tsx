"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Mic } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { tokens } from "@/components/sales/ui/tokens";
import type { Transcription } from "./use-transcription";

/**
 * הערה + 🎙 (spec §4.4): auto-growing note (3 rows) with a 56×56 outline mic. While recording the note area becomes
 * a recording bar (red dot, timer, level, [עצור] h-12); then "מתמלל…". The appended transcript is highlighted briefly.
 */

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

export function VoiceNote({ value, onChange, voice, highlightKey = 0, disabled, id, labelId }: {
  value: string;
  onChange: (value: string) => void;
  voice: Transcription;
  /** Bumped by the form when a transcript was appended (drives the highlight). */
  highlightKey?: number;
  disabled?: boolean;
  id?: string;
  labelId?: string;
}) {
  const innerRef = useRef<HTMLTextAreaElement | null>(null);
  const [highlightedKey, setHighlightedKey] = useState(0);

  // Auto-grow: from 3 rows up to ~10 rows, then scroll.
  useEffect(() => {
    const element = innerRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 280)}px`;
  }, [value, voice.phase]);

  useEffect(() => {
    if (!highlightKey) return;
    const timer = setTimeout(() => setHighlightedKey(highlightKey), 2000);
    return () => clearTimeout(timer);
  }, [highlightKey]);

  const highlighted = highlightKey > 0 && highlightedKey !== highlightKey;

  if (voice.phase === "recording") {
    return (
      <div className="flex min-h-[104px] items-center gap-3 rounded-md border border-input bg-background px-3 py-3" role="status" aria-live="polite">
        <span aria-hidden className="h-3 w-3 shrink-0 animate-pulse rounded-full bg-red-500" />
        <span className="w-12 shrink-0 text-[15px] tabular-nums" dir="ltr">{clock(voice.elapsed)}</span>
        <span aria-hidden className="relative h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
          <span className="absolute inset-y-0 start-0 rounded-full bg-primary/60 transition-[width] duration-100" style={{ width: `${Math.max(4, Math.round(voice.level * 100))}%` }} />
        </span>
        <Button type="button" variant="outline" className="h-12 shrink-0 px-5 text-[15px]" onClick={voice.stop}>עצור</Button>
        <span className="sr-only">מקליט</span>
      </div>
    );
  }

  return (
    <div className="flex items-start gap-2">
      <div className="relative min-w-0 flex-1">
        <textarea
          ref={innerRef}
          id={id}
          aria-labelledby={labelId}
          rows={3}
          value={value}
          disabled={disabled || voice.phase === "transcribing"}
          placeholder="מה סוכם? אפשר להקליט"
          onChange={(event) => onChange(event.target.value)}
          className={cn(
            "block min-h-[104px] w-full resize-none rounded-md border border-input bg-background px-3 py-2.5 leading-6 placeholder:text-muted-foreground transition-colors duration-700",
            tokens.input,
            tokens.focusRing,
            highlighted && "bg-primary/10",
          )}
        />
        {voice.phase === "transcribing" ? (
          <span role="status" className="absolute bottom-2 start-3 inline-flex items-center gap-1.5 rounded bg-background/90 px-1.5 text-[13px] text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            מתמלל…
          </span>
        ) : null}
      </div>
      <button
        type="button"
        onClick={() => void voice.start()}
        disabled={disabled || voice.phase !== "idle"}
        aria-label="הקלטת הערה"
        className={cn(
          "flex h-14 w-14 shrink-0 items-center justify-center rounded-lg border-2 border-primary/60 bg-background text-primary hover:bg-primary/5 disabled:opacity-50",
          tokens.focusRing,
        )}
      >
        <Mic className="h-6 w-6" aria-hidden />
      </button>
    </div>
  );
}
