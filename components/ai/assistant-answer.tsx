"use client";

import { PurchaseCheck, singleOpenRequest } from "./purchase-check";
import { MaterialCheck, singleOrderReadiness } from "./material-check";
import { AssistantSignal } from "./assistant-signal";
import { PressIcon } from "@/components/kit/press-icons";
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { kit, tokens } from "@/components/kit/tokens";
import { navHref, navItem } from "@/lib/nav/app-nav";
import { aiSourceLabel } from "@/lib/ai/source-labels";
import { hebrewTimestamp } from "@/lib/format/hebrew";
import { AnswerText, BidiText } from "@/components/ai/answer-text";
import { AiTableArtifacts } from "@/components/ai/table-artifact";
import { ChartArtifactView } from "@/components/ai/viz/chart-artifact";
import { RevealText } from "@/components/ai/assistant-states";
import { ExcelMark } from "@/components/ai/export-card";
import type { AnswerAction, AssistantAnswer, AskInput, StageLine } from "@/components/ai/assistant-types";

/**
 * One answer, answer-first (owner feedback 10 Dec 2026, admin spec §4.5, A3): a one-line headline → the artifact
 * (chart, else table; a chart drawn from a table switches to it in place) → ≤3 short notes → one caveat line →
 * quick replies (≤3, incl. "רוצה את זה באקסל?") → actions → sources and steps (one collapsed line).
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

/** A text answer without a table folds after this many lines (less density). */
const FOLD_LINES = 5;
/** The model's (or the app's) Excel offer: a quick reply that asks for the rows as a table. */
export const EXCEL_OFFER = "רוצה את זה באקסל?";
const isExcelOffer = (text: string) => /באקסל\??$|לאקסל\??$/.test(text.trim()) && text.trim().length <= 30;
const EXCEL_PROMPT = "כן, תן לי את זה כטבלה לאקסל";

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
const FILLER_NOTE = /(?:ה)?(?:גרף|תרשים)\s+(?:מציג|מוצג|מראה|למעלה|מתאר)|(הטבלה|הקובץ|כפתור|האקסל).{0,40}(למעלה|מוצג|מצורף|זמין)|ניתן להוריד|אפשר להוריד|הטבלה למעלה|(הנתונים|המידע)\s+(עודכנו|עודכן|מעודכנים|מעודכן)|עודכנו לאחרונה/;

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

/** The ranking may be partial. Name a starting stage only when the question
 * asks for one, there is one leader, and the displayed rows reconcile to the
 * reported number of late orders. Never add units or infer stock or deadlines. */
function stagePriority(answer: AssistantAnswer, question?: string) {
  const chart = answer.charts?.[0];
  if (!chart || answer.charts?.length !== 1 || answer.confidence === "missing_data" ||
    !question || !/להתחיל|לתעדף|תעדוף|קודם/.test(question) ||
    !chart.downloadUrl.startsWith("/api/admin/") || chart.type !== "bar_list" ||
    chart.unit !== "count" || chart.xType !== "category" || chart.xLabel !== "שלב" ||
    chart.series.length !== 1 || !/הזמנות באיחור/.test(chart.title) ||
    chart.points.length < 2 || chart.points.length !== chart.rows || chart.note) return;
  const reported = answer.headline?.match(/מתוך\s+([\d,]+)\s+(?:ה)?הזמנות (?:ש)?באיחור/);
  if (!reported) return;
  const total = Number(reported[1].replaceAll(",", ""));
  const labels = new Set<string>();
  let sum = 0;
  let highest = 0;
  let stage = "";
  for (const { x, values } of chart.points) {
    const count = values[0];
    const label = x.trim();
    if (!label || labels.has(label) || /^(אחר|לא ידוע|ללא שלב|סה״כ)$/.test(label) ||
      count === null || !Number.isSafeInteger(count) || count < 0) return;
    labels.add(label);
    sum += count;
    if (count > highest) {
      highest = count;
      stage = label;
    } else if (count === highest) stage = "";
  }
  if (!stage || !Number.isSafeInteger(total) || sum !== total) return;
  return `הכי הרבה איחורים בשלב ${stage}, ${highest.toLocaleString("he-IL")} מתוך ${total.toLocaleString("he-IL")} הזמנות`;
}

