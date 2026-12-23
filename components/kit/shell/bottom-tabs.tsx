"use client";

import { PressIcon, PressMark } from "@/components/kit/press-icons";

import Link from "next/link";
import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import type { BottomTab as SalesBottomTab } from "@/components/kit/shell/sales/sales-nav";
import { badgeCount } from "@/lib/format/display";
import { tokens } from "@/components/kit/tokens";

/**
 * Phone bottom tabs (64px + safe area, sales spec §2.1, admin spec §2.2), right → left; 5 slots with a raised
 * centre. Sales: the centre ⊕ דיווח (tab key "report", `onReport`). Portal: the centre ✦ שאלו (a tab with
 * `centre: true` and `onSelect`), then התראות and עוד (`onSelect` opens the grouped sheet). No hamburger anywhere.
 */
export type BottomTab = Omit<SalesBottomTab, "key"> & {
  key: string;
  /** The raised centre slot. */
  centre?: boolean;
  /** A button instead of a link (✦, עוד). */
  onSelect?: () => void;
  badgeTone?: "late" | "neutral";
  /** Glyph for the centre slot ("✦"). */
  glyph?: string;
};

export function BottomTabs({ tabs, activeKey, onReport, reportContext, canReport = true, ariaLabel = "ניווט מכירות" }: {
  tabs: BottomTab[];
  activeKey: string | null;
  onReport?: () => void;
  /** Customer name when the ⊕ is pre-filled. */
  reportContext?: string | null;
  canReport?: boolean;
  ariaLabel?: string;
}) {
  return (
    <nav
      aria-label={ariaLabel}
      className="fixed inset-x-0 bottom-0 z-40 border-t bg-card shadow-[0_-8px_22px_-12px_#16112d26] pb-[env(safe-area-inset-bottom)] backdrop-blur"
    >
      <ul className={cn("mx-auto grid h-16 max-w-lg", tabs.length === 4 ? "grid-cols-4" : "grid-cols-5")}>
        {tabs.map((tab) => {
          if (tab.centre) {
            return (
              <li key={tab.key} className="flex items-start justify-center">
                <button
                  type="button"
                  onClick={tab.onSelect}
                  aria-label={tab.badge ? `${tab.label} · יש הצעה למסך הזה` : tab.label}
                  className={cn("-mt-1.5 flex flex-col items-center gap-0.5 rounded-full", tokens.focusRing)}
                >
                  <span className="relative flex h-12 w-12 items-center justify-center rounded-[17px] bg-primary-fill text-primary-fill-foreground shadow-float ring-4 ring-card">
                    {tab.key === "ask" ? <PressMark aria-hidden className="h-7 w-7" /> : <span aria-hidden>{tab.glyph}</span>}
                    {/* A proactive suggestion for this page (✦ שאלו): one quiet dot, never a number. */}
                    {tab.badge ? <span aria-hidden data-suggestion-dot className="absolute end-1 top-1 h-2.5 w-2.5 rounded-full bg-[#ffb078] ring-2 ring-card" /> : null}
                  </span>
                  <span className="text-[13px] font-medium text-primary">{tab.label}</span>
                </button>
              </li>
            );
          }
          if (tab.key === "report") {
            return (
              <li key="report" className="flex items-start justify-center">
                {canReport ? (
                  <button
                    type="button"
                    onClick={() => onReport?.()}
                    aria-label={reportContext ? `דיווח על ${reportContext}` : "דיווח מהיר"}
                    className={cn("-mt-1.5 flex flex-col items-center gap-0.5", tokens.focusRing, "rounded-full")}
                  >
                    <span className="flex h-12 w-12 items-center justify-center rounded-[17px] bg-primary-fill text-primary-fill-foreground shadow-float ring-4 ring-background">
                      <Plus className="h-7 w-7" aria-hidden />
                    </span>
                    <span className="text-[13px] font-medium text-primary">{tab.label}</span>
                  </button>
                ) : null}
              </li>
            );
          }
          const active = tab.key === activeKey;
          const Icon = tab.icon;
          if (tab.onSelect) {
            return (
              <li key={tab.key}>
                <button type="button" onClick={tab.onSelect} className={cn("relative flex h-16 w-full flex-col items-center justify-center gap-1 text-[13px] font-medium text-muted-foreground", tokens.focusRing)}>
                  {tab.key === "ask" ? <PressMark className="text-primary" /> : tab.key === "today" ? <PressIcon name="home" /> : tab.key === "jobs" ? <PressIcon name="toRelease" /> : tab.key === "clients" ? <PressIcon name="team" /> : Icon ? <Icon className="h-5 w-5" aria-hidden /> : null}
                  <span>{tab.label}</span>
                  {tab.badge ? (
                    <span className={cn("absolute top-2 ms-6 min-w-4 rounded-full px-1 text-center text-[10px] font-semibold leading-4", tab.badgeTone === "late" ? "bg-late text-white" : "bg-sunken text-foreground")} aria-label={`${tab.badge} לטיפול`}>
                      <bdi dir="ltr">{badgeCount(tab.badge)}</bdi>
                    </span>
                  ) : null}
                </button>
              </li>
            );
          }
          return (
            <li key={tab.key}>
              <Link
                href={tab.href ?? "/sales"}
                aria-current={active ? "page" : undefined}
                className={cn("relative flex h-16 flex-col items-center justify-center gap-1 text-[13px] font-medium", tokens.focusRing, active ? "font-semibold text-primary before:absolute before:inset-x-1/4 before:top-0 before:h-0.5 before:rounded-full before:bg-primary" : "text-muted-foreground")}
              >
                {tab.key === "ask" ? <PressMark className="text-primary" /> : tab.key === "today" ? <PressIcon name="home" /> : tab.key === "jobs" ? <PressIcon name="toRelease" /> : tab.key === "clients" ? <PressIcon name="team" /> : Icon ? <Icon className="h-5 w-5" aria-hidden /> : null}
                <span>{tab.label}</span>
                {tab.badge ? (
                  <span className="absolute top-2 ms-6 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] font-semibold leading-4 text-primary-foreground" aria-label={`${tab.badge} לטיפול`}>
                    <bdi dir="ltr">{badgeCount(tab.badge)}</bdi>
                  </span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
