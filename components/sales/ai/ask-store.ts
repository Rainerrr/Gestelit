"use client";

import { useSyncExternalStore } from "react";
import { isAbortError } from "@/lib/sales/fetcher";
import { searchCustomers } from "@/lib/sales/data/search";
import { activityLinkFor, isActivityTable, pickCustomer, tableCustomer, type AskScope } from "./ai-suggestions";
import { askData, askErrorKind, type AskAnswer, type AskErrorKind } from "./ask-api";

/**
 * One conversation per tab, shared by the desktop AskSheet and the /sales/ai page. It lives outside React so an
 * answer that arrives after the sheet closed is still there when it reopens, and so a remount never re-sends.
 */

export type AskTurn = {
  id: string;
  role: "user" | "assistant";
  content: string;
  /** Assistant turns: the question answered, the full answer and the "פתיחה בטבלה" link once resolved. */
  question?: string;
  answer?: AskAnswer;
  /** When a live answer arrived (ms): it fades in once. */
  at?: number;
  link?: string | null;
  /** User turns: why this question got no answer. Each failed question keeps its own error line. */
  failure?: AskErrorKind;
  context?: AskContext;
};

export type AskState = {
  userId: string | null;
  turns: AskTurn[];
  sessionId: string | null;
  /** Question in flight. */
  pending: string | null;
  /** When the question in flight was sent (the elapsed timer, A9). */
  pendingAt: number | null;
};

const EMPTY: AskState = { userId: null, turns: [], sessionId: null, pending: null, pendingAt: null };

let state: AskState = EMPTY;
let controller: AbortController | null = null;
let counter = 0;
const listeners = new Set<() => void>();

const nextId = () => `t${Date.now().toString(36)}${(counter += 1)}`;

function update(patch: Partial<AskState> | ((current: AskState) => Partial<AskState>)) {
  state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useAskState(): AskState {
  return useSyncExternalStore(subscribe, () => state, () => EMPTY);
}

/** A different signed-in user never sees the previous conversation. */
export function claimAskConversation(userId: string) {
  if (state.userId === userId) return;
  controller?.abort();
  controller = null;
  update({ ...EMPTY, userId });
}

export type AskContext = {
  scope: AskScope;
  isManager: boolean;
  /** client_ref of the page the question was asked from. */
  client?: string | null;
  pathname?: string | null;
};

async function resolveLink(turnId: string, question: string, answer: AskAnswer, context: AskContext) {
  const table = answer.tables?.find(isActivityTable);
  if (!table) return;
  const { name, ambiguous } = tableCustomer(table);
  if (ambiguous) return;
  let clientRef: string | null = null;
  if (name) {
    try {
      const result = await searchCustomers(name, { limit: 10 });
      clientRef = pickCustomer(name, [...result.mine, ...result.others])?.client_ref ?? null;
    } catch {
      clientRef = null;
    }
    // A customer we cannot pin down would open the table unfiltered, with other counts: no link.
    if (!clientRef) return;
  } else if (context.client) {
    clientRef = context.client;
  }
  const link = activityLinkFor({
    question,
    scope: answer.scope ?? context.scope,
    isManager: context.isManager,
    clientRef,
    dateFrom: answer.dateFrom,
    dateTo: answer.dateTo,
    table,
  });
  update((current) => ({ turns: current.turns.map((turn) => (turn.id === turnId ? { ...turn, link } : turn)) }));
}

/** Sends a question as a new user turn. One request at a time. */
export async function sendAskQuestion(raw: string, context: AskContext) {
  const question = raw.trim();
  if (!question || controller) return;
  // Failed questions stay on screen with their error, but the model never sees them as unanswered history.
  const history = state.turns.filter((turn) => !turn.failure).map(({ role, content }) => ({ role, content }));
  const userTurnId = nextId();
  update((current) => ({ turns: [...current.turns, { id: userTurnId, role: "user", content: question, context }], pending: question, pendingAt: Date.now() }));

  const own = new AbortController();
  controller = own;
  const ownerAtStart = state.userId;
  try {
    const answer = await askData({ message: question, history, sessionId: state.sessionId, scope: context.scope, client: context.client, pathname: context.pathname }, own.signal);
    if (own.signal.aborted || state.userId !== ownerAtStart) return;
    if (!answer.answer?.trim() && !answer.headline && !answer.tables?.length && !answer.charts?.length) throw new Error("Empty answer");
    const turnId = nextId();
    update((current) => ({
      turns: [...current.turns, { id: turnId, role: "assistant", content: answer.answer ?? "", question, answer, link: null, at: Date.now() }],
      sessionId: answer.sessionId ?? current.sessionId,
    }));
    void resolveLink(turnId, question, answer, context);
  } catch (error) {
    if (own.signal.aborted || state.userId !== ownerAtStart) return;
    // A timeout surfaces as an abort we did not ask for.
    const failure = isAbortError(error) ? "failed" : askErrorKind(error);
    update((current) => ({ turns: current.turns.map((turn) => (turn.id === userTurnId ? { ...turn, failure } : turn)) }));
  } finally {
    if (controller === own) {
      controller = null;
      update({ pending: null, pendingAt: null });
    }
  }
}

/** Stop only this local request. Late replies cannot replace a newer turn. */
export function cancelAskQuestion() {
  if (!controller) return;
  controller.abort();
  controller = null;
  update((current) => ({
    turns: current.turns.map((turn, index) => index === current.turns.length - 1 && turn.role === "user"
      ? { ...turn, failure: "cancelled" as const } : turn),
    pending: null,
    pendingAt: null,
  }));
}

/** "נסה שוב" under a failed question: the failed turn leaves the thread and the question is sent again at the end. */
export async function retryAskQuestion(turnId: string, context: AskContext) {
  if (controller) return;
  const turn = state.turns.find((item) => item.id === turnId && item.role === "user" && item.failure);
  if (!turn) return;
  update((current) => ({ turns: current.turns.filter((item) => item.id !== turnId) }));
  await sendAskQuestion(turn.content, turn.context ?? context);
}
