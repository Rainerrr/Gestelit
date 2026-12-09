import { createServiceSupabase } from "@/lib/supabase/client";
import { NotFoundError } from "@/lib/auth/permissions";

type AuditError = { code?: string | null; message?: string | null } | null;

/**
 * Audit writes must never break an AI answer, but a failed write must not be
 * silent either (O3: ai_usage showed 0 rows on days AI clearly answered).
 * Logs only the table, the Postgres error code and a short message — never
 * the row payload, the prompt or the answer.
 */
export function reportAuditWriteFailure(table: string, error: AuditError) {
  if (!error) return false;
  const message = String(error.message ?? "").slice(0, 160);
  console.error(
    `[ai-audit] insert into ${table} failed: ${error.code ?? "unknown"} ${message}`.trim(),
  );
  return true;
}

export async function createAiSession(params: {
  sessionId?: string | null;
  model: string;
  initialMessage?: string;
  adminIdentity?: string | null;
  metadataRole?: string;
  metadata?: Record<string, unknown>;
}) {
  if (params.sessionId) {
    const { data, error } = await createServiceSupabase()
      .from("ai_chat_sessions")
      .select("id,admin_identity,metadata")
      .eq("id", params.sessionId)
      .maybeSingle();
    if (error) throw new Error("AI_SESSION_READ_FAILED");
    if (
      !data ||
      (data.admin_identity ?? null) !== (params.adminIdentity ?? null) ||
      (params.metadataRole && data.metadata?.accessRole !== params.metadataRole)
    )
      throw new NotFoundError("AI session not found");
    return params.sessionId;
  }

  const supabase = createServiceSupabase();
  const { data, error } = await supabase
    .from("ai_chat_sessions")
    .insert({
      model: params.model,
      admin_identity: params.adminIdentity ?? null,
      metadata: {
        ...params.metadata,
        accessRole: params.metadataRole ?? "admin",
        ...(params.initialMessage?.trim()
          ? {
              title: params.initialMessage
                .trim()
                .replace(/\s+/g, " ")
                .slice(0, 60),
            }
          : {}),
      },
    })
    .select("id")
    .single();

  if (error) throw new Error(`AI_SESSION_CREATE_FAILED: ${error.message}`);
  return String(data.id);
}

export async function getAiConversationHistory(sessionId: string) {
  const { data, error } = await createServiceSupabase()
    .from("ai_chat_messages")
    .select("role,content")
    .eq("session_id", sessionId)
    .in("role", ["user", "assistant"])
    .order("created_at", { ascending: false })
    .limit(8);
  if (error) throw new Error("AI_HISTORY_READ_FAILED");
  return (data ?? []).reverse().map((row) => ({
    role: row.role as "user" | "assistant",
    content: String(row.content).slice(0, 4000),
  }));
}

export async function logAiMessage(params: {
  sessionId: string;
  role: "user" | "assistant" | "system";
  content: string;
  metadata?: Record<string, unknown>;
  /** Merged into ai_chat_sessions.metadata (e.g. { has_table: true } for the history's "עם טבלה" chip). */
  sessionPatch?: Record<string, unknown>;
}) {
  const supabase = createServiceSupabase();
  const { data, error } = await supabase
    .from("ai_chat_messages")
    .insert({
      session_id: params.sessionId,
      role: params.role,
      content: params.content,
      metadata: params.metadata ?? {},
    })
    .select("id")
    .single();

  if (error) throw new Error(`AI_MESSAGE_LOG_FAILED: ${error.message}`);
  let metadata: Record<string, unknown> | undefined;
  if (params.sessionPatch && Object.keys(params.sessionPatch).length) {
    const current = await supabase.from("ai_chat_sessions").select("metadata").eq("id", params.sessionId).maybeSingle();
    if (!current?.error) metadata = { ...((current?.data?.metadata as Record<string, unknown> | null) ?? {}), ...params.sessionPatch };
  }
  const touched = await supabase
    .from("ai_chat_sessions")
    .update({ updated_at: new Date().toISOString(), ...(metadata ? { metadata } : {}) })
    .eq("id", params.sessionId);
  reportAuditWriteFailure("ai_chat_sessions", touched?.error ?? null);
  return String(data.id);
}

export async function logAiToolCall(params: {
  sessionId: string;
  messageId?: string | null;
  toolName: string;
  params: Record<string, unknown>;
  rowCount?: number;
  durationMs?: number;
  errorCode?: string | null;
}) {
  const supabase = createServiceSupabase();
  const result = await supabase.from("ai_tool_calls").insert({
    session_id: params.sessionId,
    message_id: params.messageId ?? null,
    tool_name: params.toolName,
    params: params.params,
    row_count: params.rowCount ?? 0,
    duration_ms: params.durationMs ?? null,
    error_code: params.errorCode ?? null,
  });
  reportAuditWriteFailure("ai_tool_calls", result?.error ?? null);
}

export async function logAiUsage(params: {
  sessionId: string;
  model: string;
  inputTokens?: number;
  outputTokens?: number;
}) {
  const supabase = createServiceSupabase();
  const result = await supabase.from("ai_usage").insert({
    session_id: params.sessionId,
    model: params.model,
    input_tokens: params.inputTokens ?? 0,
    output_tokens: params.outputTokens ?? 0,
  });
  reportAuditWriteFailure("ai_usage", result?.error ?? null);
}

export async function logAiSecurityEvent(params: {
  sessionId?: string | null;
  eventType: string;
  severity?: "info" | "warning" | "blocked";
  details?: Record<string, unknown>;
}) {
  const supabase = createServiceSupabase();
  const result = await supabase.from("ai_security_events").insert({
    session_id: params.sessionId ?? null,
    event_type: params.eventType,
    severity: params.severity ?? "warning",
    details: params.details ?? {},
  });
  reportAuditWriteFailure("ai_security_events", result?.error ?? null);
}
