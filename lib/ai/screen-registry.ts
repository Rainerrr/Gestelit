/**
 * ✦ chips per screen (admin spec §4.4). F0 STUB with the final signatures: P7 fills the per-screen content
 * (the table in §4.4) and the stage labels (§4.8). Rules the implementation must keep:
 *  - chips are computed in code from ScreenContext.counts / filters, never by an LLM call (A5);
 *  - `{n}` comes from counts; a chip whose count is 0 is hidden;
 *  - a chip whose `requires` tool is not in the role's tool set is hidden (A6, lib/auth/portal-policy canUseAiTool);
 *  - at most 3 live chips + 1 export chip ("⤓" = a non-AI export of the page table, `kind: "export"`);
 *  - no fallback "סכם לי מה כדאי לבדוק במסך הזה".
 * Client-safe: no server imports.
 */

import type { NavKey } from "@/lib/nav/app-nav";
import type { PortalRole } from "@/lib/auth/portal-policy";

export type ScreenChip = {
  id: string;
  /** What the chip and the user turn show ("חריגות כספיות · הערכה"), A7. */
  label: string;
  /** What is sent to the model. Empty for export chips. */
  prompt: string;
  kind?: "ask" | "export";
  /** The tool the answer needs (A6). */
  requires?: string;
  roles?: PortalRole[];
};

export type ScreenChipContext = {
  role: PortalRole;
  counts: Record<string, number>;
  filters: Record<string, string>;
  /** The page search text, when the page has one (e.g. רכש "q"). */
  q?: string | null;
};

/** Chips for the dock's empty state and the global-search "במסך הזה" group. STUB: returns []. */
export function chipsForScreen(screen: NavKey | null, context: ScreenChipContext): ScreenChip[] {
  void screen;
  void context;
  return [];
}

/** "כאן אפשר לבקש: {cap1} · {cap2} · {cap3}" for the first open on a screen. STUB: null. */
export function discoveryLine(screen: NavKey | null, role: PortalRole): string | null {
  void screen;
  void role;
  return null;
}

/** Stage label for a tool name ("get_open_debts" → "קורא חשבוניות פתוחות"). STUB: a neutral label. */
export function stageLabel(tool: string): string {
  void tool;
  return "קורא נתונים";
}
