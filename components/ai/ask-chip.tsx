"use client";

import { usePortal } from "@/contexts/PortalContext";
import { canUseAiTool, type PortalRole } from "@/lib/auth/portal-policy";
import { cn } from "@/lib/utils";
import { kit, tokens } from "@/components/kit/tokens";
import { useAssistantDock } from "@/components/ai/assistant-dock";

/**
 * Inline ✦ chip (admin spec §4.2): ghost, h-8, dashed primary border, "✦ label". Sends {label, prompt}; the thread
 * shows the label (A7). Hidden when the viewer's role is not in `roles` or the role's tool set lacks `requires` (A6).
 * `prefill` opens the dock with the composer prefilled instead of sending ("✦ טבלה אחרת…").
 * `variant="nudge"`: the muted header nudge line ("✦ 3 עבודות באיחור… ›"), not a bordered chip.
 */
export function AskChip({ label, prompt, prefill, requires, roles, scope, variant = "chip", className }: {
  label: string;
  /** Sent to the model. Omit with `prefill`. */
  prompt?: string;
  /** Composer text instead of sending ("טבלה של … לפי …"). */
  prefill?: string;
  /** Tool name the answer needs (A6). */
  requires?: string;
  roles?: PortalRole[];
  /** Extra context for the ask (entity ids etc.), merged into the screen context. */
  scope?: Record<string, unknown>;
  variant?: "chip" | "nudge";
  className?: string;
}) {
  const { user } = usePortal();
  const dock = useAssistantDock();
  const role = user?.portal_role;
  if (!role) return null;
  if (roles && !roles.includes(role)) return null;
  if (requires && !canUseAiTool(role, requires)) return null;

  const handleClick = () => {
    if (prefill !== undefined) dock.open({ prefill });
    else dock.ask({ prompt: prompt ?? label, label }, scope);
  };

  if (variant === "nudge") {
    return (
      <button type="button" onClick={handleClick} className={cn("inline-flex min-h-8 items-center gap-1.5 rounded text-start text-[13px] text-muted-foreground hover:text-foreground", tokens.focusRing, className)}>
        <span aria-hidden className="text-primary">✦</span>
        <span>{label}</span>
      </button>
    );
  }

  return (
    <button type="button" onClick={handleClick} className={cn(kit.askChip, tokens.focusRing, className)}>
      <span aria-hidden className="text-primary">✦</span>
      <span className="truncate">{label}</span>
    </button>
  );
}
