"use client";

import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Loader2, Lock, Plus, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useSalesSession } from "@/lib/sales/use-sales-session";
import { useOverlay } from "@/lib/sales/overlay-links";
import { ownerLine } from "@/lib/sales/labels";
import { useRecentCustomers } from "@/lib/sales/data/recent-customers";
import { nameMatches, type Hit } from "@/lib/sales/data/search";
import { CodeChip } from "./cells";
import { OwnerBadge } from "./pills";
import { useCustomerSearch } from "./use-customer-search";
import { tokens } from "./tokens";

/**
 * Customer picker/filter (spec §3.3). From 1 letter, 250ms debounce, apostrophe-normalised; groups "שלי" then
 * "לקוחות אחרים" (≤8 options in all, name/code matches first). Owner on every row; a lock on others' customers for reps.
 * Keyboard ↑↓ Enter Esc. Never blocks typing.
 */

export type CustomerComboboxProps = {
  mode: "pick" | "filter";
  value?: Hit | null;
  onChange: (hit: Hit | null) => void;
  placeholder?: string;
  /** Adds "+ לקוח חדש: '{q}'" (needs sales_client_manage). */
  allowCreate?: boolean;
  /** Override what "+ לקוח חדש" does (default: open the NewClient overlay). */
  onCreate?: (name: string) => void;
  autoFocus?: boolean;
  /** Recent customers before typing. */
  showRecent?: boolean;
  className?: string;
  id?: string;
  /** compact = a 32px desktop control for a 44px toolbar row (R11); default = 40px. Phone stays 48px. */
  size?: "default" | "compact";
};

const MAX_OPTIONS = 8;

type Option = { kind: "hit"; hit: Hit; group: "mine" | "others" | "recent" } | { kind: "create"; name: string };

