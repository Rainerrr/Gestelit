"use client";

import { useAssistantScreenContext } from "@/components/ai/use-assistant-screen-context";

/**
 * Legacy screen context for pages not yet migrated to PageHeader `screen` (admin spec §4.3). No UI: the one ✦ dock
 * lives in the portal AppShell. `routeLabel()` / `suggestedPrompts()` are gone; chips come from
 * lib/ai/screen-registry.ts and labels from lib/nav/app-nav.ts.
 */
export type AdminAiScreenContext = {
  screen?: string;
  activeTab?: string;
  search?: string | null;
  selectedEntity?: Record<string, unknown> | null;
  visibleSummary?: string | null;
};

export function AdminAiAssistant({ context }: { context?: AdminAiScreenContext }) {
  useAssistantScreenContext({ ...(context ?? {}) });
  return null;
}
