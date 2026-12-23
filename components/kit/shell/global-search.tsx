"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import { ArrowRight, Loader2, Search, X } from "lucide-react";
import { usePortal } from "@/contexts/PortalContext";
import { canAccessHrRole } from "@/lib/auth/hr-access";
import { activeNavKey } from "@/lib/nav/app-nav";
import { chipsForScreen } from "@/lib/ai/screen-registry";
import { runSearch, SEARCH_GROUP_LABELS, SEARCH_PLACEHOLDER, type SearchHit } from "@/lib/search/providers";
import { cn } from "@/lib/utils";
import { tokens } from "@/components/kit/tokens";
import { useAssistantDock } from "@/components/ai/assistant-dock";
import { useCurrentScreenContext } from "@/components/ai/use-assistant-screen-context";

/**
 * Portal global search (admin spec §2.5): search and ask are one field. Before typing: "במסך הזה" (the screen's ✦
 * chips, ≤3) and "אחרונים" (last 5 questions or records). Groups by role: עבודות · לקוחות · ספקים · עובדים ·
 * שורות רכש · מסכים, and always last "✦ שאלו: "{q}"". Enter opens an exact record match, otherwise asks ✦.
 * `/` and Ctrl/⌘ K focus the field. `field` = desktop top bar; `icon` = phone header button → full-screen search.
 */

type Option =
  | { kind: "hit"; hit: SearchHit }
  | { kind: "recent"; recent: Recent }
  | { kind: "chip"; label: string; prompt: string }
  | { kind: "ask"; q: string };

type Recent = { kind: "question" | "record"; label: string; href?: string };

const RECENT_KEY = "gestelit:search:recent";

const readRecent = (userId: string): Recent[] => {
  try {
    const raw = window.localStorage.getItem(`${RECENT_KEY}:${userId}`);
    const parsed = raw ? (JSON.parse(raw) as Recent[]) : [];
    return Array.isArray(parsed) ? parsed.slice(0, 5) : [];
  } catch {
    return [];
  }
};
const pushRecent = (userId: string, recent: Recent) => {
  try {
    const next = [recent, ...readRecent(userId).filter((item) => item.label !== recent.label)].slice(0, 5);
    window.localStorage.setItem(`${RECENT_KEY}:${userId}`, JSON.stringify(next));
  } catch {
    // Storage blocked: no recents.
  }
};

