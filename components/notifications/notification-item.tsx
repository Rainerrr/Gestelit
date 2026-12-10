"use client";

import type { Notification, NotificationType } from "@/lib/types";
import { X } from "lucide-react";
import { relative } from "@/lib/format/display";
import { cn } from "@/lib/utils";

/**
 * Bell rows (admin spec §5.1): actionable types only, grouped by area, each row a link. Shift opened/closed events
 * and CRUD echoes never reach the bell (they stay on the session page / in toasts).
 */

export type NotificationArea = "production" | "people" | "sync" | "sales";

/** The actionable types and their area. Anything else is not shown in the bell. */
export const ACTIONABLE_TYPES: Partial<Record<NotificationType, { area: NotificationArea; tone: "late" | "due" | "neutral" }>> = {
  job_due_soon: { area: "production", tone: "late" },
  report_malfunction: { area: "production", tone: "late" },
  report_scrap: { area: "production", tone: "due" },
  report_general: { area: "production", tone: "neutral" },
  first_product_qa_pending: { area: "production", tone: "due" },
  station_maintenance_due: { area: "production", tone: "due" },
  employee_complaint_new: { area: "people", tone: "due" },
  attendance_deviation: { area: "people", tone: "due" },
};

export const AREA_LABELS: Record<NotificationArea, string> = {
  production: "ייצור",
  people: "אנשים",
  sync: "סנכרון",
  sales: "מכירות",
};

export const isActionable = (notification: Notification) => Boolean(ACTIONABLE_TYPES[notification.notification_type]) && !notification.is_dismissed;

/** Where a notification leads (typed; never a generic list when the payload names the record). */
export function notificationHref(notification: Notification): string | null {
  const payload = notification.action_payload ?? {};
  const str = (key: string) => (typeof payload[key] === "string" ? (payload[key] as string) : null);
  switch (notification.notification_type) {
    case "report_malfunction":
      return `/admin/reports?type=malfunction${str("reportId") ? `&id=${encodeURIComponent(str("reportId")!)}` : ""}`;
    case "report_general":
      return `/admin/reports?type=general${str("reportId") ? `&id=${encodeURIComponent(str("reportId")!)}` : ""}`;
    case "report_scrap": {
      const session = str("sessionId");
      return session ? `/admin/session/${encodeURIComponent(session)}` : "/admin/reports?type=scrap";
    }
    case "job_due_soon":
    case "first_product_qa_pending": {
      const job = str("jobNumber") ?? str("job_number");
      return job ? `/admin/jobs?job=${encodeURIComponent(job)}` : "/admin/jobs";
    }
    case "station_maintenance_due":
      return "/admin/stations?view=maintenance";
    case "employee_complaint_new": {
      const id = str("complaintId");
      return id ? `/admin/hr/complaints/${encodeURIComponent(id)}` : "/admin/hr/complaints";
    }
    case "attendance_deviation": {
      const date = str("work_date");
      return date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? `/admin/hr/attendance?status=flagged&date=${date}` : "/admin/hr/attendance?status=flagged";
    }
    default:
      return null;
  }
}

type NotificationItemProps = {
  notification: Notification;
  onAction: (notification: Notification) => void;
  onDismiss: (id: string) => void;
};

export const NotificationItem = ({ notification, onAction, onDismiss }: NotificationItemProps) => {
  const meta = ACTIONABLE_TYPES[notification.notification_type];
  const tone = meta?.tone ?? "neutral";
  return (
    <div className={cn("group relative flex items-start gap-2.5 px-4 py-2.5 hover:bg-sunken", !notification.is_read && "bg-primary-tint/50")}>
      <span aria-hidden className={cn("mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full", tone === "late" ? "bg-late" : tone === "due" ? "bg-due" : "bg-ink-3", notification.is_read && "opacity-40")} />
      <button type="button" onClick={() => onAction(notification)} className="min-w-0 flex-1 text-start">
        <span className={cn("block truncate text-[13px] leading-5", notification.is_read ? "text-muted-foreground" : "font-medium text-foreground")}>{notification.title}</span>
        {notification.message ? <span className="block line-clamp-2 text-[12px] leading-4 text-muted-foreground">{notification.message}</span> : null}
        <span className="mt-0.5 block num text-[11px] text-ink-3">{relative(notification.created_at)}</span>
      </button>
      <button
        type="button"
        onClick={() => onDismiss(notification.id)}
        aria-label="הסרת ההתראה"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-3 opacity-0 hover:bg-card hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
      >
        <X className="h-3.5 w-3.5" aria-hidden />
      </button>
    </div>
  );
};
