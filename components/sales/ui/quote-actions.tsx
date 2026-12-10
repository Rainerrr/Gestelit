"use client";

import { useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { updateQuote, type QuoteAction } from "@/lib/sales/data/quotes";
import { SalesApiError } from "@/lib/sales/fetcher";
import { useToast } from "./toast";

/**
 * The three quote one-taps (spec §3.3, RP6; always visible): נכנסה עבודה · לא נסגר · דחה ליומיים.
 * Optimistic: onDone fires at once (the row collapses), the PATCH follows; toast "סומן: …" with ביטול (= reopen).
 * Pass `since` (the quote's status_changed_at) so ביטול restores the waiting clock: the days count stays as it was.
 * A failed PATCH (e.g. 403 for a manager on another rep's quote) shows "אין הרשאה לעדכן" and calls onRestore.
 * `layout="menu"` (admin H4, ≤1 visible row action; e.g. the manager's team list): "נכנסה עבודה" stays visible and
 * the other two move into ⋯. The default keeps the three one-taps (the rep's own lists).
 */

const ACTIONS: { action: Exclude<QuoteAction, "reopen">; label: string; done: string }[] = [
  { action: "won", label: "נכנסה עבודה", done: "סומן: נכנסה עבודה" },
  { action: "lost", label: "לא נסגר", done: "סומן: לא נסגר" },
  { action: "snooze", label: "דחה ליומיים", done: "נדחה ליומיים" },
];

export function QuoteActions({ quoteId, since, onDone, onRestore, size = "md", layout = "buttons", className }: {
  quoteId: string;
  /** The quote's status_changed_at before the tap; ביטול puts it back (days waiting unchanged). */
  since?: string | null;
  onDone?: (action: QuoteAction) => void;
  /** Called when the change failed or was undone, so the row can come back. */
  onRestore?: () => void;
  size?: "sm" | "md";
  layout?: "buttons" | "menu";
  className?: string;
}) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const run = async (action: Exclude<QuoteAction, "reopen">, done: string) => {
    setBusy(true);
    onDone?.(action);
    try {
      await updateQuote(quoteId, action);
      toast({
        text: done,
        actions: [{
          label: "ביטול",
          onClick: () => {
            updateQuote(quoteId, "reopen", null, { since }).then(() => onRestore?.(), (error: unknown) => {
              toast({ text: error instanceof SalesApiError ? error.message : "הפעולה נכשלה", tone: "danger" });
            });
          },
        }],
      });
    } catch (error) {
      onRestore?.();
      toast({ text: error instanceof SalesApiError ? error.message : "הפעולה נכשלה. נסו שוב.", tone: "danger" });
    } finally {
      setBusy(false);
    }
  };

  if (layout === "menu") {
    const [primary, ...rest] = ACTIONS;
    return (
      <div className={cn("flex items-center gap-1.5", className)} data-row-stop onClick={(event) => event.stopPropagation()}>
        <Button type="button" variant="outline" disabled={busy} onClick={() => void run(primary.action, primary.done)} className="h-11 px-3 text-[14px] text-primary lg:h-8 lg:px-2.5 lg:text-[13px]">
          {primary.label}
        </Button>
        <Popover open={menuOpen} onOpenChange={setMenuOpen}>
          <PopoverTrigger asChild>
            <Button type="button" variant="ghost" size="icon" disabled={busy} className="h-11 w-11 lg:h-8 lg:w-8" aria-label="עוד פעולות להצעה">
              <MoreHorizontal />
            </Button>
          </PopoverTrigger>
          <PopoverContent dir="rtl" align="end" className="w-44 p-1">
            <ul role="menu" aria-label="עוד פעולות להצעה">
              {rest.map(({ action, label, done }) => (
                <li key={action} role="none">
                  <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); void run(action, done); }} className="flex min-h-10 w-full items-center rounded px-2 text-start text-[14px] hover:bg-accent focus-visible:bg-accent focus-visible:outline-none">
                    {label}
                  </button>
                </li>
              ))}
            </ul>
          </PopoverContent>
        </Popover>
      </div>
    );
  }

  return (
    <div className={cn("grid grid-cols-3 gap-2 lg:flex lg:flex-wrap lg:gap-1.5", className)} data-row-stop onClick={(event) => event.stopPropagation()}>
      {ACTIONS.map(({ action, label, done }) => (
        <Button
          key={action}
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => void run(action, done)}
          className={cn(
            "h-11 px-2 text-[14px]",
            size === "sm" ? "lg:h-8 lg:px-2.5 lg:text-[12px]" : "lg:h-9 lg:px-3 lg:text-[13px]",
            action === "won" && "text-primary",
          )}
        >
          {label}
        </Button>
      ))}
    </div>
  );
}