export function CustomerCombobox({ mode, value, onChange, placeholder, allowCreate, onCreate, autoFocus, showRecent, className, id, size = "default" }: CustomerComboboxProps) {
  const compact = size === "compact";
  const session = useSalesSession();
  const overlay = useOverlay();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const search = useCustomerSearch(query);
  const recent = useRecentCustomers(6);
  const canCreate = Boolean(allowCreate && session.canManageClients);

  const options = useMemo<Option[]>(() => {
    if (!search.q) return showRecent ? recent.customers.map((hit) => ({ kind: "hit" as const, hit, group: "recent" as const })) : [];
    const out: Option[] = [];
    // ≤8 options matched on the query (spec §4.5, A3): own customers first, then others fill the rest.
    const matched = nameMatches([...(search.customers?.mine ?? []), ...(search.customers?.others ?? [])], search.q);
    const mine = matched.filter((hit) => hit.is_mine).slice(0, MAX_OPTIONS);
    const others = matched.filter((hit) => !hit.is_mine).slice(0, MAX_OPTIONS - mine.length);
    for (const hit of mine) out.push({ kind: "hit", hit, group: "mine" });
    for (const hit of others) out.push({ kind: "hit", hit, group: "others" });
    if (canCreate && search.q.length >= 2) out.push({ kind: "create", name: search.q });
    return out;
  }, [search.q, search.customers, showRecent, recent.customers, canCreate]);

  const select = (option: Option | undefined) => {
    if (!option) return;
    if (option.kind === "create") {
      setOpen(false);
      if (onCreate) onCreate(option.name);
      else overlay.open("newClient", { name: option.name });
      return;
    }
    onChange(option.hit);
    setQuery("");
    setOpen(false);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setActiveIndex((index) => Math.min(options.length - 1, index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => Math.max(0, index - 1));
    } else if (event.key === "Enter") {
      if (open && options[activeIndex]) {
        event.preventDefault();
        select(options[activeIndex]);
      }
    } else if (event.key === "Escape") {
      if (open) {
        event.stopPropagation();
        setOpen(false);
      }
    }
  };

  if (value) {
    return (
      <div className={cn("flex min-h-12 items-center gap-2 rounded-md border border-input bg-background px-3", compact ? "lg:min-h-8 lg:py-0" : "lg:min-h-10", className)}>
        <span className="min-w-0 flex-1 truncate text-[15px] lg:text-sm">
          {mode === "filter" ? "לקוח: " : null}
          <span className="font-medium">{value.name}</span>
        </span>
        <CodeChip code={value.code} />
        <button
          type="button"
          onClick={() => {
            onChange(null);
            requestAnimationFrame(() => inputRef.current?.focus());
          }}
          aria-label={mode === "filter" ? "הסרת סינון לקוח" : "החלפת לקוח"}
          className={cn("flex min-h-11 items-center gap-1 rounded px-2 text-[13px] text-primary hover:bg-accent", compact ? "lg:min-h-7" : "lg:min-h-8", tokens.focusRing)}
        >
          {mode === "filter" ? <X className="h-4 w-4" aria-hidden /> : "החלפה"}
        </button>
      </div>
    );
  }

  const groupStart = (index: number) => {
    const option = options[index];
    if (option?.kind !== "hit") return null;
    const previous = options[index - 1];
    if (previous?.kind === "hit" && previous.group === option.group) return null;
    return option.group === "mine" ? "שלי" : option.group === "others" ? "לקוחות אחרים" : "אחרונים";
  };

  const showList = open && (options.length > 0 || search.q.length > 0);
  const noResults = search.q && search.hasResultFor && !search.searching && options.filter((o) => o.kind === "hit").length === 0;

  return (
    <div className={cn("relative", className)}>
      <div className="relative">
        <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input
          ref={inputRef}
          id={id}
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList && options[activeIndex] ? `${listId}-${activeIndex}` : undefined}
          autoFocus={autoFocus}
          autoComplete="off"
          value={query}
          placeholder={placeholder ?? (mode === "filter" ? "לקוח: הכל" : "על מי מדווחים?")}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={handleKeyDown}
          className={cn(
            "h-12 w-full rounded-md border border-input bg-background pe-10 ps-9",
            tokens.input,
            compact ? "lg:h-8 lg:text-[13px]" : "lg:h-10",
            "placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          )}
        />
        {search.searching ? (
          <span className="absolute end-3 top-1/2 flex -translate-y-1/2 items-center gap-1 text-[12px] text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            <span className="sr-only">מחפש…</span>
          </span>
        ) : null}
      </div>
      {showList ? (
        <ul
          id={listId}
          role="listbox"
          className="absolute inset-x-0 top-full z-50 mt-1 max-h-[min(60dvh,420px)] overflow-y-auto rounded-md border bg-popover py-1 text-popover-foreground shadow-lg"
          onMouseDown={(event) => event.preventDefault()}
        >
          {search.searching && !search.customers ? <li className="px-3 py-2.5 text-[14px] text-muted-foreground">מחפש…</li> : null}
          {search.error ? <li className="px-3 py-2.5 text-[14px]">החיפוש לא זמין כרגע.</li> : null}
          {noResults ? <li className="px-3 py-2.5 text-[14px] text-muted-foreground">לא מצאנו &apos;{search.q}&apos;.</li> : null}
          {options.map((option, index) => {
            const heading = groupStart(index);
            const active = index === activeIndex;
            return (
              <li key={option.kind === "hit" ? `${option.group}-${option.hit.client_ref}` : "create"} role="presentation">
                {heading ? <p className="px-3 pb-1 pt-2 text-[12px] font-medium text-muted-foreground">{heading}</p> : null}
                <div
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={active}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => select(option)}
                  className={cn("flex min-h-12 cursor-pointer items-center gap-2 px-3 py-1.5 text-[15px] lg:min-h-10 lg:text-sm", active && "bg-accent")}
                >
                  {option.kind === "create" ? (
                    <span className="flex items-center gap-1.5 text-primary"><Plus className="h-4 w-4" aria-hidden />לקוח חדש: &apos;{option.name}&apos;</span>
                  ) : (
                    <>
                      <span className="min-w-0 flex-1 truncate">{option.hit.name}</span>
                      <CodeChip code={option.hit.code} />
                      {option.hit.is_mine ? (
                        <OwnerBadge mine />
                      ) : option.hit.owner_name ? (
                        <span className="flex shrink-0 items-center gap-1 text-[12px] text-muted-foreground">
                          {ownerLine(option.hit.owner_name)}
                          {!session.isManager ? <Lock className="h-3 w-3" aria-label="לקוח של נציג אחר" /> : null}
                        </span>
                      ) : null}
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
