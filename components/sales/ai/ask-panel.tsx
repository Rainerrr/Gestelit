"use client";

import { BidiText } from "@/components/ai/answer-text";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { TODAY_CALLS_QUESTION } from "@/lib/sales/call-queue";
import { CallList, callListRows, todayCallRows } from "./call-list";
import { useAnswerFormat } from "@/components/ai/answer-format";
import { ArrowUp, Mic, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AssistantAnswerView } from "@/components/ai/assistant-answer";
import { ErrorCard, ThinkingIndicator } from "@/components/ai/assistant-states";
import type { AssistantAnswer } from "@/components/ai/assistant-types";
import { SalesIndex } from "./sales-index";
import "./directory.css";
import { ScopeSwitch } from "@/components/sales/ui/scope-switch";
import { tokens } from "@/components/kit/tokens";
import { useIsDesktop } from "@/components/sales/ui/use-breakpoint";
import { cn } from "@/lib/utils";
import { useSalesResource } from "@/lib/sales/fetcher";
import { useSalesSession } from "@/lib/sales/use-sales-session";
import { listJobs } from "@/lib/sales/data/jobs";
import { findCustomerByRef } from "@/lib/sales/data/search";
import { useRecentCustomers } from "@/lib/sales/data/recent-customers";
import { askSuggestions, type AskScope } from "./ai-suggestions";
import { cancelAskQuestion, claimAskConversation, retryAskQuestion, sendAskQuestion, useAskState, type AskTurn } from "./ask-store";
import { useDictation } from "./use-dictation";
import { repeatsTableNote, tidyHeadline, tidyNotes } from "@/lib/ai/answer-prose";

/**
 * The chat of "שאלו את הנתונים" (spec §4.10), shared by the desktop AskSheet (variant "sheet") and /sales/ai
 * (variant "page"). Scope is inherited from the opening page; managers switch שלי / הצוות. Answers about
 * activity get "פתיחה בטבלה ←" into the activity table with the "מסונן לפי שאלה" chip.
 *
 * Complete personal contact lists use the customer directory. All other tables, text and charts share
 * the standard answer renderer, including its Excel export, sources and caveats.
 */

const SCOPE_OPTIONS: { value: AskScope; label: string }[] = [
  { value: "personal", label: "שלי" },
  { value: "team", label: "הצוות" },
];

const FAILURE_TEXT = {
  blocked: "אפשר לשאול על נתוני המכירות. לתיעוד פעילות פתחו דיווח חדש.",
  denied: "אין הרשאה לצפות בנתונים האלה.",
  cancelled: "ההמתנה לתשובה הופסקה.",
  rate: "יותר מדי בקשות. נסו שוב בעוד רגע.",
  failed: "לא הצלחנו לענות כרגע. השאלה נשמרה כאן.",
} as const;

// No stage stream is available on the sales route.
const SALES_PHASES: Array<[number, string]> = [[0, "מכינים תשובה"], [12, "עדיין ממתינים לתשובה"]];

/** An answer that arrived in the last few seconds fades in; reopening the sheet does not replay it. */
const fresh = (at?: number) => Boolean(at && Date.now() - at < 6000);

const inheritedScope = (value: string | null | undefined): AskScope =>
  value === "personal" || value === "mine" ? "personal" : "team";

/** BINA customer code of a "bina:<code>" client ref; local customers have no BINA jobs. */
const binaCustomerCode = (clientRef: string | null | undefined): number | null => {
  const match = clientRef ? /^bina:(\d{1,9})$/.exec(clientRef) : null;
  return match ? Number(match[1]) : null;
};

export type AskPanelProps = {
  variant: "sheet" | "page";
  /** Question to send once on open (from GlobalSearch "שאלו את הנתונים: '{q}'" or a deep link). */
  q?: string | null;
  /** Inherited scope: "team" on צוות; "personal"/"mine" for the viewer's own data. */
  scope?: string | null;
  /** client_ref when opened from a customer page. */
  client?: string | null;
  /** Sheet header start slot (the dialog title). */
  title?: ReactNode;
  /** Sheet header end slot (✕). */
  closeButton?: ReactNode;
  /** Called once the q param was sent, so the page can drop it from the URL. */
  onQuestionConsumed?: () => void;
};

