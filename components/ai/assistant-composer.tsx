"use client";

import { forwardRef, useEffect, useEffectEvent, useImperativeHandle, useRef, useState } from "react";
import { useAnswerFormat } from "./answer-format";
import { ArrowUp, Mic, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useDictation } from "@/components/sales/ai/use-dictation";

/**
 * Composer (admin spec §4.3, §4.8–4.9): input, 🎙 mic, send / stop, the running timer while busy.
 * Voice reuses the sales dictation hook; the transcribed text shows for 1.5 s, then sends.
 * `large` (phone sheet) makes the mic the largest control.
 */

export type ComposerHandle = { append: (addition: string) => void; focus: () => void; setText: (text: string, selectAt?: number) => void };

const MIC_COPY = { idle: "🎙 הקליטו שאלה", recording: "מקשיב… (הקישו לעצירה)", error: "לא שמעתי. נסו שוב או הקלידו." };

export const AssistantComposer = forwardRef<ComposerHandle, {
  busy: boolean;
  /** Kept for callers; the elapsed timer is shown once, by ThinkingIndicator. */
  startedAt: number | null;
  onSend: (text: string) => void;
  onStop: () => void;
  onReviewChange?: (review: boolean) => void;
  initialText?: string;
  large?: boolean;
  disabled?: boolean;
}>(function AssistantComposer({ busy, onSend, onStop, onReviewChange, initialText = "", large, disabled }, ref) {
  const [text, setText] = useState(initialText);
  const format = useAnswerFormat(text);
  const [pendingVoice, setPendingVoice] = useState<string | null>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const dictation = useDictation((spoken) => {
    setText(spoken);
    setPendingVoice(spoken);
  });

  useImperativeHandle(ref, () => ({
    append: (addition: string) => {
      setPendingVoice(null);
      setText(current => current.includes(addition) ? current : (current.trimEnd() + " " + addition).trim());
      requestAnimationFrame(() => {
        textarea.current?.focus();
        if (textarea.current) textarea.current.scrollTop = textarea.current.scrollHeight;
      });
    },
    focus: () => textarea.current?.focus(),
    setText: (value: string, selectAt?: number) => {
      setPendingVoice(null);
      setText(value);
      onReviewChange?.(Boolean(value));
      requestAnimationFrame(() => {
        const element = textarea.current;
        if (!element) return;
        element.focus();
        const at = selectAt ?? value.length;
        element.setSelectionRange(at, at);
      });
    },
  }));

  useEffect(() => {
    const el = textarea.current;
    if (!el) return;
    const fit = () => {
      el.style.height = "auto";
      el.style.height = el.scrollHeight + "px";
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    let width = el.clientWidth;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    });
    observer.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [text]);

  const submit = () => {
    if (!text.trim() || busy || disabled || format.tooLong) return;
    setPendingVoice(null);
    onSend(format.question(text));
    format.reset();
    setText("");
    onReviewChange?.(false);
  };

  const sendVoice = useEffectEvent(submit);
  // Edits and manual sends cancel voice auto-submit, even with an active format.
  useEffect(() => {
    if (!pendingVoice || busy || disabled || format.tooLong) return;
    const timer = setTimeout(() => sendVoice(), 1500);
    return () => clearTimeout(timer);
  }, [pendingVoice, busy, disabled, format.tooLong]);

  const mic = dictation.supported ? (
    <button
      type="button"
      onClick={() => (dictation.listening ? dictation.stop() : dictation.start())}
      aria-pressed={dictation.listening}
      aria-label={dictation.listening ? MIC_COPY.recording : MIC_COPY.idle}
      disabled={busy || disabled}
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full border text-foreground hover:bg-sunken disabled:opacity-50",
        large ? "h-12 w-12" : "h-9 w-9",
        dictation.listening && "border-primary text-primary",
      )}
    >
      <Mic className={large ? "h-5 w-5" : "h-4 w-4"} aria-hidden />
    </button>
  ) : null;

  return (
    <form
      data-draft={Boolean(text.trim())}
      className="sheet-composer shrink-0 space-y-1.5 bg-card px-3 pb-[max(14px,env(safe-area-inset-bottom))] pt-2"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="rounded-2xl border border-input bg-card p-2 shadow-sm transition-shadow focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/10">
        <textarea
          ref={textarea}
          value={text}
          maxLength={format.maxLength}
          disabled={disabled}
          rows={1}
          onChange={(event) => { setPendingVoice(null); setText(event.target.value); if (!event.target.value.trim()) onReviewChange?.(false); }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
          aria-label="הודעה לעוזר"
          data-autofocus
          placeholder="מה תרצו לדעת?"
          dir="auto"
          className="max-h-32 block min-h-11 w-full resize-none bg-transparent px-1.5 py-1.5 text-[16px] leading-6 placeholder:text-muted-foreground focus:outline-none lg:text-[14px]"
        />
        <div className="flex items-center gap-1">
          {format.controls}
          <div className="ms-auto" />
          {mic}
          {busy ? (
            <Button type="button" variant="outline" size="sm" onClick={onStop} aria-label="עצירת הבדיקה" className="h-9 shrink-0 gap-1.5 px-2.5">
              <Square className="h-3 w-3" fill="currentColor" aria-hidden />
              {/* One timer only: the elapsed clock lives in the progress block above (§4.8). */}
              עצירה
            </Button>
          ) : (
            <Button type="submit" size="icon" disabled={!text.trim() || disabled || format.tooLong} aria-label="שליחת הודעה" className="h-10 w-10 shrink-0 rounded-full lg:h-9 lg:w-9">
              <ArrowUp className="h-5 w-5" aria-hidden />
            </Button>
          )}
        </div>
      </div>
      {format.tooLong ? <p role="alert" className="text-[12px] text-late">השאלה ארוכה מדי. קצרו אותה או הסירו את בחירת התצוגה.</p> : null}
      {dictation.listening ? <p role="status" className="text-[12px] text-primary">{MIC_COPY.recording}</p> : null}
      {dictation.error ? <p role="alert" className="text-[12px] text-late">{MIC_COPY.error}</p> : null}
    </form>
  );
});
