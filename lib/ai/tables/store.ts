import { createHash } from "node:crypto";
import { createServiceSupabase } from "@/lib/supabase/client";

/**
 * ai_table_exports: the closed spec behind an AI table artifact. The download
 * route loads it for the signed-in owner only, refuses expired rows, checks the
 * stored hash and re-runs the spec. Ids from the browser are never trusted alone.
 */
export type AiTableExportKind = "purchase_table" | "sales_activity";
export const AI_TABLE_EXPORT_TTL_MS = 24 * 60 * 60 * 1000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isTableExportId(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

/** JSON with sorted object keys, so equal specs always hash the same. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value as Record<string, unknown>)
      .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`)
      .join(",")}}`;
  return JSON.stringify(value ?? null);
}

export function specHash(kind: AiTableExportKind, spec: unknown) {
  return createHash("sha256").update(`${kind}:${canonicalJson(spec)}`).digest("hex");
}

export async function saveTableExport(params: {
  ownerUserId: string;
  kind: AiTableExportKind;
  spec: Record<string, unknown>;
  now?: Date;
}): Promise<{ id: string; expiresAt: string }> {
  if (!isTableExportId(params.ownerUserId)) throw new Error("AI_TABLE_OWNER_INVALID");
  const now = params.now ?? new Date();
  const hash = specHash(params.kind, params.spec);
  const supabase = createServiceSupabase();
  // Same owner + same spec within its lifetime reuses the row (a repeated question, a retry).
  const existing = await supabase
    .from("ai_table_exports")
    .select("id,expires_at")
    .eq("owner_user_id", params.ownerUserId)
    .eq("kind", params.kind)
    .eq("spec_hash", hash)
    .gt("expires_at", new Date(now.getTime() + 60 * 60 * 1000).toISOString())
    .order("expires_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!existing.error && existing.data?.id)
    return { id: String(existing.data.id), expiresAt: String(existing.data.expires_at) };
  const expiresAt = new Date(now.getTime() + AI_TABLE_EXPORT_TTL_MS).toISOString();
  const { data, error } = await supabase
    .from("ai_table_exports")
    .insert({
      owner_user_id: params.ownerUserId,
      kind: params.kind,
      spec: params.spec,
      spec_hash: hash,
      created_at: now.toISOString(),
      expires_at: expiresAt,
    })
    .select("id,expires_at")
    .single();
  if (error || !data?.id) throw new Error("AI_TABLE_SAVE_FAILED");
  return { id: String(data.id), expiresAt: String(data.expires_at ?? expiresAt) };
}

export type LoadedTableExport =
  | { status: "ok"; id: string; kind: AiTableExportKind; spec: Record<string, unknown>; expiresAt: string }
  | { status: "not_found" | "expired" };

export async function loadTableExport(params: {
  id: string;
  ownerUserId: string;
  kind?: AiTableExportKind;
  now?: Date;
}): Promise<LoadedTableExport> {
  if (!isTableExportId(params.id) || !isTableExportId(params.ownerUserId)) return { status: "not_found" };
  const { data, error } = await createServiceSupabase()
    .from("ai_table_exports")
    .select("id,owner_user_id,kind,spec,spec_hash,expires_at")
    .eq("id", params.id)
    .eq("owner_user_id", params.ownerUserId)
    .maybeSingle();
  if (error) throw new Error("AI_TABLE_READ_FAILED");
  if (!data || data.owner_user_id !== params.ownerUserId) return { status: "not_found" };
  const kind = data.kind as AiTableExportKind;
  if (params.kind && kind !== params.kind) return { status: "not_found" };
  if (!data.spec || typeof data.spec !== "object" || specHash(kind, data.spec) !== data.spec_hash) return { status: "not_found" };
  if (!(Date.parse(String(data.expires_at)) > (params.now ?? new Date()).getTime())) return { status: "expired" };
  return { status: "ok", id: String(data.id), kind, spec: data.spec as Record<string, unknown>, expiresAt: String(data.expires_at) };
}
