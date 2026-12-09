import { createHash } from "node:crypto";
import { createServiceSupabase } from "@/lib/supabase/client";

/**
 * ai_table_exports: the closed spec behind an AI table artifact. The download route loads it for the signed-in
 * owner only, checks the stored hash and re-runs the spec. Ids from the browser are never trusted alone.
 *
 * The `kind` column is the DOWNLOAD CHANNEL, not the table kind (its CHECK constraint allows only these two and
 * migrations are frozen for this release):
 *  - "purchase_table": the admin/purchasing channel (/api/admin/ai/tables/[id]). Holds the legacy purchase spec
 *    (v 1) and every registry table (v 2, `{ v: 2, table: TableKind, … }`, lib/ai/tables/registry.ts).
 *  - "sales_activity": the sales channel (/api/sales/ai/tables/[id]).
 *
 * Links do not expire for their owner (admin spec §4.6): rows are written with the longest life the table's
 * CHECK allows (7 days) only to satisfy it, and loading ignores `expires_at`; owner and hash checks stay.
 */
export type AiTableExportKind = "purchase_table" | "sales_activity";
/** Satisfies the table's CHECK (expires_at ≤ created_at + 7 days); never enforced on read. */
const STORED_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;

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
}): Promise<{ id: string }> {
  if (!isTableExportId(params.ownerUserId)) throw new Error("AI_TABLE_OWNER_INVALID");
  const now = params.now ?? new Date();
  const hash = specHash(params.kind, params.spec);
  const supabase = createServiceSupabase();
  // Same owner + same spec reuses the row (a repeated question, a retry): one link per table.
  const existing = await supabase
    .from("ai_table_exports")
    .select("id")
    .eq("owner_user_id", params.ownerUserId)
    .eq("kind", params.kind)
    .eq("spec_hash", hash)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!existing.error && existing.data?.id) return { id: String(existing.data.id) };
  const { data, error } = await supabase
    .from("ai_table_exports")
    .insert({
      owner_user_id: params.ownerUserId,
      kind: params.kind,
      spec: params.spec,
      spec_hash: hash,
      created_at: now.toISOString(),
      expires_at: new Date(now.getTime() + STORED_EXPIRY_MS).toISOString(),
    })
    .select("id")
    .single();
  if (error || !data?.id) throw new Error("AI_TABLE_SAVE_FAILED");
  return { id: String(data.id) };
}

export type LoadedTableExport =
  | { status: "ok"; id: string; kind: AiTableExportKind; spec: Record<string, unknown>; createdAt: string | null }
  | { status: "not_found" };

export async function loadTableExport(params: {
  id: string;
  ownerUserId: string;
  kind?: AiTableExportKind;
}): Promise<LoadedTableExport> {
  if (!isTableExportId(params.id) || !isTableExportId(params.ownerUserId)) return { status: "not_found" };
  const { data, error } = await createServiceSupabase()
    .from("ai_table_exports")
    .select("id,owner_user_id,kind,spec,spec_hash,created_at")
    .eq("id", params.id)
    .eq("owner_user_id", params.ownerUserId)
    .maybeSingle();
  if (error) throw new Error("AI_TABLE_READ_FAILED");
  if (!data || data.owner_user_id !== params.ownerUserId) return { status: "not_found" };
  const kind = data.kind as AiTableExportKind;
  if (params.kind && kind !== params.kind) return { status: "not_found" };
  if (!data.spec || typeof data.spec !== "object" || specHash(kind, data.spec) !== data.spec_hash) return { status: "not_found" };
  return {
    status: "ok",
    id: String(data.id),
    kind,
    spec: data.spec as Record<string, unknown>,
    createdAt: typeof data.created_at === "string" ? data.created_at : null,
  };
}
