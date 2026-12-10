"use client";

import { useCallback, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";

/**
 * Small pieces shared by the floor-configuration screens of package P2b (דיווחי רצפה, תחנות, עובדים, מסלולים,
 * הודעות). They live here, not in the kit, because the kit is import-only for packages (spec §7.0).
 *  - RowMenu: the row "⋯" (H4 / R2: at most one visible text action per row, the rest here, never a trash icon).
 *  - ConfirmDialog: the confirm step for destructive or irreversible actions (archive-first wording).
 *  - useUrlParams: read and replace URL params (R13: every filter and tab is in the URL).
 */

export type RowMenuItem = {
  label: string;
  onSelect?: () => void;
  href?: string;
  /** Destructive: red text, last in the list. */
  danger?: boolean;
  hidden?: boolean;
  disabled?: boolean;
};

export function RowMenu({ items, label = "פעולות נוספות", className }: { items: RowMenuItem[]; label?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  const visible = items.filter((item) => !item.hidden);
  if (!visible.length) return null;

  const menuItems = () => Array.from(listRef.current?.querySelectorAll<HTMLElement>("[role=menuitem]:not([disabled])") ?? []);
  const handleKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const all = menuItems();
    if (!all.length) return;
    const index = all.indexOf(document.activeElement as HTMLElement);
    let next = -1;
    if (event.key === "ArrowDown") next = index < 0 ? 0 : (index + 1) % all.length;
    else if (event.key === "ArrowUp") next = index <= 0 ? all.length - 1 : index - 1;
    if (next < 0) return;
    event.preventDefault();
    all[next].focus();
  };

  const itemClass = "flex min-h-10 w-full items-center rounded px-2 text-start text-[14px] outline-none hover:bg-accent focus-visible:bg-accent disabled:opacity-50 lg:min-h-9 lg:text-[13px]";

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          data-row-stop
          aria-label={label}
          aria-haspopup="menu"
          // lg: a 28px trigger with -4px block margins, so it never grows a 36px compact row (§3.2).
          className={cn("h-11 w-11 text-ink-3 hover:text-foreground lg:-my-1 lg:h-7 lg:w-7", className)}
          onClick={(event) => event.stopPropagation()}
        >
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        dir="rtl"
        align="end"
        className="w-56 p-1"
        data-row-stop
        onClick={(event) => event.stopPropagation()}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          menuItems()[0]?.focus();
        }}
      >
        <ul ref={listRef} role="menu" aria-label={label} onKeyDown={handleKeyDown}>
          {visible.map((item) => (
            <li key={item.label} role="none">
              {item.href ? (
                <a href={item.href} role="menuitem" tabIndex={-1} onClick={() => setOpen(false)} className={cn(itemClass, item.danger && "text-late")}>{item.label}</a>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  disabled={item.disabled}
                  onClick={() => {
                    setOpen(false);
                    item.onSelect?.();
                  }}
                  className={cn(itemClass, item.danger && "text-late")}
                >
                  {item.label}
                </button>
              )}
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

export function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel, cancelLabel = "ביטול", danger, busy, onConfirm, children }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
  children?: ReactNode;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent dir="rtl">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description ? <AlertDialogDescription>{description}</AlertDialogDescription> : null}
        </AlertDialogHeader>
        {children}
        <AlertDialogFooter className="gap-2">
          <AlertDialogCancel disabled={busy}>{cancelLabel}</AlertDialogCancel>
          <AlertDialogAction
            disabled={busy}
            onClick={(event) => {
              event.preventDefault();
              void onConfirm();
            }}
            className={cn(danger && "bg-transparent text-late shadow-none ring-1 ring-inset ring-late/40 hover:bg-late-tint")}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Read URL params and replace them (scroll kept, history not grown). `null` / "" removes a param. */
export function useUrlParams() {
  const router = useRouter();
  const pathname = usePathname() || "/";
  const searchParams = useSearchParams();
  const get = useCallback((key: string) => searchParams?.get(key) ?? null, [searchParams]);
  const set = useCallback(
    (changes: Record<string, string | null | undefined>) => {
      const next = new URLSearchParams(searchParams?.toString() ?? "");
      for (const [key, value] of Object.entries(changes)) {
        if (value === null || value === undefined || value === "") next.delete(key);
        else next.set(key, value);
      }
      const query = next.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams],
  );
  return { get, set, searchParams };
}

/** A plain, native select styled like the kit inputs (h-10 phone / h-8 toolbar, 16px on phone). */
const ALL = "__all__";

export function ToolbarSelect({ value, onChange, options, ariaLabel, allLabel, className }: {
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  ariaLabel: string;
  /** Label of the empty value ("כל התחנות"). */
  allLabel: string;
  className?: string;
}) {
  // The kit Select, the same control as the jobs board's filters (one toolbar filter style in the area).
  // Radix Select has no empty value, so "all" travels as a sentinel and leaves as "".
  return (
    <Select value={value || ALL} onValueChange={(next) => onChange(next === ALL ? "" : next)}>
      <SelectTrigger
        aria-label={ariaLabel}
        className={cn("h-10 w-auto min-w-[9rem] max-w-[220px] gap-2 lg:h-8", value && "border-primary/50 text-primary", className)}
      >
        <SelectValue placeholder={allLabel} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{allLabel}</SelectItem>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
