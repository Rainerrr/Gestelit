"use client";

import type { AssistantAnswer, AssistantConversation, AssistantStreamEvent, AssistantTurn } from "@/components/ai/assistant-types";

/**
 * Client transport for the ✦ dock. POSTs to /api/admin/ai/chat?stream=1 accepting SSE; while the route only answers
 * JSON (before P7 / Q5) the JSON path is used transparently. Errors are thrown as Error(code).
 */

export type ChatRequest = {
  message: string;
  label?: string;
  sessionId?: string;
  context: Record<string, unknown>;
  signal: AbortSignal;
  onEvent?: (event: AssistantStreamEvent) => void;
};

type LegacyResponse = AssistantAnswer & { citations?: Array<{ label: string; source_view: string; synced_at: string | null }> };

const withEvidence = (response: LegacyResponse): AssistantAnswer => ({
  ...response,
  evidence: response.evidence ?? response.citations?.map((item) => ({ label: item.label, source: item.source_view, freshness: item.synced_at })),
});

async function errorCode(response: Response) {
  const payload = (await response.json().catch(() => ({}))) as { error?: string };
  if (response.status === 401) return "UNAUTHORIZED";
  if (response.status === 403) return "FORBIDDEN";
  if (response.status === 413) return "TOO_LONG";
  if (response.status === 429) return "RATE_LIMIT";
  return typeof payload.error === "string" ? payload.error : "REQUEST_FAILED";
}

/** Parse an SSE body: "event: x\ndata: {...}\n\n". */
async function readStream(response: Response, onEvent: (event: AssistantStreamEvent) => void): Promise<AssistantAnswer> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("REQUEST_FAILED");
  const decoder = new TextDecoder();
  let buffer = "";
  let final: AssistantAnswer | null = null;
  const tables: NonNullable<AssistantAnswer["tables"]> = [];
  const charts: NonNullable<AssistantAnswer["charts"]> = [];
  const handle = (block: string) => {
    let type = "message";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) type = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).trim());
    }
    if (!data.length) return;
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(data.join("\n")) as Record<string, unknown>;
    } catch {
      return;
    }
    const kind = (payload.type as string | undefined) ?? type;
    const event = { ...payload, type: kind } as AssistantStreamEvent;
    if (event.type === "table") tables.push(event.artifact);
    if (event.type === "chart") charts.push(event.chart);
    if (event.type === "answer") final = withEvidence((event.answer ?? payload) as LegacyResponse);
    if (event.type === "error") throw new Error(event.error || "REQUEST_FAILED");
    onEvent(event);
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index = buffer.indexOf("\n\n");
    while (index >= 0) {
      handle(buffer.slice(0, index));
      buffer = buffer.slice(index + 2);
      index = buffer.indexOf("\n\n");
    }
  }
  if (buffer.trim()) handle(buffer);
  if (!final) throw new Error("REQUEST_FAILED");
  const answer: AssistantAnswer = final;
  // Tables streamed before the answer stay when the final payload has no tables field (an older server). An empty
  // list is the server's decision (nothing found: no empty table frame, §4.8) and stands.
  if (answer.tables === undefined && tables.length) answer.tables = tables;
  if (answer.charts === undefined && charts.length) answer.charts = charts;
  return answer;
}

export async function sendChat({ message, label, sessionId, context, signal, onEvent }: ChatRequest): Promise<AssistantAnswer> {
  const response = await fetch("/api/admin/ai/chat?stream=1", {
    method: "POST",
    credentials: "include",
    signal,
    headers: { "Content-Type": "application/json", Accept: "text/event-stream, application/json" },
    body: JSON.stringify({ message, label, sessionId, context }),
  });
  if (!response.ok) throw new Error(await errorCode(response));
  if ((response.headers.get("content-type") ?? "").includes("text/event-stream")) return readStream(response, onEvent ?? (() => undefined));
  return withEvidence((await response.json()) as LegacyResponse);
}

export type HistoryRow = { id: string; label: string; screen?: string | null; startedAt?: string | null; hasTable?: boolean; tableUrl?: string | null };
export type HistoryPage = { rows: HistoryRow[]; next: string | null };

