"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { AssistantAnswerView } from "@/components/ai/assistant-answer";
import { AskProgress } from "@/components/ai/ask-progress";
import { saveTableReport } from "@/components/ai/assistant-saved";
import { useToast } from "@/components/kit/feedback/toast";
import type { AskInput, AssistantTurn, StageLine } from "@/components/ai/assistant-types";

/**
 * The conversation (admin spec §4.5): user turns show the LABEL (sunken, start-aligned, never guardrail text);
 * answers use AssistantAnswerView. Scroll anchoring: after an answer the headline aligns to the top of the thread,
 * so at 1093×700 the headline + 6 rows + Excel are visible without scrolling; while waiting, the progress stays
 * in view.
 */
export function AssistantThread({ turns, busy, startedAt, stages, error, onRetry, onAsk, onStop, empty, pending, className }: {
  turns: AssistantTurn[];
  busy: boolean;
  startedAt: number | null;
  stages: StageLine[];
  error?: ReactNode;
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
  const bottom = useRef<HTMLDivElement>(null);
  const last = turns.at(-1);
  const { toast } = useToast();

  // "☆ שמירה" on an answer (§4.9): saved for the signed-in user only, named after the question asked (its label),
  // else the table title (screen-generic, e.g. "חשבוניות פתוחות"), else the headline.
  const handleSaveReport = async (index: number, tableId: string) => {
    const turn = turns[index];
    const question = turns.slice(0, index).reverse().find((entry) => entry.role === "user");
    const table = turn?.answer?.tables?.find((entry) => entry.id === tableId);
    const asked = (question?.label || question?.content || "").replace(/^[\s✦⤓]+/, "").trim();
    const name = (asked.length <= 80 ? asked : "") || table?.title || turn?.answer?.headline || asked.slice(0, 80) || "טבלה שמורה";
    const saved = await saveTableReport({ tableId, name, prompt: question?.label ?? question?.content ?? name }).catch(() => false);
    toast({ text: saved ? "נשמר בשמורים של ✦ שאלו" : "לא הצלחנו לשמור. נסו שוב.", tone: saved ? undefined : "danger" });
  };

  useEffect(() => {
    if (!busy && last?.role === "assistant" && lastAnswer.current && scroller.current) {
      scroller.current.scrollTo({ top: lastAnswer.current.offsetTop - 8, behavior: "smooth" });
    } else bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns.length, busy, last?.role]);

  return (
    <div ref={scroller} role="log" aria-label="הודעות בשיחה" aria-busy={busy} className={cn("relative min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4", className)}>
      {!turns.length && !busy ? empty : null}
      {turns.map((turn, index) => (
        turn.role === "user" ? (
          <div key={index} className="flex justify-start">
            <p className="max-w-[92%] rounded-lg bg-sunken px-3 py-2 text-[14px] leading-5">{turn.label ?? turn.content}</p>
          </div>
        ) : (
          <article key={index} ref={index === turns.length - 1 ? lastAnswer : undefined} aria-label="תשובה">
            {turn.answer ? (
              <AssistantAnswerView answer={turn.answer} stages={turn.stages} question={turns[index - 1]?.role === "user" ? turns[index - 1].label ?? turns[index - 1].content : undefined} onAsk={onAsk} disabled={busy} onSaveReport={(tableId) => void handleSaveReport(index, tableId)} />
            ) : (
              <p className="text-[14px]">{turn.content}</p>
            )}
          </article>
        )
      ))}
      {busy ? pending : null}
      {busy && startedAt ? <AskProgress startedAt={startedAt} stages={stages} onStop={onStop} /> : null}
      {error ? (
        <div role="alert" className="space-y-1.5 text-[13px]">
          <p>{error}</p>
          {onRetry ? <button type="button" onClick={onRetry} disabled={busy} className="text-primary hover:underline">נסו שוב</button> : null}
        </div>
      ) : null}
      <div ref={bottom} />
    </div>
  );
}
