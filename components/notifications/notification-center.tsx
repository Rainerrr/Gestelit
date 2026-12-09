"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useNotification } from "@/contexts/NotificationContext";
import { badgeCount } from "@/lib/format/display";
import { cn } from "@/lib/utils";
import { AREA_LABELS, ACTIONABLE_TYPES, NotificationItem, isActionable, notificationHref, type NotificationArea } from "./notification-item";
import type { Notification } from "@/lib/types";

/**
 * The bell (admin spec §5.1): actionable types only, grouped by area, each row a link; footer
 * "כל ההתראות ›" (/alerts) and "סימון הכל כנקרא". The badge counts unread actionable items, "9+".
 * Must render inside NotificationProvider (the portal AppShell mounts it).
 */
export const NotificationCenter = ({ className }: { className?: string }) => {
  const { notifications, isLoading, markAsRead, markAllAsRead, dismissNotification } = useNotification();
  const router = useRouter();
  const actionable = notifications.filter(isActionable);
  const unread = actionable.filter((notification) => !notification.is_read).length;

  const handleAction = async (notification: Notification) => {
    await markAsRead(notification.id);
    const href = notificationHref(notification);
    if (href) router.push(href);
  };

  const groups = (Object.keys(AREA_LABELS) as NotificationArea[])
    .map((area) => ({ area, rows: actionable.filter((notification) => ACTIONABLE_TYPES[notification.notification_type]?.area === area) }))
    .filter((group) => group.rows.length > 0);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className={cn("relative h-9 w-9 text-muted-foreground hover:text-foreground", className)} aria-label={unread ? `התראות, ${unread} חדשות` : "התראות"}>
          <Bell className="h-[18px] w-[18px]" strokeWidth={1.75} />
          {unread > 0 ? (
            <span className="absolute -top-0.5 end-0 flex h-4 min-w-4 items-center justify-center rounded-full bg-late px-1 text-[10px] font-semibold text-white">
              <bdi dir="ltr">{badgeCount(unread)}</bdi>
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" side="bottom" className="flex max-h-[min(520px,80dvh)] w-[min(380px,calc(100vw-24px))] flex-col overflow-hidden p-0" dir="rtl">
        <div className="flex items-center justify-between border-b px-4 py-2.5">
          <h3 className="text-[14px] font-semibold">התראות</h3>
          {unread > 0 ? (
            <button type="button" onClick={() => void markAllAsRead()} className="text-[12px] text-muted-foreground hover:text-foreground">סימון הכל כנקרא</button>
          ) : null}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {isLoading ? (
            <p className="px-4 py-4 text-[13px] text-ink-3">טוען…</p>
          ) : groups.length === 0 ? (
            <p className="px-4 py-4 text-[13px] text-ink-3">אין התראות שדורשות טיפול.</p>
          ) : (
            groups.map((group) => (
              <section key={group.area} aria-label={AREA_LABELS[group.area]}>
                <h4 className="bg-sunken px-4 py-1 text-[12px] font-semibold text-ink-3">{AREA_LABELS[group.area]}</h4>
                <div className="divide-y">
                  {group.rows.map((notification) => (
                    <NotificationItem key={notification.id} notification={notification} onAction={(n) => void handleAction(n)} onDismiss={(id) => void dismissNotification(id)} />
                  ))}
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
