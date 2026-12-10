"use client";

import { useState } from "react";
import Link from "next/link";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { useOverlay } from "@/lib/sales/overlay-links";
import { useSalesSession } from "@/lib/sales/use-sales-session";
import { daysText, money, relative } from "@/lib/sales/format";
import { SalesApiError } from "@/lib/sales/fetcher";
import { markFollowUpDone, restoreFollowUp, snoozeFollowUp, type FollowUpItem } from "@/lib/sales/data/followups";
import { clientRefOf } from "@/lib/sales/data/activity";
import type { QuoteView } from "@/lib/sales/data/quotes";
import { DueDot, Pill } from "./pills";
import { QuoteActions } from "./quote-actions";
import { useToast } from "./toast";
import { tokens } from "./tokens";

/**
 * A to-do row on Today / Team (spec §3.3). Follow-up: customer, due pill, note line, "דווח" (with resolves)
 * + ⋯ (טופל · דחה למחר · דחה לשבוע · פתיחת הלקוח). Quote: customer, "הצעה {מס׳} · {סכום} · {n} ימים בלי תשובה"
 * (daysText: "יום אחד", "יומיים"; "נשלחה היום" at 0)
 * and the three quote buttons. Optimistic collapse + toast with undo.
 */

type FollowUpProps = { kind: "followup"; item: FollowUpItem };
type QuoteProps = { kind: "quote"; item: QuoteView };

export type TaskRowProps = (FollowUpProps | QuoteProps) & {
  showRep?: boolean;
  /** Override the "דווח" action (default: open the report with client + resolves). */
  onReport?: (item: FollowUpItem) => void;
  /** Called after the row was resolved (done / snoozed / quote decided). */
  onResolved?: (id: string) => void;
  /** Quotes: "menu" = one visible action + ⋯ (admin H4, manager lists); default = the three one-taps. */
  quoteActions?: "buttons" | "menu";
  className?: string;
};

const customerHref = (ref: string | null) => (ref ? `/sales/clients/${encodeURIComponent(ref)}` : null);

/**
 * The customer name is the row's link, stretched over the whole row (spec §4.2 "row → customer", H4/H8): the row
 * needs `relative`, and the row's own buttons sit above the stretched area (`relative z-[1]`).
 */
function CustomerLink({ name, href }: { name: string; href: string | null }) {
  if (!href) return <span className="truncate font-medium">{name}</span>;
  return <Link href={href} className={cn("truncate font-medium after:absolute after:inset-0 hover:underline", tokens.focusRing)}>{name}</Link>;
}

