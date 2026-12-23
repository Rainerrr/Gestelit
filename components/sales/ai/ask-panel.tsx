"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CallList, callListRows } from "./call-list";
import { useAnswerFormat } from "@/components/ai/answer-format";
import { ArrowUp, Mic, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AssistantAnswerView } from "@/components/ai/assistant-answer";
import { ErrorCard, ThinkingIndicator, Welcome } from "@/components/ai/assistant-states";
import type { AssistantAnswer } from "@/components/ai/assistant-types";
import { SegmentedSwitch } from "@/components/kit/chart/segmented-switch";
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
import { claimAskConversation, retryAskQuestion, sendAskQuestion, useAskState, type AskTurn } from "./ask-store";
import { useDictation } from "./use-dictation";
import { repeatsTableNote, tidyHeadline, tidyNotes } from "@/lib/ai/answer-prose";

/**
 * The chat of "שאלו את הנתונים" (spec §4.10), shared by the desktop AskSheet (variant "sheet") and /sales/ai
 * (variant "page"). Scope is inherited from the opening page; managers switch שלי / הצוות. Answers about
 * activity get "פתיחה בטבלה ←" into the activity table with the "מסונן לפי שאלה" chip.
 *
 * Answers render through the admin ✦ answer (components/ai/assistant-answer.tsx, admin spec §4.5, P8) so sales and
 * admin answers look identical: headline / table with Excel first, then prose, ≤3 dashed follow-up chips, sources in
 * one line; no "גבולות המידע" box (A8). Waiting shows the elapsed timer (A9). The sales chat API is unchanged.
 */

const SCOPE_OPTIONS: { value: AskScope; label: string }[] = [
  { value: "personal", label: "שלי" },
  { value: "team", label: "הצוות" },
];

const FAILURE_TEXT = {
  blocked: "אפשר לשאול על נתונים; לדיווח לחצו ⊕.",
  rate: "יותר מדי בקשות. נסו שוב בעוד רגע.",
  failed: "לא הצלחנו לענות כרגע. השאלה נשמרה כאן.",
} as const;

/** The sales chat streams no stages: the steps it always runs, named by elapsed time (honest, never a tool claim). */
const SALES_PHASES: Array<[number, string]> = [[0, "קורא את נתוני המכירות"], [5, "מחפש את הפעילויות הרלוונטיות"], [12, "מחשב"], [20, "מנסח תשובה"]];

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

const SALES_CAPABILITIES = [
  "לענות על שאלות על הלקוחות, הפעילות וההצעות שלך, בקצרה",
  "להציג גרף או טבלה, עם הורדה לאקסל",
  "לזכור העדפות שלך",
];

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

