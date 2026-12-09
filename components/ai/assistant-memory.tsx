"use client";

import Link from "next/link";

/**
 * ✦ dock › זיכרון. F0 STUB with the final props; P7 builds the flat list of §4.9 ("{text} · נשמר 9.12.2026 ·
 * [עריכה] [מחיקה]", grouped עליי · העדפות טבלה · מונחים) on the unchanged lib/ai/memory store.
 */
export type AssistantMemoryProps = {
  /** Close the dock when navigating to the full page. */
  onNavigate?: () => void;
};

export function AssistantMemory({ onNavigate }: AssistantMemoryProps) {
  return (
    <div className="space-y-2 px-4 py-4 text-[13px]">
      <p className="text-muted-foreground">מה שביקשתם מהעוזר לזכור: העדפות, ברירות מחדל ומונחים.</p>
      <Link href="/account/memory" onClick={onNavigate} className="text-primary hover:underline">מה העוזר זוכר ›</Link>
    </div>
  );
}
