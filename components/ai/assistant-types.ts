import type { AiTableArtifact } from "@/lib/ai/tables/types";
import type { AiChartArtifact } from "@/lib/ai/charts/types";
import type { NavKey } from "@/lib/nav/app-nav";

/**
 * The ✦ שאלו answer contract (admin spec §4.5), mirrored from lib/ai/chat-orchestrator.ts (P7).
 * The new fields are optional: until P7 lands the server returns the legacy shape (`answer` markdown,
 * `suggestedQuestions`, …) and assistant-answer.tsx falls back to it.
 */

export type AnswerAction =
  | { kind: "open"; entity: "job" | "customer" | "supplier" | "invoice"; id: string; label: string }
  | { kind: "filter_page"; screen: NavKey; params: Record<string, string>; label: string }
  | { kind: "save_report"; tableId: string }
  /** Inline "ביטול" of a memory write: restore the page body, or delete a page the turn created. */
  | { kind: "memory_undo"; pageId: string; previousBody: string | null; created: boolean };

export type AssistantAnswer = {
  /** Legacy markdown body (always present; the full text when the new fields are absent). */
  answer: string;
  /** ≤140 chars: the answer itself. */
  headline?: string;
  /** ≤3 points not visible in the table. */
  notes?: string[];
  /** At most one caveat line, only when it changes the decision. */
  caveat?: string | null;
  /** "רכש · למינציה · 1.1–9.12.2026": becomes the dock header context. */
  scope?: { label: string };
  /** ≤3 follow-up chips. */
  followups?: string[];
  actions?: AnswerAction[];
  sessionId?: string;
  confidence?: string;
  freshness?: string | null;
  sources?: string[];
  evidence?: Array<{ label: string; source?: string; freshness?: string | null }>;
  /** Legacy, not rendered as a box any more (A8). */
  suggestedNextAction?: string | null;
  /** Legacy follow-ups (used when `followups` is absent). */
  suggestedQuestions?: string[];
  /** Legacy, not rendered (A8). */
  couldNotVerify?: string[];
  /** Tables built from the database this turn, each with an Excel download. Rendered before the prose (A3). */
  tables?: AiTableArtifact[];
  /** Charts drawn this turn (render_chart), each with an Excel download of its data. Rendered first. */
  charts?: AiChartArtifact[];
};

export type StageLine = { tool: string; label: string; rows?: number | null; done?: boolean; failed?: boolean };

export type AssistantTurn = {
  role: "user" | "assistant";
  /** What was sent (the prompt). */
  content: string;
  /** What the thread shows for a user turn (a chip's label, A7). */
  label?: string;
  answer?: AssistantAnswer;
  stages?: StageLine[];
  /** When a live answer arrived (ms): it fades in once. Absent for history. */
  at?: number;
};

export type AssistantConversation = { id: string; label: string; sessionId?: string; screen?: string; messages: AssistantTurn[] };

/** One ask: a typed question, or a chip {label, prompt}. */
export type AskInput = { prompt: string; label?: string };

/** SSE events of POST /api/admin/ai/chat?stream=1 (decision Q5, server side by P7). */
export type AssistantStreamEvent =
  | { type: "stage"; tool: string; label: string }
  | { type: "stage_done"; tool: string; rows?: number | null }
  | { type: "stage_failed"; tool: string; label?: string }
  | { type: "table"; artifact: AiTableArtifact; tables?: AiTableArtifact[] }
  | { type: "chart"; chart: AiChartArtifact; charts?: AiChartArtifact[] }
  | { type: "answer"; answer: AssistantAnswer }
  | { type: "error"; error: string };
