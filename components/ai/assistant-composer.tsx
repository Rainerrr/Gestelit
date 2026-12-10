"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Mic, Send, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useDictation } from "@/components/sales/ai/use-dictation";

/**
 * Composer (admin spec §4.3, §4.8–4.9): input, 🎙 mic, send / stop, the running timer while busy.
 * Voice reuses the sales dictation hook; the transcribed text shows for 1.5 s, then sends.
 * `large` (phone sheet) makes the mic the largest control (Yuval hates typing).
 */

export type ComposerHandle = { focus: () => void; setText: (text: string, selectAt?: number) => void };

const MIC_COPY = { idle: "🎙 הקליטו שאלה", recording: "מקשיב… (הקישו לעצירה)", error: "לא שמעתי. נסו שוב או הקלידו." };

export const AssistantComposer = forwardRef<ComposerHandle, {
  busy: boolean;
  /** Kept for callers; the elapsed timer is shown once, by ThinkingIndicator. */
  startedAt: number | null;
  onSend: (text: string) => void;
  onStop: () => void;
  initialText?: string;
  large?: boolean;
  disabled?: boolean;
}>(function AssistantComposer({ busy, onSend, onStop, initialText = "", large, disabled }, ref) {
  const [text, setText] = useState(initialText);
  const [pendingVoice, setPendingVoice] = useState<string | null>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const dictation = useDictation((spoken) => {
    setText(spoken);
    setPendingVoice(spoken);
  });

  useImperativeHandle(ref, () => ({
    focus: () => textarea.current?.focus(),
    setText: (value: string, selectAt?: number) => {
      setText(value);
      requestAnimationFrame(() => {
        const element = textarea.current;
        if (!element) return;
        element.focus();
        const at = selectAt ?? value.length;
        element.setSelectionRange(at, at);
      });
    },
  }));

  // Voice: show the transcription for 1.5 s, then send it.
  useEffect(() => {
    if (!pendingVoice) return;
    const timer = setTimeout(() => {
      onSend(pendingVoice);
      setText("");
      setPendingVoice(null);
    }, 1500);
    return () => clearTimeout(timer);
  }, [pendingVoice, onSend]);

  const submit = () => {
    const clean = text.trim();
    if (!clean || busy) return;
    onSend(clean);
    setText("");
  };

  const mic = dictation.supported ? (
    <button
      type="button"
      onClick={() => (dictation.listening ? dictation.stop() : dictation.start())}
      aria-pressed={dictation.listening}
      aria-label={dictation.listening ? MIC_COPY.recording : MIC_COPY.idle}
      disabled={busy || disabled}
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full border text-foreground hover:bg-sunken disabled:opacity-50",
        large ? "h-16 w-16" : "h-9 w-9",
        dictation.listening && "border-primary text-primary",
      )}
    >
      <Mic className={large ? "h-7 w-7" : "h-4 w-4"} aria-hidden />
    </button>
  ) : null;

  return (
    <form
      className="shrink-0 space-y-1.5 border-t bg-card px-3 pb-[max(10px,env(safe-area-inset-bottom))] pt-2.5"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {large && mic ? <div className="flex flex-col items-center gap-1 pb-1">{mic}<span className="text-[12px] text-muted-foreground">{/* The big mic is right above: the caption is words only, never a second 🎙. */}{dictation.listening ? MIC_COPY.recording : MIC_COPY.idle.replace(/^🎙\s*/, "")}</span></div> : null}
      <div className="flex items-end gap-2 rounded-lg border bg-card p-1.5 focus-within:ring-2 focus-within:ring-ring">
        {!large ? mic : null}
        <textarea
          ref={textarea}
          value={text}
          maxLength={3000}
          disabled={disabled}
          rows={1}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
          aria-label="הודעה לעוזר"
          data-autofocus
          placeholder="מה תרצו לדעת?"
          className="max-h-32 min-h-9 flex-1 resize-none bg-transparent px-1.5 py-1.5 text-[16px] leading-6 placeholder:text-muted-foreground focus:outline-none lg:text-[14px]"
        />
        {busy ? (
          <Button type="button" variant="outline" size="sm" onClick={onStop} aria-label="עצירת הבדיקה" className="h-9 shrink-0 gap-1.5 px-2.5">
            <Square className="h-3 w-3" fill="currentColor" aria-hidden />
            {/* One timer only: the elapsed clock lives in the progress block above (§4.8). */}
            עצירה
          </Button>
        ) : (
          <Button type="submit" variant="ghost" size="icon" disabled={!text.trim() || disabled} aria-label="שליחת הודעה" className="h-9 w-9 shrink-0 text-primary">
            <Send className="h-4 w-4 -scale-x-100" aria-hidden />
          </Button>
        )}
      </div>
      {dictation.error ? <p role="alert" className="text-[12px] text-late">{MIC_COPY.error}</p> : null}
    </form>
  );
});
