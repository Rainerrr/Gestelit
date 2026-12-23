"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { BriefcaseBusiness, ChevronDown, ChevronLeft, Factory, Plus, Settings2, ShoppingCart, UsersRound, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { GestelitLogo } from "@/components/brand/gestelit-logo";
import { cn } from "@/lib/utils";
import { badgeCount } from "@/lib/format/display";
import { AccountMenu, Avatar, type AccountLink } from "@/components/kit/shell/account-menu";
import { tokens } from "@/components/kit/tokens";

/**
 * Desktop sidebar (admin spec §2.2, sales spec §2.1). 216px on the right; the body scrolls and the footer
 * (avatar + name + role → account menu) is fixed, so every item is reachable at 1093×700.
 *
 * Two modes:
 *  - `groups` (portal): accordion groups (the active group is open; manual opens are remembered), 32px rows, the
 *    active item gets a raised surface + a 2px start bar, badges "9+" (red only when `badgeTone="late"`).
 *    `rail` collapses it to a 56px icon rail with tooltips.
 *  - `items` (sales, unchanged API): flat list with the muted `secondary` items under a divider and the filled
 *    "⊕ דיווח מהיר" button when `onReport` is given.
 */

export type SideNavItem = {
  key: string;
  label: string;
  href: string;
  icon: LucideIcon;
  badge?: number;
  badgeTone?: "late" | "due" | "neutral";
  /** Below the divider, muted (sales flat mode). */
  secondary?: boolean;
};

export type SideNavGroup = { group: string; label: string; items: SideNavItem[] };

const groupIcons: Record<string, LucideIcon> = {
  production: Factory, sales: BriefcaseBusiness, purchasing: ShoppingCart, people: UsersRound, settings: Settings2,
};

export type SideNavProps = {
  items?: SideNavItem[];
  groups?: SideNavGroup[];
  activeKey: string | null;
  user: { name: string; roleLine: string } | null;
  /** Sales: the "⊕ דיווח מהיר" button. */
  onReport?: () => void;
  canReport?: boolean;
  /** "outline" on pages whose header has its own filled primary (the customer page's "דווח"): one filled button (R2). */
  reportVariant?: "default" | "outline";
  /** Logo target: landingForRole(role), never "/". */
  homeHref?: string;
  /** Account menu links (default: the sales links). */
  accountLinks?: AccountLink[];
  showClients?: boolean;
  /** 56px icon rail (while the dock is open below 1280, or pinned). */
  rail?: boolean;
  onToggleRail?: () => void;
  ariaLabel?: string;
  footerExtra?: ReactNode;
  /** The current page is an account page (/account, /account/memory): the footer account row is the active item. */
  accountActive?: boolean;
};

/* ---------- Remembered open groups (localStorage, wrapped in try/catch) ---------- */

const OPEN_KEY = "gestelit:nav:open-groups";
const OPEN_EVENT = "gestelit:nav:open-groups";

const readOpen = (): string => {
  try {
    return window.localStorage.getItem(OPEN_KEY) ?? "";
  } catch {
    return "";
  }
};
const subscribeOpen = (listener: () => void) => {
  window.addEventListener(OPEN_EVENT, listener);
  return () => window.removeEventListener(OPEN_EVENT, listener);
};
const writeOpen = (groups: string[]) => {
  try {
    window.localStorage.setItem(OPEN_KEY, groups.join(","));
  } catch {
    // Storage blocked: the accordion still works for this page view.
  }
  window.dispatchEvent(new Event(OPEN_EVENT));
};

function BadgeCount({ value, tone, compact }: { value?: number; tone?: "late" | "due" | "neutral"; compact?: boolean }) {
  const text = badgeCount(value);
  if (!text) return null;
  return (
    <span
      className={cn(
        "min-w-5 text-center text-[12px] font-medium num",
        compact ? "absolute -top-0.5 end-1 rounded-full bg-card px-1 text-[10px] leading-4" : "",
        tone === "late" ? "text-late" : tone === "due" ? "text-due" : "text-muted-foreground",
      )}
      aria-label={`${value} לטיפול`}
    >
      <bdi dir="ltr">{text}</bdi>
    </span>
  );
}