/** One page of the history (30 conversations, newest first); `before` = the previous page's `next`. */
export async function loadHistoryPage(before?: string | null, signal?: AbortSignal): Promise<HistoryPage> {
  const url = before ? `/api/admin/ai/sessions?before=${encodeURIComponent(before)}` : "/api/admin/ai/sessions";
  const response = await fetch(url, { credentials: "include", signal, cache: "no-store" });
  if (!response.ok) throw new Error(await errorCode(response));
  const data = (await response.json()) as {
    sessions?: Array<{ id: string; started_at: string; table_url?: string | null; metadata?: { title?: string; context?: { routeLabel?: string; screen?: string } ; has_table?: boolean } }>;
    next?: string | null;
  };
  return {
    rows: (data.sessions ?? []).map((session) => ({
      id: session.id,
      label: session.metadata?.title ?? "שיחה",
      screen: session.metadata?.context?.screen ?? session.metadata?.context?.routeLabel ?? null,
      startedAt: session.started_at,
      hasTable: Boolean(session.metadata?.has_table),
      tableUrl: typeof session.table_url === "string" ? session.table_url : null,
    })),
    next: typeof data.next === "string" ? data.next : null,
  };
}

export async function loadHistory(signal?: AbortSignal): Promise<HistoryRow[]> {
  return (await loadHistoryPage(null, signal)).rows;
}

export async function loadConversation(id: string, signal?: AbortSignal): Promise<AssistantConversation> {
  const response = await fetch(`/api/admin/ai/sessions/${encodeURIComponent(id)}`, { credentials: "include", signal, cache: "no-store" });
  if (!response.ok) throw new Error(await errorCode(response));
  const data = (await response.json()) as {
    session: { metadata?: { title?: string } };
    messages?: Array<{ role: string; content: string; metadata?: (AssistantAnswer & { label?: string }) | null }>;
  };
  const messages: AssistantTurn[] = (data.messages ?? []).flatMap((turn): AssistantTurn[] =>
    turn.role === "user"
      ? [{ role: "user" as const, content: turn.content, label: turn.metadata?.label }]
      : turn.role === "assistant"
        ? [{ role: "assistant" as const, content: turn.content, answer: { ...(turn.metadata ?? {}), answer: turn.content } }]
        : [],
  );
  return { id, sessionId: id, label: data.session.metadata?.title ?? messages[0]?.label ?? messages[0]?.content.slice(0, 45) ?? "שיחה", messages };
}

export type SavedQuestion = { id: string; label: string; prompt: string };

export async function loadSavedQuestions(signal?: AbortSignal): Promise<SavedQuestion[]> {
  const response = await fetch("/api/admin/ai/saved-questions", { credentials: "include", signal, cache: "no-store" });
  if (!response.ok) throw new Error(await errorCode(response));
  const data = (await response.json()) as { questions?: Array<Record<string, unknown>> } & Record<string, unknown>;
  const list = (data.questions ?? (Array.isArray(data.items) ? data.items : [])) as Array<Record<string, unknown>>;
  return list.flatMap((row) => {
    const prompt = typeof row.prompt_he === "string" ? row.prompt_he : typeof row.prompt === "string" ? row.prompt : null;
    if (!prompt) return [];
    const label = typeof row.title_he === "string" ? row.title_he : typeof row.label === "string" ? row.label : prompt;
    return [{ id: String(row.id ?? prompt), label, prompt }];
  });
}

/** Hebrew copy for failures (spec §4.8; replaces safeError). */
export function failureCopy(code: string): string {
  if (/CHAT_TIMEOUT/.test(code)) return "לא הספקתי לסיים. הטבלה שכבר נבנתה נשמרה למעלה.";
  if (/CHAT_CANCELLED/.test(code)) return "הבדיקה הופסקה.";
  if (/UNAUTHORIZED|401/.test(code)) return "ההרשאה הסתיימה. התחברו מחדש כדי להמשיך.";
  if (/FORBIDDEN|403/.test(code)) return "אין לי גישה לנתונים האלה בתפקיד שלך.";
  if (/RATE_LIMIT|429/.test(code)) return "נשלחו כמה שאלות ברצף. המתינו רגע ונסו שוב.";
  if (/REQUEST_BLOCKED/.test(code)) return "אפשר לנתח נתונים ולהכין טיוטות. בקשה לשינוי נתונים אינה זמינה.";
  if (/TOO_LONG|413/.test(code)) return "השאלה ארוכה מדי. קצרו אותה ונסו שוב.";
  return "לא הצלחתי להשלים את הבדיקה. השיחה נשמרה כאן.";
}
