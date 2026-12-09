/**
 * Owner-scoped saved questions and reports (admin spec §4.9, decision Q6) live in ai_saved_questions. The table has
 * no owner column (migrations are frozen for this release), so ownership is encoded in `domain`:
 *   "user:{ownerId}"                    a saved question (re-asked through the model);
 *   "user:{ownerId}:table:{tableId}"    a saved report: an AI table spec the owner holds, re-run without the model.
 * Seed questions keep their plain domains ("purchasing", "finance", …). Client-safe.
 */
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const OWNED = new RegExp(`^user:(${UUID})(?::table:(${UUID}))?$`, "i");

export const SAVED_NAME_MAX = 80;
export const SAVED_PROMPT_MAX = 1000;

export function ownedDomain(ownerId: string, tableId: string | null = null) {
  return tableId ? `user:${ownerId}:table:${tableId}` : `user:${ownerId}`;
}

export function parseOwnedDomain(domain: unknown): { ownerId: string; tableId: string | null } | null {
  const match = typeof domain === "string" ? OWNED.exec(domain) : null;
  return match ? { ownerId: match[1], tableId: match[2] ?? null } : null;
}