/**
 * A sales answer with a table reads like the admin one (§4.5, A3): headline → table → ≤3 short notes. The sales chat
 * still returns one markdown text, so its first sentence becomes the headline and the next sentences the notes;
 * list lines (typed rows) are dropped because the table has them. Without a table the text stays as it is.
 */
export function salesAnswerShape(content: string, hasTable: boolean, serverHeadline?: string | null): Pick<AssistantAnswer, "headline" | "notes"> {
  // hasTable: a table OR a chart carries the figures, so the prose shrinks to a headline and ≤3 notes.
  if (!hasTable && !serverHeadline) return {};
  const plain = content.replace(/\*\*|__/g, "").split("\n").map((line) => line.trim()).filter((line) => line && !/^(?:[-*•|]|\d+[.)]|#)/.test(line) && !/:$/.test(line));
  const sentences = plain.flatMap((line) => line.split(/(?<=[.!?])\s+(?=\S)/)).map((sentence) => sentence.trim()).filter(Boolean);
  // The server's headline (a deterministic count) leads; the model's own sentences that restate it are dropped.
  const [first, ...rest] = serverHeadline ? [serverHeadline, ...sentences.filter((sentence) => !restatesHeadline(sentence, serverHeadline))] : sentences;
  if (!first) return {};
  const headline = tidyHeadline(first.length > 140 ? `${first.slice(0, 137).replace(/\s+\S*$/, "")}…` : first);
  return { headline, notes: tidyNotes(rest.filter((sentence) => sentence.length <= 240 && !/^המשמעות:?$/.test(sentence)), { headline }) };
}

/** A model sentence that says the headline's count again ("8 לקוחות לא קיבלו פעילות"), in its own words. */
function restatesHeadline(sentence: string, headline: string) {
  if (repeatsTableNote(sentence, [headline])) return true;
  const numbers = (text: string) => new Set(text.match(/\d[\d,]*/g)?.map((value) => value.replace(/,/g, "")) ?? []);
  const lead = [...numbers(headline)][0];
  return Boolean(lead) && numbers(sentence).has(lead) && /לקוח/.test(sentence);
}

/** The sales answer in the shared ✦ answer shape (§4.5); the legacy markdown is the body when there is no table. */
const toAssistantAnswer = (turn: AskTurn): AssistantAnswer => ({
  answer: turn.content,
  ...salesAnswerShape(turn.content, Boolean(turn.answer?.tables?.length || turn.answer?.charts?.length), turn.answer?.headline),
  suggestedQuestions: turn.answer?.suggestedQuestions,
  tables: turn.answer?.tables,
  charts: turn.answer?.charts,
  sessionId: turn.answer?.sessionId,
  confidence: turn.answer?.confidence,
});

function AssistantTurn({ turn, onAsk, busy, canReport }: { turn: AskTurn; canReport: boolean; onAsk: (text: string, client?: string) => void; busy: boolean }) {
  const table = canReport && turn.answer?.tables?.length === 1 && !turn.answer.charts?.length ? turn.answer.tables[0] : null;
  const contacts = table && callListRows(table, turn.question ?? "");
  const answer = toAssistantAnswer(turn);
  const calls = canReport && turn.question === TODAY_CALLS_QUESTION && turn.answer?.todayCalls;
  if (calls && calls.rows.length && !turn.answer?.tables?.length && !turn.answer?.charts?.length) {
    return <CallList rows={todayCallRows(calls)} content={turn.content} date={calls.date}
      caveats={turn.answer?.couldNotVerify} onAsk={onAsk} busy={busy} />;
  }
  if (table && contacts) {
    // Most activity answers carry only prose. Keep a named recommendation in the initial detail,
    // where it can be replaced when a different client is selected.
    const overview = answer.headline && !contacts.some(row => answer.headline?.includes(row.name));
    const notes = overview ? answer.notes : [answer.headline, ...(answer.notes ?? [])].filter((line): line is string => !!line);
    return (
      <CallList rows={contacts} table={table} askedForToday={turn.question === TODAY_CALLS_QUESTION} content={turn.content} headline={overview ? answer.headline : null}
        notes={notes} suggestions={answer.suggestedQuestions} caveats={turn.answer?.couldNotVerify}
        onAsk={onAsk} busy={busy} />
    );
  }
  return (
    <div className="space-y-3">
      <AssistantAnswerView
        className="directory-answer"
        answer={answer} question={turn.question} onAsk={(input) => onAsk(input.prompt)} disabled={busy} animate={fresh(turn.at)} />
      {turn.answer?.quoteRefs?.length ? (
        <div className="flex flex-wrap gap-2">
          {turn.answer.quoteRefs.map(ref => (
            <Button key={ref} asChild variant="outline" className="h-11 lg:h-9">
              <Link href={"/sales/quotes?doc="+encodeURIComponent(ref)}>פתיחת הצעה {ref.split("-")[1]} מבינה ←</Link>
            </Button>
          ))}
        </div>
      ) : null}
      {turn.link && !contacts ? (
        <Button asChild variant="outline" className="h-11 lg:h-9">
          <Link href={turn.link}>לפעילות המכירות הקשורה ←</Link>
        </Button>
      ) : null}
    </div>
  );
}

export function AskPanel({ variant, q, scope, client, title, closeButton, onQuestionConsumed }: AskPanelProps) {
  const session = useSalesSession();
  const pathname = usePathname() || "/sales/ai";
  const isDesktop = useIsDesktop();
  const state = useAskState();
  const [input, setInput] = useState("");
  const [chosenScope, setChosenScope] = useState<AskScope | null>(null);
  const isManager = session.isManager;
  const effectiveScope: AskScope = isManager ? (chosenScope ?? inheritedScope(scope)) : "personal";
  const busy = state.pending !== null;
  const empty = state.turns.length === 0 && !busy;

  const userId = session.user?.id ?? null;
  useEffect(() => {
    if (userId) claimAskConversation(userId);
  }, [userId]);

  const context = { scope: effectiveScope, isManager, client, pathname };
  const ask = (text: string, customerRef?: string) => {
    if (session.loading || !session.canAskAi || !userId || busy) return;
    void sendAskQuestion(text, { ...context, client: customerRef ?? client });
  };

  /* ---------- q param: send once ---------- */
  const consumedRef = useRef<string | null>(null);
  useEffect(() => {
    const question = q?.trim();
    if (!question) {
      consumedRef.current = null;
      return;
    }
    if (session.loading || !session.canAskAi || busy || !userId || consumedRef.current === question) return;
    consumedRef.current = question;
    claimAskConversation(userId);
    void sendAskQuestion(question, { scope: effectiveScope, isManager, client, pathname });
    onQuestionConsumed?.();
  }, [q, session.loading, session.canAskAi, busy, userId, effectiveScope, isManager, client, pathname, onQuestionConsumed]);

  /* ---------- Suggestions (only while the conversation is empty) ---------- */
  const { customers: recent } = useRecentCustomers(1);
  // The customer's name is also the sheet's "על:" context line, so it loads for the whole conversation.
  const pageCustomer = useSalesResource(client ? `ask-client|${client}` : null, (signal) => findCustomerByRef(client as string, signal));
  const jobScope = isManager ? (effectiveScope === "team" ? "all" : "mine") : null;
  // From a customer page the job suggestion is one of THIS customer's open jobs (none for a local customer).
  const clientCode = binaCustomerCode(client);
  const latestJob = useSalesResource(
    // The team view displays three team prompts. Its unused fourth suggestion
    // should not run the all-jobs query just to render an empty conversation.
    empty && !session.loading && effectiveScope === "personal" && (!client || clientCode !== null) ? `ask-job|${jobScope ?? "-"}|${clientCode ?? "-"}` : null,
    (signal) => listJobs({ open: true, limit: 1, scope: jobScope, customerCode: clientCode }, signal),
  );
  const customerName = client ? pageCustomer.data?.name ?? null : recent[0]?.name ?? null;
  const job = latestJob.data?.rows[0];
  const suggestions = effectiveScope === "personal" && !client ? [
    TODAY_CALLS_QUESTION,
    job?.work_order_id ? `איפה עבודה ${job.work_order_id}?` : "אילו עבודות שלי באיחור?",
    customerName ? `מה רשמתי מול ${customerName} החודש?` : "כמה פגישות היו לי בכל שבוע החודש?",
  ] : askSuggestions({ isManager, scope: effectiveScope, customerName, jobNo: job?.work_order_id ?? null });
  const firstName = session.user?.full_name?.split(/\s+/)[0] ?? "";
  // "What I can do here" on the first open only (per user, this browser).
  const [firstOpen, setFirstOpen] = useState(false);
  useEffect(() => {
    if (!userId) return;
    try {
      const key = `gestelit:ask:intro:${userId}`;
      if (window.localStorage.getItem(key)) return;
      window.localStorage.setItem(key, "1");
    } catch {
      return;
    }
    queueMicrotask(() => setFirstOpen(true));
  }, [userId]);

  /* ---------- Composer ---------- */
  const format = useAnswerFormat(input);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const dictation = useDictation((text) => setInput((current) => (current.trim() ? `${current.trim()} ${text}` : text)));
  useEffect(() => {
    if (isDesktop) textareaRef.current?.focus();
  }, [isDesktop]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = el.scrollHeight + "px";
  }, [input]);
  const submitDraft = () => {
    if (!input.trim() || busy || session.loading || format.tooLong) return;
    ask(format.question(input));
    setInput("");
    format.reset();
  };
  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    submitDraft();
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submitDraft();
  };

  // Anchor the question as the response grows. A later activity-link lookup must not scroll again.
  const latestRef = useRef<HTMLDivElement>(null);
  const latestQuestion = state.turns.findLast(turn => turn.role === "user");
  const lastTurn = state.turns.at(-1);
  const isFirst = state.turns[0] === latestQuestion;
  // Leave the question index in place for fast replies, but prevent a second submission.
  const [progressFor, setProgressFor] = useState<number | null>(null);
  useEffect(() => {
    const at = state.pendingAt;
    if (!busy || !at) return;
    const timer = setTimeout(() => setProgressFor(at), Math.max(0, 240 - (Date.now() - at)));
    return () => clearTimeout(timer);
  }, [busy, state.pendingAt]);
  const deferProgress = busy && progressFor !== state.pendingAt;
  // While the suggestion index is still visible, keep the composer in its original position.
  const showIndex = empty || (isFirst && deferProgress);
  useEffect(() => {
    // The first response fits adjacent to the page title. Long histories need the latest question in view.
    if (lastTurn?.id && isFirst && variant === "page") {
      window.scrollTo({ top: 0, behavior: "instant" });
      return;
    }
    latestRef.current?.scrollIntoView?.({ block: "start", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? "instant" : "smooth" });
  }, [lastTurn?.id, isFirst, variant]);

  const scopeSwitch = isManager ? (
    <ScopeSwitch
      ariaLabel="היקף השאלה"
      options={SCOPE_OPTIONS}
      value={effectiveScope}
      onChange={setChosenScope}
    />
  ) : null;

  const contextName = client ? pageCustomer.data?.name ?? null : null;
  const body = state.userId !== userId ? null : showIndex ? (
    <div className="contents" inert={deferProgress} aria-busy={busy}><SalesIndex firstName={firstName} client={client ? contextName ?? "הלקוח שנבחר" : null}
      team={effectiveScope === "team"} suggestions={suggestions} onAsk={ask} help={firstOpen} /></div>
  ) : (
    <div className="directory-thread">
      {contextName && <p className="text-sm text-muted-foreground">לקוח · <bdi>{contextName}</bdi></p>}
      {state.turns.map((turn) => {
        if (turn.role === "assistant") {
          return (
            <article key={turn.id} aria-label="תשובה" className="directory-response">
              <AssistantTurn turn={turn} onAsk={ask} busy={busy} canReport={session.canWrite && variant === "page" && effectiveScope === "personal" && turn.answer?.scope === "personal"} />
            </article>
          );
        }
        return (
          <div key={turn.id} ref={turn === latestQuestion ? latestRef : undefined} className="directory-question">
            <article aria-label="שאלה">
              {isManager && <span>{turn.context?.scope === "team" ? "הצוות" : "שלי"}</span>}
              <p><BidiText text={turn.content}/></p>
            </article>
            {turn.failure === "blocked" || turn.failure === "denied" ? (
              <p role="alert" className="py-2 text-sm text-muted-foreground">{FAILURE_TEXT[turn.failure]}</p>
            ) : turn.failure ? (
              <ErrorCard tone={turn.failure === "cancelled" ? "stopped" : "error"} message={FAILURE_TEXT[turn.failure]}
                onRetry={busy || turn.context?.scope !== effectiveScope ? undefined : () => void retryAskQuestion(turn.id, context)} />
            ) : null}
          </div>
        );
      })}

      {busy && !deferProgress && state.pendingAt ? <ThinkingIndicator className="directory-wait" onCancel={cancelAskQuestion} startedAt={state.pendingAt} stages={[]} phases={SALES_PHASES} /> : null}

    </div>
  );

  const composer = (
    <form
      data-reply={!showIndex || undefined}
      onSubmit={handleSubmit}
      className="directory-composer"
    >
      {dictation.error ? <p className="mb-1.5 text-[12px] text-muted-foreground">{dictation.error}</p> : null}
      <div className="directory-input">
        <textarea
          ref={textareaRef}
          rows={1}
          value={input}
          maxLength={format.maxLength}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={empty ? "מה תרצו לדעת?" : "שאלת המשך…"}
          aria-label="הקלידו שאלה…"
          className={cn("block max-h-32 min-h-11 w-full resize-none bg-transparent px-2 py-2.5 leading-6 outline-none placeholder:text-muted-foreground", tokens.input)}
        />
        <div className="directory-tools flex items-center gap-1">
          {format.controls}
          <div className="ms-auto" />
          {dictation.supported ? (
            <button
              type="button"
              onClick={dictation.listening ? dictation.stop : dictation.start}
              aria-label={dictation.listening ? "עצירת הקלטה" : "הקלטת שאלה"}
              aria-pressed={dictation.listening}
              className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground", dictation.listening && "text-primary", tokens.focusRing)}
            >
              {dictation.listening ? <Square className="h-4 w-4 fill-current" /> : <Mic className="h-5 w-5" />}
            </button>
          ) : null}
          <Button type="submit" size="icon" aria-label="שליחה" disabled={!input.trim() || busy || session.loading || format.tooLong} className="h-10 w-10 shrink-0 rounded-full lg:h-9 lg:w-9">
            <ArrowUp className="h-5 w-5" aria-hidden />
          </Button>
        </div>
        {format.tooLong ? <p role="alert" className="text-[12px] text-late">השאלה ארוכה מדי. קצרו אותה או הסירו את בחירת התצוגה.</p> : null}
      </div>
    </form>
  );

  if (variant === "sheet") {
    return (
      <div className="sales-directory directory-sheet flex h-full min-h-0 flex-col">
        <div className="flex min-h-16 shrink-0 items-center gap-2 border-b bg-card ps-5 pe-1">
          <div className="min-w-0 flex-1">{title}</div>
          {scopeSwitch}
          {closeButton}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5">{body}</div>
        {composer}
      </div>
    );
  }

  return (
    <div className="sales-directory directory-workspace" data-empty={showIndex}>
      {scopeSwitch ? <div className="flex items-center">{scopeSwitch}</div> : null}
      {body}
      {composer}
    </div>
  );
}