function FollowUpRow({ item, showRep, onReport, onResolved, className }: FollowUpProps & Omit<TaskRowProps, "kind" | "item">) {
  const overlay = useOverlay();
  const session = useSalesSession();
  const { toast } = useToast();
  const [hidden, setHidden] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const href = customerHref(item.clientRef);
  if (hidden) return null;

  const previous = { dueDate: item.dueDate, status: item.status };
  const act = async (run: () => Promise<void>, text: string) => {
    setMenuOpen(false);
    setHidden(true);
    try {
      await run();
      onResolved?.(item.id);
      toast({
        text,
        actions: [{
          label: "ביטול",
          onClick: () => {
            restoreFollowUp(item.id, previous).then(() => setHidden(false), () => toast({ text: "הביטול נכשל", tone: "danger" }));
          },
        }],
      });
    } catch (error) {
      setHidden(false);
      toast({ text: error instanceof SalesApiError && error.status === 404 ? "אפשר לעדכן רק חזרות שרשמת" : "הפעולה נכשלה. נסו שוב.", tone: "danger" });
    }
  };

  const dueText = item.due === "late" ? `הייתה אמורה ${item.dueDate ? relative(item.dueDate) : "קודם"}` : "היום";

  return (
    // Phone: customer + due line beside a compact "דווח" and ⋯, then the note (what the rep must do) on its own line
    // under them, across the row, up to 2 lines. Desktop (lg): one line, the note inline after the due text.
    <div className={cn("relative grid min-h-[76px] grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 py-2.5 lg:flex lg:min-h-11 lg:flex-row lg:gap-3 lg:py-2", className)}>
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex min-w-0 items-center gap-2 text-[15px] lg:text-sm">
          <CustomerLink name={item.customerName} href={href} />
          <DueDot due={item.due === "upcoming" ? "upcoming" : item.due} className="shrink-0" />
          {showRep && item.loggerName ? <span className="truncate text-[13px] text-muted-foreground">{item.loggerName}</span> : null}
        </div>
        <p className="truncate text-[13px] text-muted-foreground">
          חזרה · {dueText}{item.note ? <span className="max-lg:hidden"> · &quot;{item.note}&quot;</span> : null}
        </p>
      </div>
      <div className="relative z-[1] flex shrink-0 items-center gap-0.5 lg:gap-1.5">
        {session.canWrite ? (
          <Button
            type="button"
            variant="outline"
            className="h-11 px-2.5 text-[14px] lg:h-9 lg:px-4 lg:text-[13px]"
            onClick={() => (onReport ? onReport(item) : overlay.open("report", { client: item.clientRef, resolves: item.id }))}
          >
            דווח
          </Button>
        ) : null}
        <Popover open={menuOpen} onOpenChange={setMenuOpen}>
          <PopoverTrigger asChild>
            <Button type="button" variant="ghost" size="icon" className="h-11 w-9 lg:h-9 lg:w-9" aria-label={`פעולות נוספות: ${item.customerName}`}>
              <MoreHorizontal />
            </Button>
          </PopoverTrigger>
          <PopoverContent dir="rtl" align="end" className="w-48 p-1">
            <ul>
              <li><button type="button" className="flex min-h-10 w-full items-center rounded px-2 text-start text-[14px] hover:bg-accent" onClick={() => void act(() => markFollowUpDone(item.id), "סומן: טופל")}>טופל</button></li>
              <li><button type="button" className="flex min-h-10 w-full items-center rounded px-2 text-start text-[14px] hover:bg-accent" onClick={() => void act(() => snoozeFollowUp(item.id, 1), "נדחה למחר")}>דחה למחר</button></li>
              <li><button type="button" className="flex min-h-10 w-full items-center rounded px-2 text-start text-[14px] hover:bg-accent" onClick={() => void act(() => snoozeFollowUp(item.id, 7), "נדחה לשבוע")}>דחה לשבוע</button></li>
              {href ? <li><Link href={href} className="flex min-h-10 items-center rounded px-2 text-[14px] hover:bg-accent" onClick={() => setMenuOpen(false)}>פתיחת הלקוח</Link></li> : null}
            </ul>
          </PopoverContent>
        </Popover>
      </div>
      {item.note ? <p className="col-span-2 line-clamp-2 text-[13px] leading-5 text-foreground/80 lg:hidden">&quot;{item.note}&quot;</p> : null}
    </div>
  );
}

function QuoteRow({ item, showRep, onResolved, quoteActions, className }: QuoteProps & Omit<TaskRowProps, "kind" | "item">) {
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;
  const ref = item.client_ref || clientRefOf(item as unknown as { customer_code: number | null });
  // H15: the Latin quote number and the amount are isolated, so bidi keeps "הצעה {מס׳} · {סכום} · {n} ימים בלי תשובה"
  // in reading order (one plain string let "Q-8132" pull the numbers after it into one LTR run).
  return (
    <div className={cn("relative flex min-h-[76px] flex-col gap-2 py-3 lg:min-h-11 lg:flex-row lg:items-center lg:gap-3 lg:py-2", className)}>
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex min-w-0 items-center gap-2 text-[15px] lg:text-sm">
          <CustomerLink name={item.customer_name} href={customerHref(ref)} />
          <Pill tone="info" className="shrink-0">הצעה</Pill>
          {showRep && item.owner_name ? <span className="truncate text-[13px] text-muted-foreground">{item.owner_name}</span> : null}
        </div>
        <p className="truncate text-[13px] text-muted-foreground">
          הצעה{item.quote_no ? <> <bdi dir="ltr">{item.quote_no}</bdi></> : null}
          {item.amount != null ? <> · <bdi dir="ltr">{money(item.amount, item.currency)}</bdi></> : null}
          {" · "}<bdi>{item.days_waiting > 0 ? `${daysText(item.days_waiting)} בלי תשובה` : "נשלחה היום"}</bdi>
        </p>
      </div>
      <QuoteActions
        quoteId={item.id}
        onDone={() => {
          setHidden(true);
          onResolved?.(item.id);
        }}
        onRestore={() => setHidden(false)}
        since={item.status_changed_at}
        layout={quoteActions}
        className="relative z-[1] shrink-0"
      />
    </div>
  );
}

export function TaskRow(props: TaskRowProps) {
  if (props.kind === "quote") return <QuoteRow {...props} />;
  return <FollowUpRow {...props} />;
}