function AssistantTurn({ turn, onAsk, busy, canReport }: { turn: AskTurn; canReport: boolean; onAsk: (text: string) => void; busy: boolean }) {
  const table = canReport && turn.answer?.tables?.length === 1 && !turn.answer.charts?.length ? turn.answer.tables[0] : null;
  const contacts = table && callListRows(table, turn.question ?? "");
  const [contact, setContact] = useState<NonNullable<ReturnType<typeof callListRows>>[number] | null>(null);
  const answer = toAssistantAnswer(turn);
  // Never attach another customer's notes to the newly selected row. These are prompts, not invented facts.
  if (contacts && contact) {
    const selectedName = contact.name;
    const date = contact.fields.find(field => field.key !== "event_type" && field.value !== "—");
    answer.notes = date ? [selectedName + " · " + date.label + " " + date.value] : [];
    answer.suggestedQuestions = ["מתי דיברתי עם " + selectedName + "?", "מה פתוח אצל " + selectedName + "?"];
  }
  return (
    <div className="space-y-3">
      <AssistantAnswerView
        tableView={table && contacts ? <CallList onChange={setContact} rows={contacts} table={table} content={turn.content} /> : null}
        answer={answer} question={turn.question} onAsk={(input) => onAsk(input.prompt)} disabled={busy} animate={fresh(turn.at)} />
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
  const ask = (text: string) => {
    if (session.loading) return;
    setInput("");
    void sendAskQuestion(text, context);
  };

  /* ---------- q param: send once ---------- */
  const consumedRef = useRef<string | null>(null);
  useEffect(() => {
    const question = q?.trim();
    if (!question) {
      consumedRef.current = null;
      return;
    }
    if (session.loading || !userId || consumedRef.current === question) return;
    consumedRef.current = question;
    claimAskConversation(userId);
    void sendAskQuestion(question, { scope: effectiveScope, isManager, client, pathname });
    onQuestionConsumed?.();
  }, [q, session.loading, userId, effectiveScope, isManager, client, pathname, onQuestionConsumed]);

  /* ---------- Suggestions (only while the conversation is empty) ---------- */
  const { customers: recent } = useRecentCustomers(1);
  // The customer's name is also the sheet's "על:" context line, so it loads for the whole conversation.
  const pageCustomer = useSalesResource(client ? `ask-client|${client}` : null, (signal) => findCustomerByRef(client as string, signal));
  const jobScope = isManager ? (effectiveScope === "team" ? "all" : "mine") : null;
  // From a customer page the job suggestion is one of THIS customer's open jobs (none for a local customer).
  const clientCode = binaCustomerCode(client);
  const latestJob = useSalesResource(
    empty && !session.loading && (!client || clientCode !== null) ? `ask-job|${jobScope ?? "-"}|${clientCode ?? "-"}` : null,
    (signal) => listJobs({ open: true, limit: 1, scope: jobScope, customerCode: clientCode }, signal),
  );
  const customerName = client ? pageCustomer.data?.name ?? null : recent[0]?.name ?? null;
  const job = latestJob.data?.rows[0];
  const [topic, setTopic] = useState<"overview" | "clients" | "activity">("overview");
  const personal = effectiveScope === "personal" && !client && !job && variant === "page";
  const suggestions = personal && topic === "overview" ? [
    "לאילו לקוחות צריך לחזור היום?",
    "אילו עבודות שלי באיחור?",
    "כמה פגישות היו לי בכל שבוע החודש?",
  ] : personal && topic === "clients" ? [
    "אילו לקוחות מחכים שאחזור אליהם היום?",
    "עם מי לא דיברתי החודש?",
    "לאילו לקוחות יש עבודות פתוחות?",
  ] : personal && topic === "activity" ? [
    "כמה שיחות ופגישות היו לי השבוע?",
    "עם אילו לקוחות נפגשתי החודש?",
    "איך השתנתה הפעילות שלי לעומת החודש שעבר?",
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

  /* ---------- Scroll to the newest turn ---------- */
  const latestRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const lastTurn = state.turns[state.turns.length - 1];
  useEffect(() => {
    if (!lastTurn) return;
    if (lastTurn.role === "assistant") latestRef.current?.scrollIntoView({ block: "start", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? "instant" : "smooth" });
    else bottomRef.current?.scrollIntoView({ block: "nearest", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? "instant" : "smooth" });
  }, [lastTurn, state.pending]);

  const scopeSwitch = isManager ? (
    <ScopeSwitch
      ariaLabel="היקף השאלה"
      options={SCOPE_OPTIONS}
      value={effectiveScope}
      onChange={setChosenScope}
    />
  ) : null;

  const contextName = client ? pageCustomer.data?.name ?? null : null;
  const body = (
    <div className="space-y-6">
      {contextName ? <p className="-mb-3 text-[13px] text-muted-foreground">על: <bdi>{contextName}</bdi></p> : null}
      {empty ? (
        <Welcome
          greeting={firstName ? `שלום ${firstName}, מה תרצו לדעת?` : "מה תרצו לדעת?"}
          context={contextName ? "על הלקוח שנבחר" : effectiveScope === "team" ? "על פעילות הצוות" : "על הלקוחות והפעילות שלי"}
          topicSelector={personal ? (
            <SegmentedSwitch ariaLabel="נושא השאלות" className="ask-topics" value={topic} onChange={setTopic}
              options={[{ label: "מומלץ", value: "overview" }, { label: "לקוחות", value: "clients" }, { label: "פעילות", value: "activity" }]} />
          ) : null}
          capabilities={firstOpen ? SALES_CAPABILITIES : null}
          examples={suggestions.slice(0, 3).map((text) => ({ label: text, prompt: text }))}
          onPick={(example) => ask(example.prompt ?? example.label)}
          disabled={session.loading}
        />
      ) : null}

      {state.turns.map((turn) => {
        if (turn.role === "assistant") {
          return (
            <article key={turn.id} ref={turn === lastTurn ? latestRef : undefined} aria-label="תשובה" className="scroll-mt-20">
              <AssistantTurn turn={turn} onAsk={ask} busy={busy} canReport={session.canWrite && variant === "page" && effectiveScope === "personal" && turn.answer?.scope === "personal"} />
            </article>
          );
        }
        // The user's own question sits on the right (start in RTL), as in the owner's other Hebrew chats.
        return (
          <div key={turn.id} className="space-y-1">
            <article aria-label="שאלה" className="me-auto w-fit max-w-[88%] scroll-mt-20 rounded-2xl rounded-se-md bg-primary-tint px-3.5 py-2.5 [overflow-wrap:anywhere] text-[15px] animate-in fade-in-0 slide-in-from-bottom-1 duration-200 motion-reduce:animate-none lg:text-sm">
              <p className="whitespace-pre-wrap">{turn.content}</p>
            </article>
            {turn.failure === "blocked" ? (
              <p role="alert" className="py-1 text-[14px] text-muted-foreground">{FAILURE_TEXT.blocked}</p>
            ) : turn.failure ? (
              <ErrorCard message={FAILURE_TEXT[turn.failure]} onRetry={busy ? undefined : () => void retryAskQuestion(turn.id, context)} />
            ) : null}
          </div>
        );
      })}

      {busy && state.pendingAt ? <ThinkingIndicator startedAt={state.pendingAt} stages={[]} phases={SALES_PHASES} /> : null}

      <div ref={bottomRef} aria-hidden className="h-px scroll-mb-[calc(176px+env(safe-area-inset-bottom))] lg:scroll-mb-28" />
    </div>
  );

  const composer = (
    <form
      data-sales-reply={!empty || undefined}
      onSubmit={handleSubmit}
      className={cn(
        variant === "page"
          ? "sticky bottom-[calc(80px+env(safe-area-inset-bottom))] z-10 -mx-1 bg-background px-1 pb-1 pt-2 lg:bottom-4"
          : "shrink-0 bg-card p-3",
      )}
    >
      {dictation.error ? <p className="mb-1.5 text-[12px] text-muted-foreground">{dictation.error}</p> : null}
      <div className="rounded-2xl border border-input bg-card p-2 shadow-sm transition-shadow focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/10">
        <textarea
          ref={textareaRef}
          rows={1}
          value={input}
          maxLength={format.maxLength}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="הקלידו שאלה…"
          aria-label="הקלידו שאלה…"
          className={cn("block max-h-32 min-h-11 w-full resize-none bg-transparent px-2 py-2.5 leading-6 outline-none placeholder:text-muted-foreground", tokens.input)}
        />
        <div className="flex items-center gap-1">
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
      <div className="flex h-full min-h-0 flex-col bg-card">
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
    <>
      {scopeSwitch ? <div className="flex items-center">{scopeSwitch}</div> : null}
      <div className="flex-1">{body}</div>
      {composer}
    </>
  );
}