function useSearch(query: string) {
  const { user } = usePortal();
  const role = user?.portal_role ?? null;
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const q = query.trim();

  useEffect(() => {
    if (!role || q.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setSearching(true);
      runSearch(q, { role, hr: canAccessHrRole(role), signal: controller.signal })
        .then((result) => {
          if (!controller.signal.aborted) setHits(result);
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, role]);

  return { hits: q.length >= 2 ? hits : [], searching: q.length >= 2 && searching, q, role, userId: user?.id ?? "anon" };
}

function useOptions(query: string) {
  const pathname = usePathname() || "/admin";
  const search = useSearch(query);
  const canAsk = Boolean(useAssistantDock().available);
  const context = useCurrentScreenContext(pathname);
  // Re-read on every keystroke so a question asked a moment ago shows up (client-only: the list renders on focus).
  const recents = useMemo(() => (typeof window === "undefined" ? [] : readRecent(search.userId)), [search.userId, query]); // eslint-disable-line react-hooks/exhaustive-deps

  const options = useMemo<Option[]>(() => {
    if (!search.q) {
      const chips = canAsk && search.role
        ? chipsForScreen(activeNavKey(pathname), {
          role: search.role,
          counts: (context.counts as Record<string, number> | undefined) ?? {},
          filters: (context.filters as Record<string, string> | undefined) ?? {},
        }).filter((chip) => chip.kind === "ask").slice(0, 3)
        : [];
      return [
        ...chips.map((chip) => ({ kind: "chip" as const, label: chip.label, prompt: chip.prompt || chip.label })),
        ...recents.filter((recent) => canAsk || recent.kind === "record").map((recent) => ({ kind: "recent" as const, recent })),
      ];
    }
    return [...search.hits.map((hit) => ({ kind: "hit" as const, hit })), ...(canAsk ? [{ kind: "ask" as const, q: search.q }] : [])];
  }, [canAsk, search.q, search.hits, search.role, recents, pathname, context.counts, context.filters]);

  return { ...search, canAsk, options };
}

function OptionList({ options, activeIndex, setActiveIndex, onSelect, listId, searching, q }: {
  options: Option[];
  activeIndex: number;
  setActiveIndex: (index: number) => void;
  onSelect: (option: Option) => void;
  listId: string;
  searching: boolean;
  q: string;
}) {
  const heading = (index: number) => {
    const option = options[index];
    const previous = options[index - 1];
    if (option.kind === "chip") return previous?.kind === "chip" ? null : "במסך הזה";
    if (option.kind === "recent") return previous?.kind === "recent" ? null : "אחרונים";
    if (option.kind === "hit") return previous?.kind === "hit" && previous.hit.group === option.hit.group ? null : SEARCH_GROUP_LABELS[option.hit.group];
    return previous ? "divider" : null;
  };
  return (
    <ul id={listId} role="listbox" aria-label="תוצאות חיפוש" className="py-1">
      {q && searching && !options.some((option) => option.kind === "hit") ? <li className="px-4 py-2 text-[13px] text-ink-3">מחפש…</li> : null}
      {options.map((option, index) => {
        const head = heading(index);
        const active = index === activeIndex;
        const rowClass = cn("flex min-h-10 cursor-pointer items-center gap-2 px-4 text-[13px]", active && "bg-sunken");
        return (
          <li key={`${option.kind}-${index}`} role="presentation">
            {head === "divider" ? <div className="my-1 border-t" /> : head ? <p className="px-4 pb-1 pt-2 text-[12px] font-semibold text-ink-3">{head}</p> : null}
            <div id={`${listId}-${index}`} role="option" aria-selected={active} className={rowClass} onMouseEnter={() => setActiveIndex(index)} onClick={() => onSelect(option)}>
              {option.kind === "hit" ? (
                <>
                  <span className="min-w-0 flex-1 truncate">{option.hit.label}</span>
                  {option.hit.meta ? <span className="shrink-0 truncate text-[12px] text-muted-foreground">{option.hit.meta}</span> : null}
                </>
              ) : option.kind === "recent" ? (
                <>
                  {option.recent.kind === "question" ? <span aria-hidden className="text-primary">✦</span> : null}
                  <span className="min-w-0 flex-1 truncate">{option.recent.label}</span>
                </>
              ) : option.kind === "chip" ? (
                <>
                  <span aria-hidden className="text-primary">✦</span>
                  <span className="min-w-0 flex-1 truncate">{option.label}</span>
                </>
              ) : (
                <>
                  <span aria-hidden className="text-primary">✦</span>
                  <span className="min-w-0 flex-1 truncate">שאלו: &quot;{option.q}&quot;</span>
                </>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function useSelect(userId: string, onDone: () => void) {
  const router = useRouter();
  const dock = useAssistantDock();
  return (option: Option) => {
    if (!dock.available && option.kind !== "hit" && !(option.kind === "recent" && option.recent.href)) return;
    onDone();
    if (option.kind === "hit") {
      pushRecent(userId, { kind: "record", label: option.hit.label, href: option.hit.href });
      router.push(option.hit.href);
    } else if (option.kind === "recent") {
      if (option.recent.href) router.push(option.recent.href);
      else dock.ask({ prompt: option.recent.label });
    } else if (option.kind === "chip") {
      dock.ask({ prompt: option.prompt, label: option.label });
    } else {
      pushRecent(userId, { kind: "question", label: option.q });
      dock.ask({ prompt: option.q });
    }
  };
}

/**
 * The row Enter opens when the user has not moved the highlight: the first exact match (a job number, a customer or
 * supplier code, an invoice number, a screen's own name), otherwise the last row "✦ שאלו". Before typing: the first row.
 */
function defaultOptionIndex(options: Option[], q: string): number {
  if (!q.trim()) return 0;
  const exact = options.findIndex((option) => option.kind === "hit" && option.hit.exact);
  return exact >= 0 ? exact : options.at(-1)?.kind === "ask" ? options.length - 1 : 0;
}

function keyHandler(options: Option[], activeIndex: number, setActiveIndex: (index: number) => void, select: (option: Option) => void, onEscape: () => void, q: string) {
  return (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex(Math.min(options.length - 1, activeIndex + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex(Math.max(0, activeIndex - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      // Enter opens the highlighted row (an exact match by default); the last row, or no rows, sends the text to ✦.
      const highlighted = options[activeIndex];
      if (highlighted) select(highlighted);
      else if (q.trim()) select({ kind: "ask", q: q.trim() });
    } else if (event.key === "Escape") {
      event.preventDefault();
      onEscape();
    }
  };
}

/** Highlight state: null = follow the default row as results arrive; a number once the user moves it. */
function useActiveIndex(options: Option[], q: string) {
  const [picked, setPicked] = useState<number | null>(null);
  const index = picked !== null && picked < options.length ? picked : defaultOptionIndex(options, q);
  return { activeIndex: index, setActiveIndex: (next: number) => setPicked(next), resetActive: () => setPicked(null) };
}

function SearchField({ className }: { className?: string }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const model = useOptions(query);
  const { activeIndex, setActiveIndex, resetActive } = useActiveIndex(model.options, model.q);
  const close = () => {
    setOpen(false);
    setQuery("");
    resetActive();
    inputRef.current?.blur();
  };
  const select = useSelect(model.userId, close);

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

  const showDropdown = open && model.options.length > 0;

  return (
    <div className={cn("relative w-full max-w-[520px]", className)}>
      <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" aria-hidden />
      <input
        ref={inputRef}
        role="combobox"
        aria-label={model.canAsk ? "חיפוש או שאלה" : "חיפוש"}
        aria-expanded={showDropdown}
        aria-controls={listId}
        aria-activedescendant={showDropdown && model.options[activeIndex] ? `${listId}-${activeIndex}` : undefined}
        autoComplete="off"
        value={query}
        placeholder={model.canAsk ? SEARCH_PLACEHOLDER : "חיפוש במערכת"}
        onChange={(event) => {
          setQuery(event.target.value);
          resetActive();
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(event) => keyHandler(model.options, activeIndex, setActiveIndex, select, close, query)(event)}
        className="h-9 w-full rounded-lg border border-border bg-sunken/60 transition-colors focus-visible:bg-card pe-20 ps-9 text-[13px] placeholder:text-ink-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <span className="pointer-events-none absolute end-2 top-1/2 flex -translate-y-1/2 items-center gap-1">
        {model.searching ? <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-3" aria-label="מחפש…" /> : null}
        {!query ? <kbd className="rounded border bg-card px-1.5 font-sans text-[11px] text-muted-foreground">Ctrl K</kbd> : null}
      </span>
      {showDropdown ? (
        <div className="absolute start-0 top-full z-50 mt-1 max-h-[min(70dvh,520px)] w-full min-w-[420px] overflow-y-auto rounded-lg border bg-popover text-popover-foreground shadow-float" onMouseDown={(event) => event.preventDefault()}>
          <OptionList options={model.options} activeIndex={activeIndex} setActiveIndex={setActiveIndex} onSelect={select} listId={listId} searching={model.searching} q={model.q} />
        </div>
      ) : null}
    </div>
  );
}

function SearchOverlay({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState("");
  const listId = useId();
  const model = useOptions(query);
  const { activeIndex, setActiveIndex, resetActive } = useActiveIndex(model.options, model.q);
  const select = useSelect(model.userId, onClose);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="חיפוש" dir="rtl" className="fixed inset-0 z-[60] flex flex-col bg-background text-foreground">
      <div className="flex h-[52px] shrink-0 items-center gap-2 border-b bg-card px-2">
        <button type="button" onClick={onClose} aria-label="סגירת החיפוש" className={cn("flex h-11 w-11 items-center justify-center rounded-md", tokens.focusRing)}>
          <ArrowRight className="h-5 w-5" />
        </button>
        <div className="relative flex-1">
          <input
            autoFocus
            role="combobox"
            aria-label={model.canAsk ? "חיפוש או שאלה" : "חיפוש"}
            aria-expanded
            aria-controls={listId}
            autoComplete="off"
            inputMode={/^\d+$/.test(query) ? "numeric" : "search"}
            enterKeyHint="search"
            value={query}
            placeholder={model.canAsk ? "חיפוש או שאלה" : "חיפוש במערכת"}
            onChange={(event) => {
              setQuery(event.target.value);
              resetActive();
            }}
            onKeyDown={(event) => keyHandler(model.options, activeIndex, setActiveIndex, select, onClose, query)(event)}
            className="h-11 w-full rounded-md bg-sunken pe-10 ps-3 text-[16px] placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          {query ? (
            <button type="button" aria-label="ניקוי" onClick={() => { setQuery(""); resetActive(); }} className="absolute end-0 top-0 flex h-11 w-11 items-center justify-center text-muted-foreground">
              {model.searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
            </button>
          ) : null}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto bg-card pb-[env(safe-area-inset-bottom)]">
        <OptionList options={model.options} activeIndex={activeIndex} setActiveIndex={setActiveIndex} onSelect={select} listId={listId} searching={model.searching} q={model.q} />
      </div>
    </div>,
    document.body,
  );
}

export function GlobalSearch({ variant, className }: { variant: "field" | "icon"; className?: string }) {
  const [open, setOpen] = useState(false);
  if (variant === "field") return <SearchField className={className} />;
  return (
    <>
      <button type="button" aria-label="חיפוש" onClick={() => setOpen(true)} className={cn("flex h-11 w-11 items-center justify-center rounded-md hover:bg-sunken", tokens.focusRing, className)}>
        <Search className="h-5 w-5" strokeWidth={1.75} />
      </button>
      {open ? <SearchOverlay onClose={() => setOpen(false)} /> : null}
    </>
  );
}
