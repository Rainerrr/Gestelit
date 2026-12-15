"use client";

import { Children, isValidElement, Suspense, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight, MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { clearPageMeta, setPageMeta } from "@/components/kit/page/page-meta";
import { PageTabs, type PageTabsProps } from "@/components/kit/page/page-tabs";
import { ChipRow } from "@/components/kit/page/chip-row";
import { useAssistantScreenContext, type ScreenContext } from "@/components/ai/use-assistant-screen-context";
import { tokens } from "@/components/kit/tokens";

/**
 * Page header (sales spec §3.3, admin spec §3.5 / R1): h1 + one context line at the start; ≤1 filled primary,
 * ≤2 outline/ghost actions, then the ghost "⤓ ייצוא" (`exportSlot`) and ⋯ at the end. 56px. Optional underline
 * `tabs` (PageTabs) and one muted `nudge` line (a ✦ AskChip). Registers the title for the phone header,
 * document.title ("{title} · Gestelit") and, with `screen`, the ✦ dock screen context. Dev-warns on >1 filled button.
 * On phone the h1 is sr-only unless showTitleOnPhone; a header with nothing visible on phone leaves the page flow.
 */

/* ---------- Tab title (H9) ----------
 * Next re-applies the root layout's metadata title on every soft navigation, including search-param-only changes
 * (chips, search, ?ask=1), which the PageHeader effect does not see. One observer on <head> puts the newest
 * registered title back whenever anything else changes it. A stack, so a nested header (sheet) wins while mounted.
 */
const titleStack: { id: number; title: string }[] = [];
let titleObserver: MutationObserver | null = null;
let nextTitleId = 0;
/** The shell's route title (nav label), used while no PageHeader has registered one (un-migrated pages). */
let fallbackTitle: string | null = null;

const applyTitle = () => {
  const top = titleStack[titleStack.length - 1]?.title ?? fallbackTitle;
  // Browsers collapse ASCII whitespace when reading document.title. Compare that same form so
  // names from BINA with repeated spaces cannot keep the observer writing its own title change.
  const title = top?.replace(/[\t\n\f\r ]+/g, " ").trim();
  if (!title || document.title === title) return;
  document.title = title;
  titleObserver?.takeRecords();
};

const ensureObserver = () => {
  if (!titleObserver && typeof MutationObserver !== "undefined") {
    titleObserver = new MutationObserver(applyTitle);
    titleObserver.observe(document.head, { childList: true, subtree: true, characterData: true });
  }
};

function registerTitle(title: string) {
  const id = (nextTitleId += 1);
  titleStack.push({ id, title });
  ensureObserver();
  applyTitle();
  return () => {
    const index = titleStack.findIndex((entry) => entry.id === id);
    if (index >= 0) titleStack.splice(index, 1);
    if (titleStack.length || fallbackTitle) applyTitle();
    else {
      titleObserver?.disconnect();
      titleObserver = null;
    }
  };
}

/** The portal shell sets "{nav label} · Gestelit" for the route; a PageHeader title always wins (R12). */
export function setFallbackDocumentTitle(title: string | null) {
  fallbackTitle = title;
  if (title) ensureObserver();
  applyTitle();
}

export type OverflowItem = { label: string; onSelect?: () => void; href?: string; hidden?: boolean };

export type PageHeaderProps = {
  title: string;
  context?: ReactNode;
  back?: { href: string; label: string };
  /** The page's single filled button (or nothing). */
  primary?: ReactNode;
  /** outline / ghost buttons, at most 2. */
  actions?: ReactNode[];
  overflow?: OverflowItem[];
  showTitleOnPhone?: boolean;
  /** Extra element after the h1 on the same line (e.g. a CodeChip). */
  titleAddon?: ReactNode;
  /** The ghost "⤓ ייצוא" (ExportButton), always at the far end. */
  exportSlot?: ReactNode;
  /** Underline tabs under the header (PageTabs props, URL-backed by default). */
  tabs?: PageTabsProps;
  /** At most one muted nudge line (spec §4.4), e.g. <AskChip variant="nudge" …/>. */
  nudge?: ReactNode;
  /** Publishes the ✦ dock screen context (screen, filters, counts, freshness). */
  screen?: Partial<ScreenContext>;
};

function ScreenContextPublisher({ context }: { context: Partial<ScreenContext> }) {
  useAssistantScreenContext(context);
  return null;
}

/** Counts filled (default-variant) Buttons among the nodes, for the dev warning. */
function countFilled(nodes: ReactNode): number {
  let total = 0;
  Children.forEach(nodes, (node) => {
    if (!isValidElement(node)) return;
    const props = node.props as { variant?: string; children?: ReactNode };
    if (node.type === Button && (props.variant === undefined || props.variant === "default")) total += 1;
    else if (props.children) total += countFilled(props.children);
  });
  return total;
}

export function PageHeader({ title, context, back, primary, actions = [], overflow, showTitleOnPhone, titleAddon, exportSlot, tabs, nudge, screen }: PageHeaderProps) {
  const pathname = usePathname() || "/sales";
  const [overflowOpen, setOverflowOpen] = useState(false);

  useEffect(() => {
    setPageMeta({ title, back: back ?? null, path: pathname });
    return () => clearPageMeta(pathname, title);
  }, [title, back?.href, back?.label, pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => registerTitle(`${title} · Gestelit`), [title]);

  useEffect(() => {
    if (process.env.NODE_ENV !== "development") return;
    const filled = countFilled([primary, ...actions]);
    if (filled > 1) console.warn(`PageHeader "${title}": ${filled} filled buttons; H2 allows one.`);
    if (actions.length > 2) console.warn(`PageHeader "${title}": ${actions.length} actions; at most 2 (rest in overflow).`);
  });

  const visibleOverflow = overflow?.filter((item) => !item.hidden) ?? [];
  const hasActions = Boolean(primary || actions.length || visibleOverflow.length || exportSlot);
  // Phone with nothing visible (title sr-only, back link desktop-only, no actions): take the header out of the flow
  // and cancel the section gap it would leave above the next block.
  const phoneHidden = !showTitleOnPhone && !hasActions && !context;

  return (
    <header className={cn("space-y-1", phoneHidden && !tabs && !nudge && "max-lg:sr-only max-lg:[&:first-child+*]:!mt-0")}>
      {screen ? <ScreenContextPublisher context={{ title, ...screen }} /> : null}
      {back ? (
        <Link href={back.href} className={cn("hidden min-h-9 items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground lg:inline-flex", tokens.focusRing)}>
          <ArrowRight className="h-4 w-4" aria-hidden />
          {back.label}
        </Link>
      ) : null}
      {/* Desktop: one 56px row (§3.5): h1 · context · nudge on one line, actions at the end; nothing wraps under
          the h1. Phone: the phone header already shows the title, so the h1 is visually hidden (R12, no repeat). */}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 lg:min-h-9 lg:flex-nowrap lg:items-center">
        {/* Phone: the h1 is hidden (the phone header carries the title) but the context line stays visible: it holds
            the BINA freshness and the caveats ("חוב לפי סימון 'שולם' (הערכה)") that change a decision. */}
        <div className={cn("min-w-0 lg:flex lg:flex-1 lg:items-baseline lg:gap-3", !showTitleOnPhone && !context && "max-lg:sr-only")}>
          <div className={cn("flex min-w-0 shrink-0 items-center gap-2 lg:max-w-[60%]", !showTitleOnPhone && "max-lg:sr-only")}>
            <h1 className={cn(tokens.h1, "truncate max-lg:sr-only")}>{title}</h1>
            {titleAddon}
          </div>
          {/* A sentence (the memory page's privacy line) may take two lines rather than end in "…"; structured
              context (range · freshness) stays on one line with its full text on hover. */}
          {context ? (
            <div
              title={typeof context === "string" ? context : undefined}
              className={cn(tokens.meta, "mt-0.5 min-w-0 lg:mt-0", typeof context === "string" && context.length > 48 ? "lg:line-clamp-2" : "lg:truncate")}
            >
              {context}
            </div>
          ) : null}
          {/* The nudge gives way first ([flex-shrink:100]: the context keeps its text) and, when it runs out of room,
              it steps aside (hidden, never chopped mid-word or mid-number by overflow:hidden). */}
          {nudge ? <ChipRow mode="scroll" hideWhenCut className="hidden min-h-0 text-[13px] text-muted-foreground [flex-shrink:100] lg:flex">{nudge}</ChipRow> : null}
        </div>
        {hasActions ? (
          // RTL: the first child sits nearest the title. Primary, then actions (Excel last = far end), then ⋯.
          <div className="flex shrink-0 items-center gap-2">
            {primary}
            {actions.map((action, index) => <span key={index} className="contents">{action}</span>)}
            {/* data-page-export: the ✦ dock's "⤓" chip runs this export directly, with no AI call (§4.4). */}
            {exportSlot ? <span data-page-export className="contents">{exportSlot}</span> : null}
            {visibleOverflow.length ? (
              <OverflowMenu items={visibleOverflow} open={overflowOpen} onOpenChange={setOverflowOpen} />
            ) : null}
          </div>
        ) : null}
      </div>
      {nudge ? <div className="pt-1 text-[13px] text-muted-foreground lg:hidden">{nudge}</div> : null}
      {tabs ? <div className="pt-2"><Suspense fallback={<div className="h-10 border-b" />}><PageTabs {...tabs} /></Suspense></div> : null}
    </header>
  );
}

/** The ⋯ menu: role=menu with menuitems, ↑↓ Home End to move, focus on the first item when it opens. */
function OverflowMenu({ items, open, onOpenChange }: { items: OverflowItem[]; open: boolean; onOpenChange: (open: boolean) => void }) {
  const listRef = useRef<HTMLUListElement>(null);
  const menuItems = () => Array.from(listRef.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []);

  const handleKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const all = menuItems();
    if (!all.length) return;
    const index = all.indexOf(document.activeElement as HTMLElement);
    let next = -1;
    if (event.key === "ArrowDown") next = index < 0 ? 0 : (index + 1) % all.length;
    else if (event.key === "ArrowUp") next = index <= 0 ? all.length - 1 : index - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = all.length - 1;
    if (next < 0) return;
    event.preventDefault();
    all[next].focus();
  };

  const itemClass = "flex min-h-10 w-full items-center rounded px-2 text-start text-[14px] outline-none hover:bg-accent focus-visible:bg-accent focus:bg-accent";

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="icon" className="h-11 w-11 lg:h-9 lg:w-9" aria-label="פעולות נוספות" aria-haspopup="menu">
          <MoreHorizontal />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        dir="rtl"
        align="end"
        className="w-56 p-1"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          menuItems()[0]?.focus();
        }}
      >
        <ul ref={listRef} role="menu" aria-label="פעולות נוספות" onKeyDown={handleKeyDown}>
          {items.map((item) => (
            <li key={item.label} role="none">
              {item.href ? (
                <Link href={item.href} role="menuitem" tabIndex={-1} onClick={() => onOpenChange(false)} className={itemClass}>{item.label}</Link>
              ) : (
                <button type="button" role="menuitem" tabIndex={-1} onClick={() => { onOpenChange(false); item.onSelect?.(); }} className={itemClass}>{item.label}</button>
              )}
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
