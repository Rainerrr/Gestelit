"use client";

import Link from "next/link";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { GestelitLogo } from "@/components/brand/gestelit-logo";
import { cn } from "@/lib/utils";
import { AccountMenu, Avatar } from "./account-menu";
import type { NavItem, NavKey } from "./nav-config";
import { tokens } from "./tokens";

/**
 * Desktop sidebar (spec §2.1): logo → /sales, filled "⊕ דיווח מהיר", main group, muted הגדרות below a divider,
 * footer with avatar + name + role line → account menu. Active item: 3px purple bar at the start edge.
 */
export function SideNav({ items, activeKey, user, onReport, canReport = true }: {
  items: NavItem[];
  activeKey: NavKey | null;
  user: { name: string; roleLine: string } | null;
  onReport: () => void;
  canReport?: boolean;
}) {
  const main = items.filter((item) => !item.secondary);
  const secondary = items.filter((item) => item.secondary);

  const renderItem = (item: NavItem) => {
    const active = item.key === activeKey;
    const Icon = item.icon;
    return (
      <li key={item.key}>
        <Link
          href={item.href}
          aria-current={active ? "page" : undefined}
          className={cn(
            "relative flex h-10 items-center gap-3 rounded-md px-3 text-[14px]",
            tokens.focusRing,
            active ? "bg-primary/[0.08] font-semibold text-foreground" : item.secondary ? "text-muted-foreground hover:bg-accent hover:text-foreground" : "text-foreground/80 hover:bg-accent hover:text-foreground",
          )}
        >
          {active ? <span aria-hidden className="absolute inset-y-1.5 start-0 w-[3px] rounded-full bg-primary" /> : null}
          <Icon className={cn("h-4 w-4 shrink-0", active ? "text-primary" : "text-muted-foreground")} aria-hidden />
          <span className="flex-1">{item.label}</span>
          {item.badge ? (
            <span className="min-w-5 rounded-full bg-primary/10 px-1.5 text-center text-[12px] font-medium tabular-nums text-primary" aria-label={`${item.badge} לטיפול`}>
              {item.badge}
            </span>
          ) : null}
        </Link>
      </li>
    );
  };

  return (
    <aside className="sticky top-0 flex h-dvh w-[232px] shrink-0 flex-col border-e border-border bg-card">
      <Link href="/sales" className={cn("flex h-14 items-center gap-2.5 px-5", tokens.focusRing)} aria-label="Gestelit, היום">
        <GestelitLogo size="sm" />
        <span className="text-[15px] font-bold">Gestelit</span>
      </Link>
      {canReport ? (
        <div className="px-3 pb-3">
          <Button type="button" onClick={onReport} className="h-11 w-full gap-2 text-[15px]" aria-label="דיווח מהיר">
            <Plus aria-hidden />
            דיווח מהיר
          </Button>
        </div>
      ) : null}
      <nav aria-label="ניווט מכירות" className="flex-1 overflow-y-auto px-3">
        <ul className="space-y-0.5">{main.map(renderItem)}</ul>
        {secondary.length ? <ul className="mt-3 space-y-0.5 border-t pt-3">{secondary.map(renderItem)}</ul> : null}
      </nav>
      <div className="border-t p-2">
        <AccountMenu
          align="start"
          side="top"
          trigger={(
            <button type="button" aria-label="תפריט חשבון" className={cn("flex min-h-12 w-full items-center gap-2.5 rounded-md px-2 text-start hover:bg-accent", tokens.focusRing)}>
              <Avatar name={user?.name ?? ""} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-medium">{user?.name ?? "—"}</span>
                <span className="block truncate text-[12px] text-muted-foreground">{user?.roleLine ?? ""}</span>
              </span>
            </button>
          )}
        />
      </div>
    </aside>
  );
}
