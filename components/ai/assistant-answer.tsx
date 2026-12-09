"use client";

import { useState } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { kit, tokens } from "@/components/kit/tokens";
import { navHref, navItem } from "@/lib/nav/app-nav";
import { aiSourceLabel } from "@/lib/ai/source-labels";
import { hebrewTimestamp } from "@/lib/format/hebrew";
import { AnswerText, BidiText } from "@/components/ai/answer-text";
import { AiTableArtifacts } from "@/components/ai/table-artifact";
import { StagesSummary } from "@/components/ai/ask-progress";
import type { AnswerAction, AssistantAnswer, AskInput, StageLine } from "@/components/ai/assistant-types";

/**
 * One answer, in a fixed order (admin spec §4.5, A3): headline → table(s) → notes (≤3) → one caveat line →
 * follow-up chips (≤3, dashed) → actions (outline) → sources (one collapsed line).
 * Falls back to today's fields until P7: no `headline` → the markdown `answer` (folded after ~8 lines under
 * "עוד ›" when there is no table); no `followups` → `suggestedQuestions`. "הצעד הבא", "גבולות המידע",
 * "מסקנה מהנתונים" boxes and the footer disclaimer are gone (A8).
 * Used by the admin dock and (P8) by the sales ask panel, so both look identical.
 */

const entityHref = (action: Extract<AnswerAction, { kind: "open" }>) => {
  if (action.entity === "job") return `/admin/jobs?job=${encodeURIComponent(action.id)}`;
  if (action.entity === "customer") return `/sales/clients/${encodeURIComponent(action.id)}`;
  if (action.entity === "supplier") return `/purchasing/suppliers?q=${encodeURIComponent(action.id)}`;
  return `/purchasing/finance?doc=${encodeURIComponent(action.id)}`;
};

const filterHref = (action: Extract<AnswerAction, { kind: "filter_page" }>) => {
  const item = navItem(action.screen);
  if (!item) return null;
  const query = new URLSearchParams(action.params).toString();
  return `${navHref(item)}${query ? `?${query}` : ""}`;
};

const FOLD_LINES = 8;

export function AssistantAnswerView({ answer, stages, onAsk, disabled, onSaveReport, className }: {
  answer: AssistantAnswer;
  stages?: StageLine[];
  onAsk?: (input: AskInput) => void;
  disabled?: boolean;
  onSaveReport?: (tableId: string) => void;
  className?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const hasTable = Boolean(answer.tables?.length);
  const followups = (answer.followups ?? answer.suggestedQuestions ?? []).slice(0, 3);
  const legacyText = answer.headline ? null : answer.answer;
  const lines = legacyText ? legacyText.split("\n").filter((line) => line.trim()).length : 0;
  const fold = Boolean(legacyText && !hasTable && lines > FOLD_LINES && !expanded);
  const shownText = fold && legacyText ? legacyText.split("\n").filter((line) => line.trim()).slice(0, FOLD_LINES).join("\n") : legacyText;
  const sources = [...(answer.evidence ?? []).map((item) => item.label), ...(answer.sources ?? []).map((source) => aiSourceLabel(source))];
  const freshness = hebrewTimestamp(answer.freshness);

  return (
    <div className={cn("min-w-0 space-y-3", className)}>
      <StagesSummary stages={stages} />
      {answer.headline ? <p className="text-[15px] font-semibold leading-6 num"><BidiText text={answer.headline} /></p> : null}
      {/* Rows first: the table renders before any prose (A3). */}
      <AiTableArtifacts tables={answer.tables} />
      {shownText ? (
        <div>
          <AnswerText text={shownText} />
          {fold ? <button type="button" onClick={() => setExpanded(true)} className="mt-1 text-[13px] text-primary hover:underline">עוד ›</button> : null}
        </div>
      ) : null}
      {answer.notes?.length ? (
        <ul className="list-disc space-y-1 ps-5 text-[13px] leading-5 marker:text-ink-3">
          {answer.notes.slice(0, 3).map((note, index) => <li key={index}><BidiText text={note} /></li>)}
        </ul>
      ) : null}
      {answer.caveat ? <p className="text-[12px] text-muted-foreground"><BidiText text={answer.caveat} /></p> : null}
      {followups.length && onAsk ? (
        <div className="flex flex-wrap gap-2">
          {followups.map((question) => (
            <button key={question} type="button" disabled={disabled} onClick={() => onAsk({ prompt: question, label: question })} className={cn(kit.askChip, "h-auto min-h-8 max-w-full whitespace-normal py-1 text-start", tokens.focusRing, "disabled:opacity-50")}>
              <span aria-hidden className="text-primary">✦</span>
              <span>{question}</span>
            </button>
          ))}
        </div>
      ) : null}
      {answer.actions?.length ? (
        <div className="flex flex-wrap gap-2">
          {answer.actions.map((action, index) => {
            if (action.kind === "save_report") {
              return onSaveReport ? (
                <button key={index} type="button" onClick={() => onSaveReport(action.tableId)} className={cn("inline-flex h-8 items-center rounded-md border px-2.5 text-[13px] hover:bg-sunken", tokens.focusRing)}>☆ שמירה</button>
              ) : null;
            }
            const href = action.kind === "open" ? entityHref(action) : filterHref(action);
            if (!href) return null;
            return (
              <Link key={index} href={href} className={cn("inline-flex h-8 items-center rounded-md border px-2.5 text-[13px] hover:bg-sunken", tokens.focusRing)}>{action.label}</Link>
            );
          })}
        </div>
      ) : null}
      {sources.length || freshness ? (
        <details className="text-[12px] text-ink-3">
          <summary className="cursor-pointer list-none">
            מקור: {sources.slice(0, 2).join(" · ") || "BINA"}{freshness ? <> · <BidiText text={`עודכן ${freshness}`} /></> : null} ›
          </summary>
          <ul className="mt-1 space-y-0.5">
            {(answer.evidence ?? []).map((item, index) => (
              <li key={`e${index}`}>{item.label}{item.source ? <> · <span title={item.source}>{aiSourceLabel(item.source)}</span></> : null}{item.freshness ? <> · <BidiText text={hebrewTimestamp(item.freshness) ?? ""} /></> : null}</li>
            ))}
            {(answer.sources ?? []).map((source) => <li key={source}><span title={source}>{aiSourceLabel(source)}</span></li>)}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
