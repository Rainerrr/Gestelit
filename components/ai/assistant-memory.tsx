"use client";

import { MemoryList } from "@/app/account/memory/_components/memory-list";

/**
 * ✦ dock › זיכרון (admin spec §4.9): the flat list ("{text} · נשמר 9.12.2026 · [עריכה] [מחיקה]"), grouped
 * עליי · העדפות טבלה · מונחים, with a link to the full page /account/memory. Same store and routes as the page.
 */
export type AssistantMemoryProps = {
  /** Close the dock when navigating to the full page. */
  onNavigate?: () => void;
};

export function AssistantMemory({ onNavigate }: AssistantMemoryProps) {
  return (
    <div className="py-3">
      <p className="px-3 pb-2 text-[13px] text-muted-foreground">מה שביקשתם מהעוזר לזכור. {'אפשר לבקש בשיחה: "תזכור ש…".'}</p>
      {/* The whole list, grouped עליי · העדפות טבלה · מונחים (§4.9), as on the full page. */}
      <MemoryList onNavigate={onNavigate} />
    </div>
  );
}
