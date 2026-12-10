"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useNotification } from "@/contexts/NotificationContext";
import { badgeCount } from "@/lib/format/display";
import { cn } from "@/lib/utils";
import { AREA_LABELS, NotificationItem, notificationHref, type NotificationArea } from "./notification-item";
import { useAlertRows } from "./alert-rows";
import type { AlertRow } from "@/app/alerts/_components/alerts-data";
import type { Notification } from "@/lib/types";

/**
 * The bell (admin spec §5.1): the same rows as /alerts (useAlertRows: computed late jobs, new complaints,
 * attendance days to check, BINA late, plus stored actionable notifications), grouped by area, each row a link;
 * footer "כל ההתראות ›" (/alerts) and "סימון הכל כנקרא". The badge equals the /alerts open count, "9+".
 * Must render inside NotificationProvider (the portal AppShell mounts it).
 */
export const NotificationCenter = ({ className, active }: { className?: string; active?: boolean }) => {
  const { markAsRead, markAllAsRead, dismissNotification } = useNotification();
  const { rows, openCount, loading } = useAlertRows();
  const router = useRouter();
  const unreadStored = rows.some((row) => row.notification && row.unread);

  const handleAction = async (notification: Notification) => {
    await markAsRead(notification.id);
    const href = notificationHref(notification);
    if (href) router.push(href);
  };

  const groups = (Object.keys(AREA_LABELS) as NotificationArea[])
    .map((area) => ({ area, rows: rows.filter((row) => row.area === area) }))
    .filter((group) => group.rows.length > 0);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-current={active ? "page" : undefined} className={cn("relative h-9 w-9 text-muted-foreground hover:text-foreground", active && "bg-primary-tint text-primary", className)} aria-label={openCount ? `התראות, ${openCount} פתוחות` : "התראות"}>
          <Bell className="h-[18px] w-[18px]" strokeWidth={1.75} />
          {openCount > 0 ? (
            <span className="absolute -top-0.5 end-0 flex h-4 min-w-4 items-center justify-center rounded-full bg-late px-1 text-[10px] font-semibold text-white">
              <bdi dir="ltr">{badgeCount(openCount)}</bdi>
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" side="bottom" className="flex max-h-[min(520px,80dvh)] w-[min(380px,calc(100vw-24px))] flex-col overflow-hidden p-0" dir="rtl">
        <div className="flex items-center justify-between border-b px-4 py-2.5">
          <h3 className="text-[14px] font-semibold">התראות</h3>
          {unreadStored ? (
            <button type="button" onClick={() => void markAllAsRead()} className="text-[12px] text-muted-foreground hover:text-foreground">סימון הכל כנקרא</button>
          ) : null}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {loading && rows.length === 0 ? (
            <p className="px-4 py-4 text-[13px] text-ink-3">טוען…</p>
          ) : groups.length === 0 ? (
            <p className="px-4 py-4 text-[13px] text-ink-3">אין התראות שדורשות טיפול.</p>
          ) : (
            groups.map((group) => (
              <section key={group.area} aria-label={AREA_LABELS[group.area]}>
                <h4 className="bg-sunken px-4 py-1 text-[12px] font-semibold text-ink-3">{AREA_LABELS[group.area]}</h4>
                <div className="divide-y">
                  {group.rows.map((row) => (row.notification ? (
                    <NotificationItem key={row.id} notification={row.notification} onAction={(n) => void handleAction(n)} onDismiss={(id) => void dismissNotification(id)} />
                  ) : (
                    <ComputedAlertItem key={row.id} row={row} />
                  )))}
                </div>
              </section>
            ))
          )}
        </div>
        <div className="border-t px-4 py-2">
          <Link href="/alerts" className="text-[13px] text-primary hover:underline">כל ההתראות ›</Link>
        </div>
      </PopoverContent>
    </Popover>
  );
};

/** A computed row (late job, new complaint, attendance, BINA late): a link while its condition holds. */
const ComputedAlertItem = ({ row }: { row: AlertRow }) => {
  const body = (
    <>
      <span aria-hidden className={cn("mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full", row.tone === "late" ? "bg-late" : row.tone === "due" ? "bg-due" : "bg-ink-3")} />
      <span className="min-w-0 flex-1 text-start">
        <span className="block truncate text-[13px] font-medium leading-5 text-foreground">{row.title}</span>
        {row.message ? <span className="block truncate text-[12px] leading-4 text-muted-foreground">{row.message}</span> : null}
      </span>
    </>
  );
  const cls = "flex items-start gap-2.5 px-4 py-2.5 hover:bg-sunken";
  return row.href ? <Link href={row.href} className={cls}>{body}</Link> : <div className={cls}>{body}</div>;
};