export function SideNav({
  items, groups, activeKey, user, onReport, canReport = true, reportVariant = "default", homeHref = "/sales", accountLinks, showClients, rail, onToggleRail, ariaLabel = "ניווט ראשי", footerExtra, accountActive,
}: SideNavProps) {
  const stored = useSyncExternalStore(subscribeOpen, readOpen, () => "");
  const activeGroup = groups?.find((group) => group.items.some((item) => item.key === activeKey))?.group ?? null;
  // The active group is open unless the user closed it on this page; manual opens are remembered.
  const [closedActive, setClosedActive] = useState<string | null>(null);
  const remembered = stored ? stored.split(",").filter(Boolean) : [];
  const openGroups = Array.from(new Set([...(activeGroup && closedActive !== activeGroup ? [activeGroup] : []), ...remembered]));

  const toggleGroup = (group: string) => {
    const isOpen = openGroups.includes(group);
    if (group === activeGroup) setClosedActive(isOpen ? group : null);
    writeOpen(isOpen ? remembered.filter((value) => value !== group) : [...remembered.filter((value) => value !== group), ...(group === activeGroup ? [] : [group])]);
  };

  const width = rail ? "w-14" : "w-[216px]";

  /* ---------- Portal row (32px) ---------- */
  const renderPortalItem = (item: SideNavItem) => {
    const active = item.key === activeKey;
    const Icon = item.icon;
    const link = (
      <Link
        href={item.href}
        aria-current={active ? "page" : undefined}
        aria-label={rail ? item.label : undefined}
        className={cn(
          "relative flex h-[34px] items-center gap-2.5 rounded-lg text-[13px] transition-colors",
          rail ? "justify-center px-0" : "px-2.5",
          tokens.focusRing,
          active ? "bg-card font-semibold text-foreground shadow-sm ring-1 ring-border" : "text-foreground/85 hover:bg-card/80 hover:text-foreground",
        )}
      >
        {active ? <span aria-hidden className="absolute inset-y-1 start-0 w-0.5 rounded-full bg-primary" /> : null}
        <Icon className={cn("h-4 w-4 shrink-0", active ? "text-primary" : "text-ink-3")} strokeWidth={1.75} aria-hidden />
        {rail ? null : <span className="min-w-0 flex-1 truncate">{item.label}</span>}
        <BadgeCount value={item.badge} tone={item.badgeTone} compact={rail} />
      </Link>
    );
    return (
      <li key={item.key}>
        {rail ? (
          <Tooltip>
            <TooltipTrigger asChild>{link}</TooltipTrigger>
            <TooltipContent side="left">{item.label}</TooltipContent>
          </Tooltip>
        ) : link}
      </li>
    );
  };

  /* ---------- Sales row (40px) ---------- */
  const renderSalesItem = (item: SideNavItem) => {
    const active = item.key === activeKey;
    const Icon = item.icon;
    // Rail (the ✦ ask sheet open below 1280): icon only, the label in a tooltip, the badge as a dot-sized count.
    const link = (
        <Link
          href={item.href}
          aria-current={active ? "page" : undefined}
          aria-label={rail ? item.label : undefined}
          className={cn(
            "relative flex h-10 items-center gap-3 rounded-lg text-[14px] transition-colors",
            rail ? "justify-center px-0" : "px-3",
            tokens.focusRing,
            active ? "bg-card font-semibold text-foreground shadow-sm ring-1 ring-border" : item.secondary ? "text-muted-foreground hover:bg-card/80 hover:text-foreground" : "text-foreground/80 hover:bg-card/80 hover:text-foreground",
          )}
        >
          {active ? <span aria-hidden className="absolute inset-y-1.5 start-0 w-[3px] rounded-full bg-primary" /> : null}
          <Icon className={cn("h-4 w-4 shrink-0", active ? "text-primary" : "text-muted-foreground")} aria-hidden />
          {rail ? null : <span className="flex-1">{item.label}</span>}
          {item.badge ? (
            <span className={cn("rounded-full bg-primary-tint text-center font-medium num text-primary", rail ? "absolute -top-0.5 end-0.5 min-w-4 px-1 text-[10px]" : "min-w-5 px-1.5 text-[12px]")} aria-label={`${item.badge} לטיפול`}>
              <bdi dir="ltr">{badgeCount(item.badge)}</bdi>
            </span>
          ) : null}
        </Link>
    );
    return (
      <li key={item.key}>
        {rail ? (
          <Tooltip>
            <TooltipTrigger asChild>{link}</TooltipTrigger>
            <TooltipContent side="left">{item.label}</TooltipContent>
          </Tooltip>
        ) : link}
      </li>
    );
  };

  const main = items?.filter((item) => !item.secondary) ?? [];
  const secondary = items?.filter((item) => item.secondary) ?? [];

  return (
    <TooltipProvider delayDuration={200}>
      <aside className={cn("sticky top-0 flex h-dvh shrink-0 flex-col border-e border-border bg-sunken transition-[width] duration-150", width)}>
        <div className={cn("mb-3 flex h-14 shrink-0 items-center border-b", rail ? "justify-center" : "justify-between px-4")}>
          <Link href={homeHref} className={cn("flex items-center gap-2.5 rounded-md", tokens.focusRing)} aria-label="Gestelit, דף הבית">
            <GestelitLogo size="sm" />
            {rail ? null : <span className="text-[17px] font-semibold tracking-tight">Gestelit</span>}
          </Link>
          {onToggleRail && !rail ? (
            <button type="button" onClick={onToggleRail} aria-label="כיווץ התפריט" className={cn("flex h-7 w-7 items-center justify-center rounded-md text-ink-3 hover:bg-sunken", tokens.focusRing)}>
              <ChevronLeft className="h-4 w-4 rotate-180" aria-hidden />
            </button>
          ) : null}
        </div>
        {onReport && canReport && !groups ? (
          <div className={rail ? "px-2 pb-3" : "px-3 pb-3"}>
            <Button type="button" variant={reportVariant} onClick={onReport} className={cn("h-11 w-full gap-2 text-[15px]", rail && "px-0")} aria-label="דיווח מהיר" title={rail ? "דיווח מהיר" : undefined}>
              <Plus aria-hidden />
              {rail ? null : "דיווח מהיר"}
            </Button>
          </div>
        ) : null}
        <nav aria-label={ariaLabel} className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain pb-3", rail ? "px-2" : "px-2.5")}>
          {groups ? (
            <div className="space-y-1">
              {groups.map((group) => {
                if (!group.label || rail) {
                  return (
                    <ul key={group.group} className={cn("space-y-px", rail && group.label && "border-t pt-1")}>
                      {group.items.map(renderPortalItem)}
                    </ul>
                  );
                }
                const GroupIcon = groupIcons[group.group];
                const isOpen = openGroups.includes(group.group);
                // A collapsed group sums its exception badges; it is red only when one of them is red (late), amber
                // when they are all amber (due: BINA 2–6h behind).
                const groupBadge = group.items.reduce((sum, item) => sum + (item.badgeTone === "late" || item.badgeTone === "due" ? item.badge ?? 0 : 0), 0);
                const groupTone = group.items.some((item) => item.badgeTone === "late" && (item.badge ?? 0) > 0) ? "late" : "due";
                return (
                  <div key={group.group} className={cn(group.group === "settings" && "mt-2 border-t pt-2")}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => toggleGroup(group.group)}
                      className={cn("flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-start text-[13px] font-medium text-foreground/90 transition-colors hover:bg-card/80 hover:text-foreground", tokens.focusRing)}
                    >
                      {GroupIcon ? <GroupIcon className="h-4 w-4 text-muted-foreground" strokeWidth={1.75} aria-hidden /> : null}
                      <span className="flex-1">{group.label}</span>
                      {!isOpen && groupBadge > 0 ? <BadgeCount value={groupBadge} tone={groupTone} /> : null}
                      {isOpen ? <ChevronDown className="h-3.5 w-3.5" aria-hidden /> : <ChevronLeft className="h-3.5 w-3.5" aria-hidden />}
                    </button>
                    {isOpen ? <ul className="ms-[18px] space-y-0.5 border-s border-rule-strong py-1 ps-2">{group.items.map(renderPortalItem)}</ul> : null}
                  </div>
                );
              })}
            </div>
          ) : (
            <>
              <ul className="space-y-0.5">{main.map(renderSalesItem)}</ul>
              {secondary.length ? <ul className="mt-3 space-y-0.5 border-t pt-3">{secondary.map(renderSalesItem)}</ul> : null}
            </>
          )}
        </nav>
        {footerExtra}
        <div className="shrink-0 border-t p-2">
          {rail && onToggleRail ? (
            <button type="button" onClick={onToggleRail} aria-label="הרחבת התפריט" className={cn("mb-1 flex h-8 w-full items-center justify-center rounded-md text-ink-3 hover:bg-sunken", tokens.focusRing)}>
              <ChevronLeft className="h-4 w-4" aria-hidden />
            </button>
          ) : null}
          <AccountMenu
            align="start"
            side="top"
            links={accountLinks}
            showClients={showClients}
            trigger={(
              <button type="button" aria-label="תפריט חשבון" aria-current={accountActive ? "page" : undefined} className={cn("relative flex min-h-11 w-full items-center gap-2.5 rounded-md text-start", accountActive ? "bg-primary-tint" : "hover:bg-sunken", rail ? "justify-center px-0" : "px-2", tokens.focusRing)}>
                {accountActive ? <span aria-hidden className="absolute inset-y-1.5 start-0 w-0.5 rounded-full bg-primary" /> : null}
                <Avatar name={user?.name ?? ""} />
                {rail ? null : (
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium">{user?.name ?? "—"}</span>
                    <span className="block truncate text-[12px] text-muted-foreground">{user?.roleLine ?? ""}</span>
                  </span>
                )}
                {!rail ? <ChevronDown aria-hidden className="h-4 w-4 text-muted-foreground" /> : null}
              </button>
            )}
          />
        </div>
      </aside>
    </TooltipProvider>
  );
}