export function AssistantAnswerView({ answer, stages, question, onAsk, disabled, onSaveReport, animate = false, className, tableView, showSignal = false }: {
  tableView?: ReactNode;
  answer: AssistantAnswer;
  stages?: StageLine[];
  /** The question this answers (its label): follow-ups that re-ask it are dropped. */
  question?: string;
  onAsk?: (input: AskInput) => void;
  disabled?: boolean;
  /** Saves the table as a report; resolves true when saved. */
  onSaveReport?: (tableId: string) => Promise<boolean> | void;
  /** A live answer: the headline and notes fade in word by word ("streaming"). History renders at once. */
  animate?: boolean;
  className?: string;
  showSignal?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [moreReplies, setMoreReplies] = useState(false);
  // Per table: saving → saved (the button turns into "★ נשמר", so a second click never makes a duplicate) or failed.
  const [saveState, setSaveState] = useState<Record<string, "saving" | "saved" | "failed">>({});
  const handleSave = async (tableId: string) => {
    if (!onSaveReport || saveState[tableId] === "saving" || saveState[tableId] === "saved") return;
    setSaveState((prev) => ({ ...prev, [tableId]: "saving" }));
    const result = await onSaveReport(tableId);
    setSaveState((prev) => ({ ...prev, [tableId]: result === false ? "failed" : "saved" }));
  };
  const priority = stagePriority(answer, question);
  const charts = (answer.charts ?? []).slice(0, 2).map(chart => priority
    ? { ...chart, points: [...chart.points].sort((a, b) => (b.values[0] ?? 0) - (a.values[0] ?? 0)) }
    : chart);
  // A chart drawn from a table of this answer carries that table ("גרף · טבלה"): one artifact, not two.
  const chartTables = new Set(charts.map((chart) => chart.sourceTableId).filter(Boolean));
  const tables = (answer.tables ?? []).filter((table) => !chartTables.has(table.id));
  const hasTable = Boolean(answer.tables?.length);
  const hasArtifact = hasTable || charts.length > 0;
  const { caveat, notes: answerLines, followups: rawFollowups } = tidyAnswer(answer, question);
  const headline = priority ?? answer.headline;
  const notes = priority && answer.headline
    ? [answer.headline, ...answerLines.map(line => line
      .replace(/^(?:כדאי להתחיל|התחילו) בשלב עם (?:הכי הרבה איחורים|מספר האיחורים הגבוה ביותר)(?:[.]|$)/, "")
      .replace(/^\s*בחרו שורה (?:לפירוט|כדי לזהות לקוחות ותאריכי אספקה)(?:[.]|$)/, "").trim()).filter(Boolean)]
    : answerLines;
  // The Excel offer: kept from the model only when there is no table yet; offered by the app when a figure answer
  // has none (one tap → the rows as a table with its Excel card).
  const followups = rawFollowups.filter((followup) => !isExcelOffer(followup) || !hasTable);
  const offerExcel = !hasTable && !followups.some(isExcelOffer) && Boolean(answer.headline && /\d/.test(answer.headline)) && answer.confidence !== "missing_data" && !answer.actions?.some((action) => action.kind === "memory_undo");
  // Only promote an unambiguous follow-up whose exact order ID is in the returned administrative rows.
  const workOrders = new Set(tables.filter(table => table.downloadUrl.startsWith("/api/admin/"))
    .flatMap(table => table.previewRows.map(row => String(row.work_order_id ?? ""))).filter(id => /^[1-9]\d*$/.test(id)));
  const standalone = tables.length === 1 && !charts.length && !tableView ? tables[0] : undefined;
  const readiness = standalone && singleOrderReadiness(standalone);
  const purchase = standalone && singleOpenRequest(standalone);
  const checkMaterials = !readiness && !purchase && !charts.length && workOrders.size ? followups.find(text => {
    const ids = text.match(/\d+/g);
    return /חומר/.test(text) && ids?.length === 1 && workOrders.has(ids[0]);
  }) : undefined;
  const materialId = checkMaterials?.match(/\d+/)?.[0];
  const quickReplies = [...followups.filter(reply => reply !== checkMaterials), ...(offerExcel ? [EXCEL_OFFER] : [])].slice(0, 3);
  const legacyText = answer.headline ? null : answer.answer;
  const lines = legacyText ? legacyText.split("\n").filter((line) => line.trim()).length : 0;
  const fold = Boolean(legacyText && !hasArtifact && lines > FOLD_LINES && !expanded);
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
  const steps = (stages ?? []).filter((stage) => stage.done && !stage.failed && stage.tool !== "render_chart");
  const failedSteps = (stages ?? []).filter((stage) => stage.failed);
  const later = (ms: number) => (animate ? { animationDelay: `${ms}ms` } : undefined);
  const appear = animate ? "animate-in fade-in-0 slide-in-from-bottom-1 fill-mode-both duration-300 motion-reduce:animate-none" : "";

  const answerNotes = notes.length ? (
        <ul className={cn("sheet-notes space-y-1.5 text-[15px] leading-6", appear)} style={later(220)}>
          {notes.map((note, index) => (
            <li key={index} className="flex gap-2">
              <span aria-hidden className="mt-2 h-1 w-1 shrink-0 rounded-full bg-ink-3" />
              <span className="min-w-0"><BidiText text={note} />{index === undoNote && memoryUndo ? <MemoryUndo action={memoryUndo} /> : null}</span>
            </li>
          ))}
        </ul>
      ) : null;

  return (
    <div className={cn("min-w-0 space-y-3.5", className)}>
      {headline ? (
        <p className="sheet-headline text-balance text-[18px] font-semibold leading-[1.4] tracking-tight num">
          {showSignal && <AssistantSignal />}
          {animate ? <RevealText text={shekelSign(headline)} /> : <BidiText text={shekelSign(headline)} />}
          {undoInHeadline && memoryUndo ? <MemoryUndo action={memoryUndo} /> : null}
        </p>
      ) : null}
      {caveat || sources.length || freshness || steps.length ? (
        <div className="sheet-source flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-2">
          {caveat ? <span className="rounded-md bg-due-tint px-2 py-0.5 font-medium text-due"><BidiText text={caveat} /></span> : null}
          {sources.length || freshness || steps.length ? (
            <details className="text-[13px] text-ink-2">
              <summary className="cursor-pointer list-none hover:text-muted-foreground">
                מקור · {sources.slice(0, 2).join(" · ") || "BINA"}{freshness ? <> · <BidiText text={`עודכן ${freshness}`} /></> : null} ›
              </summary>
              <ul className="mt-1 space-y-0.5">
                {steps.map((stage, index) => (
                  <li key={`s${index}`}>✓ {stage.label}{typeof stage.rows === "number" && stage.rows > 0 ? <> · <span className="num">{stage.rows === 1 ? "שורה אחת" : `${stage.rows.toLocaleString("he-IL")} שורות`}</span></> : null}</li>
                ))}
                {(answer.evidence ?? []).map((item, index) => (
                  <li key={`e${index}`}>{item.label}{item.source ? <> · <span title={item.source}>{aiSourceLabel(item.source)}</span></> : null}{item.freshness ? <> · <BidiText text={hebrewTimestamp(item.freshness) ?? ""} /></> : null}</li>
                ))}
                {(answer.sources ?? []).map((source) => <li key={source}><span title={source}>{aiSourceLabel(source)}</span></li>)}
              </ul>
            </details>
          ) : null}
        </div>
      ) : null}
      {failedSteps.length ? (
        <p className="text-[12px] text-late">✕ לא הצלחתי לקרוא {failedSteps.map((stage) => stage.label.replace(/^קורא\s+/, "")).join(", ")}. שאר התשובה מבוססת על מה שכן נקרא.</p>
      ) : null}
      {/* The artifact before any prose (A3): charts first, then tables not shown inside a chart. */}
      {charts.length ? (
        <div className={cn("space-y-3", appear)} style={later(120)}>
          {charts.map((chart) => <ChartArtifactView key={chart.id} chart={chart} onAsk={onAsk} disabled={disabled} question={question} table={answer.tables?.find((table) => table.id === chart.sourceTableId) ?? null} />)}
        </div>
      ) : null}
      {readiness || purchase ? (
        <div className={appear} style={later(160)}>
          {readiness && <MaterialCheck notes={answerNotes} data={readiness} onAsk={onAsk} disabled={disabled} />}
          {purchase && <PurchaseCheck notes={answerNotes} key={tables[0].id} data={purchase} />}
          {tables[0].note ? <p className="mt-2 text-sm text-muted-foreground">{tables[0].note}</p> : null}
          <details className="mt-1">
            <summary className="cursor-pointer py-3 font-medium">טבלת המקור וייצוא לאקסל</summary>
            <AiTableArtifacts tables={tables} question={question} />
          </details>
        </div>
      ) : tables.length && !charts.length ? <div className={appear} style={later(160)}>{tableView ?? <AiTableArtifacts tables={tables} question={question} />}</div> : null}
      {/* With a chart on screen, another table of the turn folds into one line (less density); it opens in place. */}
      {tables.length && charts.length ? tables.map((table) => (
        <details key={table.id} className="group rounded-lg border bg-card">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-[13px] hover:bg-sunken">
            <span className="min-w-0 flex-1 truncate font-medium"><BidiText text={table.title} /></span>
            <span className="num text-[12px] text-muted-foreground">{table.totalRows === 1 ? "שורה אחת" : `${table.totalRows.toLocaleString("he-IL")} שורות`}</span>
            <span aria-hidden className="text-muted-foreground transition-transform duration-150 group-open:-rotate-90">‹</span>
          </summary>
          <div className="border-t p-2"><AiTableArtifacts tables={[table]} question={question} /></div>
        </details>
      )) : null}
      {shownText ? (
        <div>
          <AnswerText text={shownText} />
          {fold ? <button type="button" onClick={() => setExpanded(true)} className="mt-1 text-[13px] font-medium text-primary hover:underline">הצג עוד</button> : null}
        </div>
      ) : null}
      {!readiness && !purchase ? answerNotes : null}

      {materialId && onAsk ? (
        <button type="button" disabled={disabled} onClick={() => onAsk({
          label: "בדיקת חומרים לפק״ע " + materialId,
          prompt: "בדוק את מוכנות החומרים לפק״ע " + materialId + ". הצג בטבלה את מספר הפריטים הנדרשים, הזמינים, החסרים או הלא מאומתים ואלו שבבקשת רכש. ציין מקור ועדכניות. ציין במפורש אם אין מספיק נתונים לקביעה.",
        })} style={later(260)} className={cn("flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary-fill px-4 py-2 text-[15px] font-medium text-primary-fill-foreground hover:brightness-110 disabled:opacity-50", appear)}>
          <PressIcon name="toRelease" className="size-5" />בדיקת חומרים לפק״ע {materialId}
        </button>
      ) : null}
      {quickReplies.length && onAsk ? (
        <div data-more={moreReplies} className={cn("press-followups flex flex-wrap gap-2", appear)} style={later(280)}>
          {quickReplies.map((reply) => {
            const excel = isExcelOffer(reply);
            return (
              <button
                key={reply}
                type="button"
                disabled={disabled}
                onClick={() => onAsk(excel ? { prompt: `${EXCEL_PROMPT}${question ? `: ${question}` : ""}`, label: reply } : { prompt: reply, label: reply })}
                className={cn(kit.askChip, "h-auto min-h-10 rounded-xl border-solid bg-primary-tint text-[14px] max-w-full whitespace-normal py-1 text-start transition-colors duration-150", excel && "border-solid border-[#107C41]/40 hover:bg-[#107C41]/10 dark:border-[#2F9E62]/50", tokens.focusRing, "disabled:opacity-50")}
              >
                {excel ? <ExcelMark className="h-4 w-4" /> : <span aria-hidden className="text-primary">←</span>}
                <span>{reply}</span>
              </button>
            );
          })}
          {quickReplies.length > 2 && !moreReplies ? (
            <button type="button" className="press-more" onClick={() => setMoreReplies(true)} aria-label="עוד שאלות">עוד</button>
          ) : null}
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

    </div>
  );
}
