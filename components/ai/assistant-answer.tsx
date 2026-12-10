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

/**
 * "נשמר בזיכרון: "…" · ביטול" (§4.5): the undo restores the memory page as it was before this answer (or deletes the
 * page the answer created), through the same routes as "מה העוזר זוכר".
 */
function MemoryUndo({ action }: { action: Extract<AnswerAction, { kind: "memory_undo" }> }) {
  const [state, setState] = useState<"idle" | "working" | "done" | "failed">("idle");
  const handleUndo = async () => {
    if (state === "working" || state === "done") return;
    setState("working");
    try {
      const url = `/api/account/memory/${encodeURIComponent(action.pageId)}`;
      const response = action.created || !action.previousBody
        ? await fetch(url, { method: "DELETE", credentials: "include" })
        : await fetch(url, { method: "PATCH", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ body: action.previousBody }) });
      setState(response.ok ? "done" : "failed");
    } catch {
      setState("failed");
    }
  };
  if (state === "done") return <span className="text-[13px] font-normal text-muted-foreground"> · בוטל</span>;
  return (
    <>
      {" · "}
      <button type="button" onClick={() => void handleUndo()} disabled={state === "working"} className={cn("text-[13px] font-normal text-primary hover:underline disabled:opacity-50", tokens.focusRing)}>
        {state === "failed" ? "לא בוטל · נסו שוב" : "ביטול"}
      </button>
    </>
  );
}

