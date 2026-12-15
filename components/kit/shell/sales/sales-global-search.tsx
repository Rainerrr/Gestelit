"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { ArrowRight, Loader2, Lock, Plus, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useSalesSession } from "@/lib/sales/use-sales-session";
import { useOverlay } from "@/lib/sales/overlay-links";
import { NO_OWNER_LABEL, ownerOf } from "@/lib/sales/labels";
import { binaStatusLabel, relative, shortDate } from "@/lib/sales/format";
import { rememberRecentCustomer, useRecentCustomers } from "@/lib/sales/data/recent-customers";
import type { Hit } from "@/lib/sales/data/search";
import type { JobView } from "@/lib/sales/data/jobs";
import { CodeChip, JobNumber } from "@/components/kit/data/cells";
import { DueDot, OwnerBadge } from "@/components/kit/data/status-mark";
import { useCustomerSearch } from "@/components/sales/ui/use-customer-search";
import { tokens } from "@/components/kit/tokens";

/**
 * Global search (spec §3.3, §4.1). `field` = desktop top bar with a 560px dropdown; `icon` = phone header
 * button opening a full-screen search with recents; `hero` = big in-page trigger opening the same overlay.
 * Enter opens the customer; ⌘Enter or the row's "דווח" opens the report. "/" and ⌘K focus the field.
 * Never shows phone, email or tax id.
 */

const PLACEHOLDER = "חיפוש לקוח או פק״ע, מכל הלקוחות";

type Option =
  | { kind: "customer"; hit: Hit; group: "mine" | "others" | "recent" }
  | { kind: "job"; job: JobView }
  | { kind: "ask"; q: string }
  | { kind: "create"; q: string };

const customerHref = (hit: Pick<Hit, "client_ref">) => `/sales/clients/${encodeURIComponent(hit.client_ref)}`;

function useSearchModel(query: string, recentLimit: number, open: boolean) {
  const session = useSalesSession();
  const search = useCustomerSearch(query, { jobs: true, lastContact: true });
  const recent = useRecentCustomers(recentLimit, { lastContact: true, enabled: open && !search.q });
  const options = useMemo<Option[]>(() => {
    if (!search.q) return recent.customers.map((hit) => ({ kind: "customer" as const, hit, group: "recent" as const }));
    const out: Option[] = [];
    for (const hit of search.customers?.mine ?? []) out.push({ kind: "customer", hit, group: "mine" });
    for (const hit of search.customers?.others ?? []) out.push({ kind: "customer", hit, group: "others" });
    for (const job of search.jobs) out.push({ kind: "job", job });
    if (session.canAskAi) out.push({ kind: "ask", q: search.q });
    if (session.canManageClients && search.q.length >= 2) out.push({ kind: "create", q: search.q });
    return out;
  }, [search.q, search.customers, search.jobs, recent.customers, session.canAskAi, session.canManageClients]);
  return { session, search, options };
}

