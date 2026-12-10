"use client";

import { useEffect, useRef, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils";
import { tokens } from "@/components/kit/tokens";

/**
 * PageTabs (admin spec §3.5, R1): underline tabs, 40px, ≤5, a 2px primary underline under the active one, a muted
 * count, horizontal scroll and never wrap. URL-backed by default (`?tab=`; the first tab is the default and has no
 * param); pass `value` + `onChange` for a controlled (legacy, state-backed) set.
 */

export type PageTab = {
  id: string;
  label: string;
  count?: number | null;
  /** Override the link (e.g. a tab that is its own route). */
  href?: string;
  badge?: ReactNode;
};

export type PageTabsProps = {
  tabs: PageTab[];
  /** URL param name (default "tab"). */
  param?: string;
  /** Controlled mode. */
  value?: string;
  onChange?: (id: string) => void;
  ariaLabel?: string;
  className?: string;
};

export function PageTabs({ tabs, param = "tab", value, onChange, ariaLabel = "לשוניות", className }: PageTabsProps) {
  const pathname = usePathname() || "/";
  const searchParams = useSearchParams();
  const listRef = useRef<HTMLDivElement>(null);
  const controlled = value !== undefined && Boolean(onChange);
  const active = controlled ? value : searchParams?.get(param) ?? tabs[0]?.id;

  useEffect(() => {
    const row = listRef.current;
    const tab = row?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!row || !tab || row.scrollWidth <= row.clientWidth) return;
    tab.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);

  if (process.env.NODE_ENV === "development" && tabs.length > 5) console.warn(`PageTabs: ${tabs.length} tabs; at most 5 (spec R1).`);

  const hrefFor = (tab: PageTab, index: number) => {
    if (tab.href) return tab.href;
    const next = new URLSearchParams(searchParams?.toString() ?? "");
    if (index === 0) next.delete(param);
    else next.set(param, tab.id);
    const query = next.toString();
    return query ? `${pathname}?${query}` : pathname;
  };

  return (
    <div ref={listRef} role="tablist" aria-label={ariaLabel} className={cn("-mx-4 flex h-10 items-stretch gap-5 overflow-x-auto border-b px-4 [scrollbar-width:none] lg:mx-0 lg:px-0", className)}>
      {tabs.map((tab, index) => {
        const selected = tab.id === active;
        const body = (
          <>
            <span>{tab.label}</span>
            {tab.count !== undefined && tab.count !== null ? <span className="num text-[12px] text-ink-3">{tab.count}</span> : null}
            {tab.badge}
            {selected ? <span aria-hidden className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-primary" /> : null}
          </>
        );
        const cls = cn(
          "relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[14px]",
          selected ? "font-semibold text-foreground" : "text-muted-foreground hover:text-foreground",
          tokens.focusRing,
        );
        return controlled ? (
          <button key={tab.id} type="button" role="tab" aria-selected={selected} onClick={() => onChange?.(tab.id)} className={cls}>{body}</button>
        ) : (
          <Link key={tab.id} href={hrefFor(tab, index)} role="tab" aria-selected={selected} scroll={false} replace className={cls}>{body}</Link>
        );
      })}
    </div>
  );
}
