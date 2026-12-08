"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { StatusDot } from "@/components/sales/status-dot";
import { fetchSalesNotificationsApi, markSalesNotificationsReadApi } from "@/lib/api/sales-work";
import type { SalesNotification } from "@/lib/data/sales-notifications";
import { cn } from "@/lib/utils";

const POLL_MS = 120_000;

function groupLabel(type: SalesNotification["type"]) {
  return type === "quote_follow_up" ? "הצעות שמחכות לתשובה" : "פולואפים";
}

/** Bell for the sales shell: follow-up and quote reminders (plan 1.3 / 1.4). */
export function SalesNotificationsBell({ className }: { className?: string }) {
  const router = useRouter();
  const [rows, setRows] = useState<SalesNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);

  const load = useCallback((signal?: AbortSignal) =>
    fetchSalesNotificationsApi(signal)
      .then((data) => {
        setRows(data.rows);
        setUnread(data.unread);
      })
      // The bell is secondary; a failed poll keeps the last list and never blocks the page.
      .catch(() => undefined), []);

  useEffect(() => {
    const controller = new AbortController();
    fetchSalesNotificationsApi(controller.signal)
      .then((data) => {
        setRows(data.rows);
        setUnread(data.unread);
      })
      .catch(() => undefined);
    const timer = setInterval(() => void load(), POLL_MS);
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    window.addEventListener("sales-notifications:refresh", onFocus);
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("sales-notifications:refresh", onFocus);
    };
  }, [load]);

  const handleOpen = async (row: SalesNotification) => {
    setOpen(false);
    if (!row.read_at) await markSalesNotificationsReadApi([row.id]).catch(() => null);
    void load();
    if (row.link) router.push(row.link);
  };

  const handleReadAll = async () => {
    await markSalesNotificationsReadApi().catch(() => null);
    void load();
  };

  const groups = (["follow_up", "quote"] as const).map((key) => ({
    key,
    rows: rows.filter((row) => (key === "quote") === (row.type === "quote_follow_up")),
  })).filter((group) => group.rows.length > 0);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className={cn("relative h-9 w-9", className)} aria-label={unread ? `התראות, ${unread} חדשות` : "התראות"}>
          <Bell className="h-4 w-4" />
          {unread > 0 ? (
            <span className="absolute -left-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold leading-none text-white">
              {unread > 9 ? "9+" : unread}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(360px,calc(100vw-24px))] p-0" dir="rtl">
        <div className="flex items-center justify-between border-b border-border px-3 py-2">
          <p className="text-sm font-semibold">התראות</p>
          {unread > 0 ? <Button variant="ghost" size="sm" onClick={() => void handleReadAll()}>סימון הכל כנקרא</Button> : null}
        </div>
        <div className="max-h-[60dvh] overflow-y-auto">
          {groups.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">אין תזכורות פתוחות.</p>
          ) : groups.map((group) => (
            <div key={group.key}>
              <p className="bg-muted/50 px-3 py-1.5 text-xs font-medium text-muted-foreground">
                {groupLabel(group.rows[0].type)} · {group.rows.length}
              </p>
              <ul>
                {group.rows.map((row) => (
                  <li key={row.id}>
                    <button
                      type="button"
                      onClick={() => void handleOpen(row)}
                      className={cn("flex w-full items-start gap-2.5 px-3 py-2.5 text-right hover:bg-accent", !row.read_at && "font-medium")}
                    >
                      <StatusDot className="mt-1.5" tone={row.type === "follow_up_due" ? "today" : row.type === "follow_up_overdue" ? "late" : "neutral"} label={row.type === "follow_up_overdue" ? "באיחור" : row.type === "follow_up_due" ? "היום" : "ממתינה"} />
                      <span className="min-w-0">
                        <span className="block text-sm">{row.title}</span>
                        {row.body ? <span className="mt-0.5 block truncate text-xs font-normal text-muted-foreground">{row.body}</span> : null}
                      </span>
                    </button>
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
  if (typeof window !== "undefined") window.dispatchEvent(new Event("sales-notifications:refresh"));
}