const normalize = (text: string) => text.replace(/[\s.,:;!?"'״׳·›✦()-]+/g, " ").trim().toLocaleLowerCase("he");

/**
 * Notes that only restate what is on screen ("הטבלה וכפתור האקסל מוצגים למעלה", "הטבלה למעלה"), repeat the table
 * footer, or state the data date the sources line already carries ("הנתונים עודכנו לאחרונה ב-9 בדצמבר").
 */
const FILLER_NOTE = /(הטבלה|הקובץ|כפתור|האקסל).{0,40}(למעלה|מוצג|מצורף|זמין)|ניתן להוריד|אפשר להוריד|הטבלה למעלה|(הנתונים|המידע)\s+(עודכנו|עודכן|מעודכנים|מעודכן)|עודכנו לאחרונה/;

/**
 * Money in model prose reads like the tables (display.ts): "n ₪" (never "n ש״ח" / "שקלים"), "n $" (never "n דולר"),
 * and two decimals when it has any ("68,127.5 ₪" → "68,127.50 ₪"). A count of one is "שורה אחת", never "1 שורות".
 */
export const shekelSign = (text: string) => text
  .replace(/(\d[\d,.]*)\s*(?:ש״ח|ש"ח|ש׳׳ח|שקלים|שקל)(?![\u0590-\u05FF])/g, "$1 ₪")
  .replace(/(\d[\d,.]*)\s*(?:דולר|דולרים)(?![\u0590-\u05FF])/g, "$1 $")
  .replace(/(\d[\d,]*\.\d)(?!\d)(\s*[₪$€])/g, (_match, amount: string, sign: string) => `${amount}0${sign}`)
  .replace(/(^|[^\d.,])1 שורות/g, "$1שורה אחת");

const words = (text: string) => normalize(text).split(" ").filter((word) => word.length >= 3);

/** A follow-up that re-asks the question in other words: ≥75% of its words are in the question (and ≥2 of them). */
const paraphrases = (followup: string, asked: string) => {
  const askedWords = new Set(words(asked));
  const own = words(followup);
  if (!askedWords.size || own.length < 2) return false;
  const shared = own.filter((word) => askedWords.has(word)).length;
  return shared >= 2 && shared / own.length >= 0.75;
};

/**
 * Client guard for the answer anatomy (A8, §4.10): at most 3 notes not already visible (table notes, the caveat),
 * one caveat line that is not repeated in a table footer, follow-ups that never re-ask the question just asked.
 */
export function tidyAnswer(answer: AssistantAnswer, question?: string) {
  const tableNotes = (answer.tables ?? []).map((table) => normalize(table.note ?? "")).filter(Boolean);
  const visible = (text: string) => {
    const value = normalize(text);
    return !value || tableNotes.some((note) => note.includes(value) || value.includes(note));
  };
  // The legacy markdown answer often ends with the same caveat: show it once.
  const legacy = answer.headline ? "" : normalize(answer.answer ?? "");
  const caveat = answer.caveat && !visible(answer.caveat) && !(legacy && legacy.includes(normalize(answer.caveat))) ? shekelSign(answer.caveat) : null;
  const seen = new Set<string>();
  const notes = (answer.notes ?? []).filter((note) => {
    const value = normalize(note);
    if (!value || seen.has(value) || visible(note) || FILLER_NOTE.test(note)) return false;
    if (caveat && normalize(caveat) === value) return false;
    // "הוצאו n שורות" is already on the table footer.
    if (/הוצאו\s+\d+/.test(note) && tableNotes.some((tableNote) => /הוצאו/.test(tableNote))) return false;
    seen.add(value);
    return true;
  }).slice(0, 3).map(shekelSign);
  const asked = question ? normalize(question) : "";
  const followups = (answer.followups ?? answer.suggestedQuestions ?? [])
    .filter((followup) => {
      const value = normalize(followup);
      return value && (!asked || (value !== asked && !value.includes(asked) && !asked.includes(value) && !paraphrases(followup, question ?? "")));
    })
    .slice(0, 3);
  return { caveat, notes, followups };
}

export function AssistantAnswerView({ answer, stages, question, onAsk, disabled, onSaveReport, className }: {
  answer: AssistantAnswer;
  stages?: StageLine[];
  /** The question this answers (its label): follow-ups that re-ask it are dropped. */
  question?: string;
  onAsk?: (input: AskInput) => void;
  disabled?: boolean;
  /** Saves the table as a report; resolves true when saved. */
  onSaveReport?: (tableId: string) => Promise<boolean> | void;
  className?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  // Per table: saving → saved (the button turns into "★ נשמר", so a second click never makes a duplicate) or failed.
  const [saveState, setSaveState] = useState<Record<string, "saving" | "saved" | "failed">>({});
  const handleSave = async (tableId: string) => {
    if (!onSaveReport || saveState[tableId] === "saving" || saveState[tableId] === "saved") return;
    setSaveState((prev) => ({ ...prev, [tableId]: "saving" }));
    const result = await onSaveReport(tableId);
    setSaveState((prev) => ({ ...prev, [tableId]: result === false ? "failed" : "saved" }));
  };
  const hasTable = Boolean(answer.tables?.length);
  const { caveat, notes, followups } = tidyAnswer(answer, question);
  const legacyText = answer.headline ? null : answer.answer;
  const lines = legacyText ? legacyText.split("\n").filter((line) => line.trim()).length : 0;
  const fold = Boolean(legacyText && !hasTable && lines > FOLD_LINES && !expanded);
  const shownText = fold && legacyText ? legacyText.split("\n").filter((line) => line.trim()).slice(0, FOLD_LINES).join("\n") : legacyText;
  // The collapsed line names data sources ("BINA · חשבוניות פתוחות"), never the rows' own names (customer names
  // are evidence labels): an evidence item counts by its source; one without a source stays in the expanded list.
  const sources = Array.from(new Set([
    ...(answer.evidence ?? []).flatMap((item) => (item.source ? [aiSourceLabel(item.source)] : [])),
    ...(answer.sources ?? []).map((source) => aiSourceLabel(source)),
  ]));
  const freshness = hebrewTimestamp(answer.freshness);
  const memoryUndo = answer.actions?.find((action): action is Extract<AnswerAction, { kind: "memory_undo" }> => action.kind === "memory_undo") ?? null;
  // The undo sits on the line that says what was saved: the headline, else the note.
  const undoInHeadline = Boolean(memoryUndo && answer.headline?.startsWith("נשמר בזיכרון"));
  const undoNote = memoryUndo && !undoInHeadline ? notes.findIndex((note) => note.startsWith("נשמר בזיכרון")) : -1;

  return (
    <div className={cn("min-w-0 space-y-3", className)}>
      <StagesSummary stages={stages} />
      {answer.headline ? <p className="text-[15px] font-semibold leading-6 num"><BidiText text={shekelSign(answer.headline)} />{undoInHeadline && memoryUndo ? <MemoryUndo action={memoryUndo} /> : null}</p> : null}
      {/* Rows first: the table renders before any prose (A3). */}
      <AiTableArtifacts tables={answer.tables} question={question} />
      {shownText ? (
        <div>
          <AnswerText text={shownText} />
          {fold ? <button type="button" onClick={() => setExpanded(true)} className="mt-1 text-[13px] text-primary hover:underline">עוד ›</button> : null}
        </div>
      ) : null}
      {notes.length ? (
        <ul className="list-disc space-y-1 ps-5 text-[13px] leading-5 marker:text-ink-3">
          {notes.map((note, index) => <li key={index}><BidiText text={note} />{index === undoNote && memoryUndo ? <MemoryUndo action={memoryUndo} /> : null}</li>)}
        </ul>
      ) : null}
      {caveat ? <p className="text-[12px] text-muted-foreground"><BidiText text={caveat} /></p> : null}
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
      {answer.actions?.some((action) => action.kind !== "memory_undo") ? (
        <div className="flex flex-wrap gap-2">
          {answer.actions.map((action, index) => {
            if (action.kind === "memory_undo") return null;
            if (action.kind === "save_report") {
              if (!onSaveReport) return null;
              const state = saveState[action.tableId];
              return (
                <button
                  key={index}
                  type="button"
                  onClick={() => void handleSave(action.tableId)}
                  disabled={state === "saving" || state === "saved"}
                  aria-live="polite"
                  className={cn("inline-flex h-8 items-center rounded-md border px-2.5 text-[13px] hover:bg-sunken disabled:hover:bg-transparent", state === "saved" && "border-primary/40 text-primary", state === "failed" && "text-late", tokens.focusRing)}
                >
                  {state === "saved" ? "★ נשמר בשמורים" : state === "saving" ? "שומר…" : state === "failed" ? "לא נשמר · נסו שוב" : "☆ שמירה"}
                </button>
              );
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
