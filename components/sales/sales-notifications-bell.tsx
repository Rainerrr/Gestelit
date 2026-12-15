"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Bell } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { salesFetch } from "@/lib/sales/fetcher";
import { useOverlay } from "@/lib/sales/overlay-links";
import { useSalesSession } from "@/lib/sales/use-sales-session";
import type { SalesNotification } from "@/lib/data/sales-notifications";
import { DueDot } from "@/components/sales/ui/pills";
import { QuoteActions } from "@/components/sales/ui/quote-actions";
import { cn } from "@/lib/utils";

/**
 * The shell's single bell (spec §3.3, §4.11): groups באיחור / היום / הצעות; each row links to the customer with
 * "דווח" (follow-ups, resolves the follow-up) or the three quote buttons. One shared poll feeds the bell and the
 * "היום" badge in the navigation.
 */

const POLL_MS = 120_000;
const REFRESH_EVENT = "sales-notifications:refresh";

type Snapshot = { rows: SalesNotification[]; unread: number; loaded: boolean };
let snapshot: Snapshot = { rows: [], unread: 0, loaded: false };
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let inFlight = false;
const SERVER: Snapshot = { rows: [], unread: 0, loaded: false };

function emit(next: Snapshot) {
  snapshot = next;
  listeners.forEach((listener) => listener());
}

function load() {
  if (inFlight || typeof window === "undefined") return;
  inFlight = true;
  salesFetch<{ rows: SalesNotification[]; unread: number }>("/api/sales/notifications")
    .then((data) => emit({ rows: data.rows ?? [], unread: data.unread ?? 0, loaded: true }))
    // The bell is secondary; a failed poll keeps the last list and never blocks the page.
    .catch(() => undefined)
    .finally(() => {
      inFlight = false;
    });
}

const onRefresh = () => load();
// A hidden tab does not poll (perf, Dec 2026); it reloads the moment it is shown again, so nothing arrives late.
const onPoll = () => {
  if (document.visibilityState !== "hidden") load();
};
const onVisibility = () => {
  if (document.visibilityState === "visible") load();
};

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    load();
    timer = setInterval(onPoll, POLL_MS);
    window.addEventListener("focus", onRefresh);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener(REFRESH_EVENT, onRefresh);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      if (timer) clearInterval(timer);
      timer = null;
      window.removeEventListener("focus", onRefresh);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener(REFRESH_EVENT, onRefresh);
    }
  };
}

/** Open reminders for the signed-in user. `todayCount` = overdue + due-today follow-ups + stale quotes. */
export function useSalesNotifications() {
  const current = useSyncExternalStore(subscribe, () => snapshot, () => SERVER);
  return { ...current, todayCount: current.rows.length, reload: load };
}

async function markRead(ids?: string[]) {
  await salesFetch("/api/sales/notifications", { method: "PATCH", json: { ids: ids ?? [] } }).catch(() => null);
  load();
}

const GROUPS: { key: "late" | "today" | "quote"; label: string; match: (row: SalesNotification) => boolean }[] = [
  { key: "late", label: "באיחור", match: (row) => row.type === "follow_up_overdue" },
  { key: "today", label: "היום", match: (row) => row.type === "follow_up_due" },
  { key: "quote", label: "הצעות", match: (row) => row.type === "quote_follow_up" },
];

/** Reminders written before the wording change say "פולואפ"; the sales UI says "חזרה" everywhere. */
const displayTitle = (title: string) => title.replace(/^פולואפ (באיחור|להיום)/, "חזרה $1");

