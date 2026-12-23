"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { AssistantAnswerView } from "@/components/ai/assistant-answer";
import { ErrorCard, ThinkingIndicator } from "@/components/ai/assistant-states";
import { saveTableReport } from "@/components/ai/assistant-saved";
import type { AskInput, AssistantTurn, StageLine } from "@/components/ai/assistant-types";

/**
 * The conversation (admin spec §4.5): user turns show the LABEL (sunken, start-aligned, never guardrail text);
 * answers use AssistantAnswerView. Scroll anchoring: after an answer the headline aligns to the top of the thread,
 * so at 1093×700 the headline + 6 rows + Excel are visible without scrolling; while waiting, the progress stays
 * in view.
 */
/** An answer that arrived in the last few seconds fades in; one reopened later (or from history) does not replay. */
const fresh = (at: number) => Date.now() - at < 6000;

export function AssistantThread({ turns, busy, startedAt, stages, error, errorTone = "error", onRetry, onAsk, onStop, empty, pending, className }: {
  turns: AssistantTurn[];
  busy: boolean;
  startedAt: number | null;
  stages: StageLine[];
  error?: ReactNode;
  /** "stopped" when the user cancelled: calm, with "המשך". */
  errorTone?: "error" | "stopped";
  onRetry?: () => void;
  onAsk: (input: AskInput) => void;
  onStop: () => void;
  /** Shown when there are no turns (chips, discovery line). */
  empty?: ReactNode;
  /** Rendered while waiting, before the progress (tables that already streamed in, A9). */
  pending?: ReactNode;
  className?: string;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const lastAnswer = useRef<HTMLElement>(null);
  const pendingAnswer = useRef<HTMLDivElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const last = turns.at(-1);
  const prior = busy && last?.role === "user" ? turns.at(-2)?.answer : undefined;
  const parentTitle = prior?.charts?.[0]?.title || prior?.tables?.[0]?.title || prior?.headline;

  // "☆ שמירה" on an answer (§4.9): saved for the signed-in user only, named after the question asked (its label),
  // else the table title (screen-generic, e.g. "חשבוניות פתוחות"), else the headline.
  const handleSaveReport = async (index: number, tableId: string) => {
    const turn = turns[index];
    const question = turns.slice(0, index).reverse().find((entry) => entry.role === "user");
    const table = turn?.answer?.tables?.find((entry) => entry.id === tableId);
    const asked = (question?.label || question?.content || "").replace(/^[\s✦⤓]+/, "").trim();
    const name = (asked.length <= 80 ? asked : "") || table?.title || turn?.answer?.headline || asked.slice(0, 80) || "טבלה שמורה";
    // The answer shows the result inline ("★ נשמר"); a floating toast would sit over the page's table cells (§8.2).
    return Boolean(await saveTableReport({ tableId, name, prompt: question?.label ?? question?.content ?? name }).catch(() => false));
  };

  useEffect(() => {
    if (!busy && !turns.length) {
      scroller.current?.scrollTo({ top: 0 });
      return;
    }
    // Leave the previous result on screen during follow-ups. Only the short
    // progress row scrolls into view until the new answer is ready.
    const result = busy ? (turns.length === 1 ? pendingAnswer.current : null)
      : last?.role === "assistant" && !error ? lastAnswer.current : null;
    if (result && scroller.current) {
      const question = result.previousElementSibling;
      const anchor = question instanceof HTMLElement && question.hasAttribute("data-thread-question") &&
        question.offsetHeight < scroller.current.clientHeight / 3 ? question : result;
      scroller.current.scrollTo({ top: anchor.offsetTop - 10, behavior: turns.length > 2 || window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? "instant" : "smooth" });
    } else bottom.current?.scrollIntoView({ behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? "instant" : "smooth", block: "end" });
  }, [turns.length, busy, last?.role, error]);

  return (
    <div ref={scroller} role="log" aria-label="הודעות בשיחה" aria-busy={busy} className={cn("relative min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4", className)}>
      {!turns.length && !busy ? empty : null}
      {turns.map((turn, index) => (
        turn.role === "user" ? (
          <div key={index} data-thread-question className="flex justify-start animate-in fade-in-0 slide-in-from-bottom-1 duration-200 motion-reduce:animate-none">
            <p className="max-w-[88%] rounded-2xl rounded-se-md bg-primary-tint px-3.5 py-2.5 [overflow-wrap:anywhere] text-[14px] leading-5">{(turn.label ?? turn.content).replace(/\s*›\s*$/, "")}</p>
          </div>
        ) : (
          <article key={index} tabIndex={-1} data-answer-index={index} ref={index === turns.length - 1 ? lastAnswer : undefined} aria-label="תשובה">
            {turn.answer ? (
              <AssistantAnswerView
                answer={turn.answer}
                stages={turn.stages}
                question={turns[index - 1]?.role === "user" ? turns[index - 1].label ?? turns[index - 1].content : undefined}
                onAsk={onAsk}
                disabled={busy}
                onSaveReport={(tableId) => handleSaveReport(index, tableId)}
                animate={Boolean(turn.at && index === 1 && index === turns.length - 1 && fresh(turn.at))}
              />
            ) : (
              <p className="text-[14px]">{turn.content}</p>
            )}
          </article>
        )
      ))}
      {busy ? (
        <div ref={pendingAnswer} className="thread-pending space-y-3">
          {parentTitle ? (
            <p className="line-clamp-2 rounded-lg border-s-2 border-primary bg-sunken px-3 py-2 text-sm">
              <span className="text-muted-foreground">בהמשך לתשובה · </span>{parentTitle}
            </p>
          ) : null}
          {startedAt ? <ThinkingIndicator startedAt={startedAt} stages={stages} onCancel={onStop} /> : null}
          {pending ? <div className="animate-in fade-in-0 duration-200 motion-reduce:animate-none">{pending}</div> : null}
        </div>
      ) : null}
      {error ? <ErrorCard message={error} tone={errorTone} onRetry={onRetry && !busy ? onRetry : undefined} retryLabel={errorTone === "stopped" ? "המשך" : "נסו שוב"} /> : null}
      <div ref={bottom} />
    </div>
  );
}
