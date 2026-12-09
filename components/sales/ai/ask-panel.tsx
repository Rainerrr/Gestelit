"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Loader2, Mic, Send, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AnswerText } from "@/components/ai/answer-text";
import { AiTableArtifacts } from "@/components/ai/table-artifact";
import { ScopeSwitch } from "@/components/sales/ui/scope-switch";
import { Footnote, InlineError } from "@/components/sales/ui/states";
import { tokens } from "@/components/sales/ui/tokens";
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

/**
 * The chat of "שאלו את הנתונים" (spec §4.10), shared by the desktop AskSheet (variant "sheet") and /sales/ai
 * (variant "page"). Scope is inherited from the opening page; managers switch שלי / הצוות. Answers about
 * activity get "פתיחה בטבלה ←" into the activity table with the "מסונן לפי שאלה" chip.
 */

const SCOPE_OPTIONS: { value: AskScope; label: string }[] = [
  { value: "personal", label: "שלי" },
  { value: "team", label: "הצוות" },
];

const FAILURE_TEXT = {
  blocked: "אפשר לשאול על נתונים; לדיווח לחצו ⊕.",
  rate: "יותר מדי בקשות. נסו שוב בעוד רגע.",
  failed: "לא הצלחנו לענות כרגע.",
} as const;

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

function Suggestion({ text, onPick, disabled, compact }: { text: string; onPick: (text: string) => void; disabled?: boolean; compact?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onPick(text)}
      className={cn(
        "flex w-full items-center justify-between gap-3 rounded-lg border border-border bg-background text-start transition-colors hover:border-primary/40 hover:bg-primary/5 disabled:opacity-50",
        compact ? "min-h-10 px-3 py-1.5 text-[13px]" : "min-h-11 px-3.5 py-2 text-[15px] lg:text-sm",
        tokens.focusRing,
      )}
    >
      <span>{text}</span>
      <span aria-hidden className="shrink-0 text-primary">←</span>
    </button>
  );
}

function AssistantTurn({ turn, onAsk, busy }: { turn: AskTurn; onAsk: (text: string) => void; busy: boolean }) {
  const answer = turn.answer;
  const followUps = (answer?.suggestedQuestions ?? []).slice(0, 3);
  const limits = answer?.couldNotVerify ?? [];
  return (
    <div className="space-y-3">
      <AnswerText text={turn.content} />
      <AiTableArtifacts tables={answer?.tables} />
      {turn.link ? (
        <Button asChild variant="outline" className="h-11 lg:h-9">
          <Link href={turn.link}>פתיחה בטבלה ←</Link>
        </Button>
      ) : null}
      {followUps.length ? (
        <div className="space-y-1.5">
          {followUps.map((question) => <Suggestion key={question} text={question} onPick={onAsk} disabled={busy} compact />)}
        </div>
      ) : null}
      {limits.length ? (
        <Footnote info={<ul className="list-disc space-y-1 ps-4">{limits.map((item) => <li key={item}>{item}</li>)}</ul>}>גבולות המידע</Footnote>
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
  const suggestions = askSuggestions({ isManager, scope: effectiveScope, customerName, jobNo: job?.work_order_id ?? null });

  /* ---------- Composer ---------- */
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const dictation = useDictation((text) => setInput((current) => (current.trim() ? `${current.trim()} ${text}` : text)));
  useEffect(() => {
    if (isDesktop) textareaRef.current?.focus();
  }, [isDesktop]);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    ask(input);
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    ask(input);
  };

  /* ---------- Scroll to the newest turn ---------- */
  const latestRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const lastTurn = state.turns[state.turns.length - 1];
  useEffect(() => {
    if (!lastTurn) return;
    if (lastTurn.role === "assistant") latestRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
    else bottomRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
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
        <div className="space-y-3">
          <p className="text-[17px] font-semibold">מה תרצו לדעת?</p>
          <div className="space-y-2">
            {suggestions.map((text) => <Suggestion key={text} text={text} onPick={ask} disabled={session.loading} />)}
          </div>
        </div>
      ) : null}

      {state.turns.map((turn) => {
        if (turn.role === "assistant") {
          return (
            <article key={turn.id} ref={turn === lastTurn ? latestRef : undefined} aria-label="תשובה" className="scroll-mt-20">
              <AssistantTurn turn={turn} onAsk={ask} busy={busy} />
            </article>
          );
        }
        // The user's own question sits on the right (start in RTL), as in the owner's other Hebrew chats.
        return (
          <div key={turn.id} className="space-y-1">
            <article aria-label="שאלה" className="me-auto w-fit max-w-[88%] scroll-mt-20 rounded-2xl rounded-es-sm bg-muted px-3.5 py-2 text-[15px] lg:text-sm">
              <p className="whitespace-pre-wrap">{turn.content}</p>
            </article>
            {turn.failure === "blocked" ? (
              <p role="alert" className="py-1 text-[14px] text-muted-foreground">{FAILURE_TEXT.blocked}</p>
            ) : turn.failure ? (
              <InlineError className="py-1" text={FAILURE_TEXT[turn.failure]} onRetry={() => void retryAskQuestion(turn.id, context)} />
            ) : null}
          </div>
        );
      })}

      {busy ? (
        <p role="status" className="flex items-center gap-2 text-[13px] text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden />
          מחפש בנתונים…
        </p>
      ) : null}

      <div ref={bottomRef} aria-hidden className="h-px scroll-mb-[calc(176px+env(safe-area-inset-bottom))] lg:scroll-mb-28" />
    </div>
  );

  const composer = (
    <form
      onSubmit={handleSubmit}
      className={cn(
        variant === "page"
          ? "sticky bottom-[calc(80px+env(safe-area-inset-bottom))] z-10 -mx-1 bg-background px-1 pb-1 pt-2 lg:bottom-4"
          : "shrink-0 border-t bg-background p-3",
      )}
    >
      {dictation.error ? <p className="mb-1.5 text-[12px] text-muted-foreground">{dictation.error}</p> : null}
      <div className="flex items-end gap-1 rounded-xl border border-input bg-card p-1 focus-within:ring-2 focus-within:ring-ring">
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
        <textarea
          ref={textareaRef}
          rows={1}
          value={input}
          maxLength={3000}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="הקלידו שאלה…"
          aria-label="הקלידו שאלה…"
          className={cn("max-h-32 min-h-11 flex-1 resize-none bg-transparent px-2 py-2.5 leading-6 outline-none placeholder:text-muted-foreground", tokens.input)}
        />
        <Button type="submit" size="icon" aria-label="שליחה" disabled={!input.trim() || busy || session.loading} className="h-11 w-11 shrink-0 rounded-lg">
          <Send className="h-4 w-4 -scale-x-100" aria-hidden />
        </Button>
      </div>
    </form>
  );

  if (variant === "sheet") {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex h-[52px] shrink-0 items-center gap-2 border-b ps-5 pe-1">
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
