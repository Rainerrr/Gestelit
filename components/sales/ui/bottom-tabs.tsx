"use client";

import Link from "next/link";
import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import type { BottomTab, NavKey } from "./nav-config";
import { tokens } from "./tokens";

/**
 * Phone bottom tabs (64px + safe area, spec §2.1), right → left; the centre ⊕ is a raised 56px purple circle.
 * On a customer page the ⊕ opens the report with that customer (label stays "דיווח", aria names the customer).
 * The shell hides the bar while the report is open.
 */
export function BottomTabs({ tabs, activeKey, onReport, reportContext, canReport = true }: {
  tabs: BottomTab[];
  activeKey: NavKey | null;
  onReport: () => void;
  /** Customer name when the ⊕ is pre-filled. */
  reportContext?: string | null;
  canReport?: boolean;
}) {
  return (
    <nav
      aria-label="ניווט מכירות"
      className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
    >
      <ul className="mx-auto grid h-16 max-w-lg grid-cols-5">
        {tabs.map((tab) => {
          if (tab.key === "report") {
            return (
              <li key="report" className="flex items-start justify-center">
                {canReport ? (
                  <button
                    type="button"
                    onClick={onReport}
                    aria-label={reportContext ? `דיווח על ${reportContext}` : "דיווח מהיר"}
                    className={cn("-mt-3 flex flex-col items-center gap-0.5", tokens.focusRing, "rounded-full")}
                  >
                    <span className="flex h-14 w-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg ring-4 ring-background">
                      <Plus className="h-6 w-6" aria-hidden />
                    </span>
                    <span className="text-[11px] font-medium text-primary">{tab.label}</span>
                  </button>
                ) : null}
              </li>
            );
          }
          const active = tab.key === activeKey;
          const Icon = tab.icon;
          return (
            <li key={tab.key}>
              <Link
                href={tab.href ?? "/sales"}
                aria-current={active ? "page" : undefined}
                className={cn("relative flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-medium", tokens.focusRing, active ? "text-primary" : "text-muted-foreground")}
              >
                {Icon ? <Icon className="h-5 w-5" aria-hidden /> : null}
                <span>{tab.label}</span>
                {tab.badge ? (
                  <span className="absolute top-2 ms-6 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] font-semibold leading-4 text-primary-foreground" aria-label={`${tab.badge} לטיפול`}>
                    <bdi dir="ltr">{tab.badge > 9 ? "9+" : tab.badge}</bdi>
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