/** "/sales/clients/<ref>" → ref. */
const clientRefFromLink = (link: string | null) => {
  const match = link ? /^\/sales\/clients\/([^/?#]+)/.exec(link) : null;
  return match ? decodeURIComponent(match[1]) : null;
};

export function SalesNotificationsBell({ className }: { className?: string }) {
  const { rows, unread } = useSalesNotifications();
  const session = useSalesSession();
  const overlay = useOverlay();
  const [open, setOpen] = useState(false);
  // Rows removed optimistically; reset whenever a new list arrives (they come back if the server still has them).
  const [hiddenState, setHiddenState] = useState<{ forRows: SalesNotification[]; ids: Set<string> }>({ forRows: rows, ids: new Set() });
  const gone = hiddenState.forRows === rows ? hiddenState.ids : new Set<string>();
  const setGone = (update: (prev: Set<string>) => Set<string>) => setHiddenState({ forRows: rows, ids: update(gone) });

  const visible = rows.filter((row) => !gone.has(row.id));
  const groups = GROUPS.map((group) => ({ ...group, rows: visible.filter(group.match) })).filter((group) => group.rows.length > 0);

  const handleReport = (row: SalesNotification) => {
    setOpen(false);
    if (!row.read_at) void markRead([row.id]);
    overlay.open("report", { client: clientRefFromLink(row.link), resolves: row.ref_type === "activity" ? row.ref_id : null });
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={cn("relative h-11 w-11 lg:h-9 lg:w-9", className)}
          aria-label={unread ? `התראות, ${unread} חדשות` : "התראות"}
        >
          <Bell className="h-5 w-5 lg:h-4 lg:w-4" />
          {unread > 0 ? (
            <span aria-hidden className="absolute end-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-late px-1 text-[10px] font-semibold leading-none text-background">
              <bdi dir="ltr">{unread > 9 ? "9+" : unread}</bdi>
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={12} className="w-[min(380px,calc(100vw-24px))] p-0" dir="rtl">
        <div className="flex items-center justify-between border-b border-border px-3 py-2">
          <p className="text-[15px] font-semibold">התראות</p>
          {unread > 0 ? <Button variant="ghost" size="sm" onClick={() => void markRead()}>סימון הכל כנקרא</Button> : null}
        </div>
        <div className="max-h-[60dvh] overflow-y-auto">
          {groups.length === 0 ? (
            <p className="px-3 py-6 text-center text-[14px] text-muted-foreground">אין התראות חדשות</p>
          ) : groups.map((group) => (
            <div key={group.key}>
              <p className="bg-muted/50 px-3 py-1.5 text-[12px] font-medium text-muted-foreground">{group.label} · {group.rows.length}</p>
              <ul className="divide-y divide-border">
                {group.rows.map((row) => (
                  <li key={row.id} className="space-y-2 px-3 py-2.5">
                    <div className="flex items-start gap-2">
                      {group.key !== "quote" ? <DueDot due={group.key === "late" ? "late" : "today"} label="" className="mt-1.5" /> : null}
                      <Link
                        href={row.link ?? "/sales"}
                        onClick={() => {
                          setOpen(false);
                          if (!row.read_at) void markRead([row.id]);
                        }}
                        className={cn("min-w-0 flex-1 hover:underline", !row.read_at && "font-medium")}
                      >
                        <span className="block text-[14px]">{displayTitle(row.title)}</span>
                        {row.body ? <span className="mt-0.5 block truncate text-[12px] font-normal text-muted-foreground">{row.body}</span> : null}
                      </Link>
                      {group.key !== "quote" && session.canWrite ? (
                        <Button variant="outline" size="sm" className="h-9 shrink-0" onClick={() => handleReport(row)}>דווח</Button>
                      ) : null}
                    </div>
                    {group.key === "quote" ? (
                      <QuoteActions
                        quoteId={row.ref_id}
                        size="sm"
                        onDone={() => setGone((prev) => new Set(prev).add(row.id))}
                        onRestore={() => setGone((prev) => {
                          const next = new Set(prev);
                          next.delete(row.id);
                          return next;
                        })}
                      />
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Ask the bell to reload after a follow-up or quote changed on the page. */
export function refreshSalesNotifications() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(REFRESH_EVENT));
}