function ResultsList({
  model, activeIndex, setActiveIndex, onSelect, onReport, listId, phone,
}: {
  model: ReturnType<typeof useSearchModel>;
  activeIndex: number;
  setActiveIndex: (index: number) => void;
  onSelect: (option: Option, report?: boolean) => void;
  onReport: (hit: Hit) => void;
  listId: string;
  phone?: boolean;
}) {
  const { search, options, session } = model;
  const customerCount = options.filter((option) => option.kind === "customer").length;
  const noResults = search.q && search.hasResultFor && !search.searching && customerCount === 0 && search.jobs.length === 0;

  const heading = (index: number) => {
    const option = options[index];
    const previous = options[index - 1];
    if (option.kind === "customer") {
      if (previous?.kind === "customer" && previous.group === option.group) return null;
      return option.group === "mine" ? "הלקוחות שלי" : option.group === "others" ? "לקוחות אחרים" : "אחרונים";
    }
    if (option.kind === "job") return previous?.kind === "job" ? null : "עבודות";
    if ((option.kind === "ask" || option.kind === "create") && previous && previous.kind !== "ask" && previous.kind !== "create") return "divider";
    return null;
  };

  return (
    <ul id={listId} role="listbox" aria-label="תוצאות חיפוש" className="py-1">
      {search.error ? (
        <li className="flex items-center gap-2 px-4 py-3 text-[14px]">
          החיפוש לא זמין כרגע.
          <button type="button" className="text-primary underline-offset-2 hover:underline" onClick={search.retry}>נסה שוב</button>
        </li>
      ) : null}
      {search.q && !search.customers && search.searching ? <li className="px-4 py-3 text-[14px] text-muted-foreground">מחפש…</li> : null}
      {noResults ? (
        <li className="px-4 py-3 text-[14px] text-muted-foreground">
          לא מצאנו &apos;{search.q}&apos;.{session.canManageClients ? "" : " בדקו איות או חפשו לפי קוד לקוח"}
        </li>
      ) : null}
      {options.map((option, index) => {
        const head = heading(index);
        const active = index === activeIndex;
        const optionId = `${listId}-${index}`;
        const rowClass = cn("flex cursor-pointer items-center gap-2 px-4", phone ? "min-h-14" : "min-h-11", active && "bg-accent");
        return (
          <li key={`${option.kind}-${option.kind === "customer" ? `${option.group}-${option.hit.client_ref}` : option.kind === "job" ? option.job.bina_id : index}`} role="presentation">
            {head === "divider" ? <div className="my-1 border-t" /> : head ? <p className="px-4 pb-1 pt-2.5 text-[12px] font-medium text-muted-foreground">{head}</p> : null}
            {option.kind === "customer" ? (
              <div id={optionId} role="option" aria-selected={active} className={rowClass} onMouseEnter={() => setActiveIndex(index)} onClick={() => onSelect(option)}>
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-[15px] lg:text-sm">{option.hit.name}</span>
                    <CodeChip code={option.hit.code} />
                  </div>
                  {option.hit.is_mine && option.hit.last_contact_at ? (
                    <p className="text-[12px] text-muted-foreground">קשר אחרון: {relative(option.hit.last_contact_at)}</p>
                  ) : null}
                </div>
                {option.hit.is_mine ? (
                  option.group === "recent" ? <OwnerBadge mine /> : null
                ) : option.hit.owner_name ? (
                  <span className="flex shrink-0 items-center gap-1 text-[12px] text-muted-foreground">
                    {ownerOf(option.hit.owner_name)}
                    {!session.isManager ? <Lock className="h-3 w-3" aria-label="לקוח של נציג אחר" /> : null}
                  </span>
                ) : (
                  // No account manager: say so, or the row looks unfinished next to the "של {X}" rows.
                  <span className="shrink-0 text-[12px] text-muted-foreground">{NO_OWNER_LABEL}</span>
                )}
                {session.canWrite ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    tabIndex={-1}
                    className={cn("shrink-0 text-primary", phone ? "h-11 min-w-11 px-3 text-[14px]" : "h-8")}
                    onClick={(event) => {
                      event.stopPropagation();
                      onReport(option.hit);
                    }}
                  >
                    דווח
                  </Button>
                ) : null}
              </div>
            ) : option.kind === "job" ? (
              <div id={optionId} role="option" aria-selected={active} className={rowClass} onMouseEnter={() => setActiveIndex(index)} onClick={() => onSelect(option)}>
                <span className="shrink-0 text-[13px]">פק״ע <JobNumber n={option.job.work_order_id ?? option.job.bina_id} /></span>
                <span className="min-w-0 flex-1 truncate text-[14px]">{option.job.customer_name ?? ""}</span>
                <span className="flex shrink-0 items-center gap-2 text-[12px] text-muted-foreground">
                  {option.job.due ? <DueDot due={option.job.due} label={option.job.due === "upcoming" ? shortDate(option.job.due_date ?? option.job.due_at) : undefined} /> : null}
                  {binaStatusLabel(option.job.status_text)}
                </span>
              </div>
            ) : option.kind === "ask" ? (
              <div id={optionId} role="option" aria-selected={active} className={cn(rowClass, "text-[14px]")} onMouseEnter={() => setActiveIndex(index)} onClick={() => onSelect(option)}>
                <span aria-hidden className="text-primary">✦</span>
                שאלו: &quot;{option.q}&quot;
              </div>
            ) : (
              <div id={optionId} role="option" aria-selected={active} className={cn(rowClass, "text-[14px] text-primary")} onMouseEnter={() => setActiveIndex(index)} onClick={() => onSelect(option)}>
                <Plus className="h-4 w-4" aria-hidden />
                לקוח חדש: &quot;{option.q}&quot;
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function useSelectHandlers(onDone: () => void) {
  const router = useRouter();
  const overlay = useOverlay();
  const report = (hit: Hit) => {
    rememberRecentCustomer(hit);
    onDone();
    overlay.open("report", { client: hit.client_ref });
  };
  const select = (option: Option, asReport = false) => {
    if (option.kind === "customer") {
      if (asReport) return report(option.hit);
      rememberRecentCustomer(option.hit);
      onDone();
      router.push(customerHref(option.hit));
      return;
    }
    onDone();
    if (option.kind === "job") {
      const code = option.job.customer_code;
      router.push(code != null ? `/sales/clients/${encodeURIComponent(`bina:${code}`)}?seg=jobs#jobs` : `/sales/jobs?q=${encodeURIComponent(String(option.job.work_order_id ?? ""))}`);
    } else if (option.kind === "ask") overlay.open("ask", { q: option.q });
    else overlay.open("newClient", { name: option.q });
  };
  return { select, report };
}

function keyHandler(
  options: Option[], activeIndex: number, setActiveIndex: (fn: (index: number) => number) => void,
  select: (option: Option, report?: boolean) => void, onEscape: () => void,
) {
  return (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => Math.min(options.length - 1, index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => Math.max(0, index - 1));
    } else if (event.key === "Enter") {
      const option = options[activeIndex];
      if (!option) return;
      event.preventDefault();
      select(option, event.metaKey || event.ctrlKey);
    } else if (event.key === "Escape") {
      event.preventDefault();
      onEscape();
    }
  };
}

/* ---------- Desktop field ---------- */

function SearchField({ className }: { className?: string }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const model = useSearchModel(query, 8, open);
  const close = () => {
    setOpen(false);
    setQuery("");
    inputRef.current?.blur();
  };
  const { select, report } = useSelectHandlers(close);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if ((event.key === "k" || event.key === "K") && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        inputRef.current?.focus();
      } else if (event.key === "/" && !typing) {
        event.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const showDropdown = open && (model.options.length > 0 || Boolean(model.search.q));

  return (
    <div className={cn("relative w-full max-w-[480px]", className)}>
      <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <input
        ref={inputRef}
        role="combobox"
        aria-label="חיפוש"
        aria-expanded={showDropdown}
        aria-controls={listId}
        aria-activedescendant={showDropdown && model.options[activeIndex] ? `${listId}-${activeIndex}` : undefined}
        autoComplete="off"
        value={query}
        placeholder={PLACEHOLDER}
        onChange={(event) => {
          setQuery(event.target.value);
          setActiveIndex(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(event) => keyHandler(model.options, activeIndex, setActiveIndex, select, close)(event)}
        className={cn("h-10 w-full rounded-md border border-input bg-background pe-16 ps-9 text-sm placeholder:text-muted-foreground", "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}
      />
      <span className="pointer-events-none absolute end-2 top-1/2 flex -translate-y-1/2 items-center gap-1">
        {model.search.searching ? <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" aria-label="מחפש…" /> : null}
        {!query ? <kbd className="rounded border bg-sunken px-1.5 font-sans text-[11px] text-muted-foreground">Ctrl K</kbd> : null}
      </span>
      {showDropdown ? (
        <div
          className="absolute start-0 top-full z-50 mt-1 max-h-[min(70dvh,560px)] w-[560px] max-w-[calc(100vw-280px)] overflow-y-auto rounded-lg border bg-popover text-popover-foreground shadow-xl"
          onMouseDown={(event) => event.preventDefault()}
        >
          <ResultsList model={model} activeIndex={activeIndex} setActiveIndex={setActiveIndex} onSelect={select} onReport={report} listId={listId} />
        </div>
      ) : null}
    </div>
  );
}

/* ---------- Phone full-screen overlay ---------- */

function SearchOverlay({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const listId = useId();
  const model = useSearchModel(query, 8, true);
  const { select, report } = useSelectHandlers(onClose);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  // Portalled to <body>: the sticky phone header uses backdrop-blur, and a backdrop-filter ancestor becomes the
  // containing block of `position: fixed`, which would trap the overlay inside the 52px header.
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="חיפוש" dir="rtl" className="fixed inset-0 z-[60] flex flex-col bg-background text-foreground">
      <div className="flex h-[52px] shrink-0 items-center gap-2 border-b px-2">
        <button type="button" onClick={onClose} aria-label="סגירת החיפוש" className={cn("flex h-11 w-11 items-center justify-center rounded-md", tokens.focusRing)}>
          <ArrowRight className="h-5 w-5" />
        </button>
        <div className="relative flex-1">
          <input
            autoFocus
            role="combobox"
            aria-label="חיפוש"
            aria-expanded
            aria-controls={listId}
            aria-activedescendant={model.options[activeIndex] ? `${listId}-${activeIndex}` : undefined}
            autoComplete="off"
            inputMode={/^\d+$/.test(query) ? "numeric" : "search"}
            enterKeyHint="search"
            value={query}
            placeholder={PLACEHOLDER}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(event) => keyHandler(model.options, activeIndex, setActiveIndex, select, onClose)(event)}
            className="h-11 w-full rounded-md bg-muted/60 pe-10 ps-3 text-[16px] placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          {query ? (
            <button type="button" aria-label="ניקוי" onClick={() => setQuery("")} className="absolute end-0 top-0 flex h-11 w-11 items-center justify-center text-muted-foreground">
              {model.search.searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
            </button>
          ) : null}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-[env(safe-area-inset-bottom)]">
        {!query && model.options.length === 0 ? <p className="px-4 py-6 text-[14px] text-muted-foreground">עדיין אין לקוחות אחרונים. חפשו לקוח.</p> : null}
        <ResultsList model={model} activeIndex={activeIndex} setActiveIndex={setActiveIndex} onSelect={select} onReport={report} listId={listId} phone />
      </div>
    </div>,
    document.body,
  );
}

export function GlobalSearch({ variant, className }: { variant: "field" | "icon" | "hero"; className?: string }) {
  const [open, setOpen] = useState(false);
  if (variant === "field") return <SearchField className={className} />;
  return (
    <>
      {variant === "icon" ? (
        <button type="button" aria-label="חיפוש" onClick={() => setOpen(true)} className={cn("flex h-11 w-11 items-center justify-center rounded-md hover:bg-accent", tokens.focusRing, className)}>
          <Search className="h-5 w-5" />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={cn("flex h-12 w-full items-center gap-2 rounded-lg border border-input bg-background px-4 text-start text-[16px] text-muted-foreground shadow-sm hover:bg-accent/40", tokens.focusRing, className)}
        >
          <Search className="h-5 w-5 shrink-0" aria-hidden />
          <span className="truncate">חיפוש לקוח או פק״ע</span>
        </button>
      )}
      {open ? <SearchOverlay onClose={() => setOpen(false)} /> : null}
    </>
  );
}
