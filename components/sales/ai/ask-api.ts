import type { TodayCalls } from "@/lib/sales/call-queue";
import type { AiTableArtifact } from "@/lib/ai/tables/types";
import type { AiChartArtifact } from "@/lib/ai/charts/types";
import { ASK_LIMIT_MS } from "@/components/ai/ask-progress";
import { salesFetch, SalesApiError } from "@/lib/sales/fetcher";
import type { AskScope } from "./ai-suggestions";

/**
 * Package-local adapter over POST /api/sales/ai/chat (the logic of the old sales-assistant-workspace).
 * The chat endpoint belongs to the AI workstream; this only shapes the request and the answer for the panel.
 */

export type AskAnswer = {
  quoteRefs?: string[];
  answer: string;
  confidence?: "exact" | "inferred" | "missing_data" | string;
  suggestedNextAction?: string | null;
  suggestedQuestions?: string[];
  couldNotVerify?: string[];
  tables?: AiTableArtifact[];
  todayCalls?: TodayCalls;
  /** Charts the answer drew (render_chart), each with its Excel download. */
  charts?: AiChartArtifact[];
  /** The server's own headline for a table answer (e.g. the inactive customers count), shown before the table. */
  headline?: string | null;
  scope?: AskScope;
  dateFrom?: string | null;
  dateTo?: string | null;
  sessionId?: string;
};

export type AskRequest = {
  message: string;
  history: { role: "user" | "assistant"; content: string }[];
  sessionId?: string | null;
  scope: AskScope;
  /** client_ref when asked from a customer page. */
  client?: string | null;
  pathname?: string | null;
};

/** "blocked" = a write/unsafe request the server refuses (400 SALES_AI_REQUEST_BLOCKED). */
export type AskErrorKind = "blocked" | "rate" | "denied" | "failed" | "cancelled";

export function askErrorKind(error: unknown): AskErrorKind {
  if (error instanceof SalesApiError) {
    if (error.code === "SALES_AI_REQUEST_BLOCKED") return "blocked";
    if (error.status === 401 || error.status === 403) return "denied";
    if (error.status === 429) return "rate";
  }
  return "failed";
}

/** The same 180 s client limit as the admin dock (admin spec A9; was 75 s). */
const TIMEOUT_MS = ASK_LIMIT_MS;

export async function askData(request: AskRequest, signal?: AbortSignal): Promise<AskAnswer> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  return salesFetch<AskAnswer>("/api/sales/ai/chat", {
    method: "POST",
    signal: combined,
    json: {
      message: request.message,
      history: request.history.slice(-8),
      ...(request.sessionId ? { sessionId: request.sessionId } : {}),
      scope: request.scope,
      context: {
        pathname: request.pathname ?? "/sales/ai",
        screen: "שאלו את הנתונים",
        selectedEntity: request.client ? { clientRef: request.client.slice(0, 200) } : null,
        filters: { scope: request.scope },
      },
    },
  });
}
