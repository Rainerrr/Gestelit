import type { Notification } from "@/lib/types";
import type { NotificationArea } from "@/components/notifications/notification-item";

/** התראות (admin spec §5.23): tabs, area labels and the "פתוחה" age. Pure, unit-tested. */

export const ALERT_TABS = ["all", "production", "sales", "purchasing", "people"] as const;
export type AlertTab = (typeof ALERT_TABS)[number];

export const ALERT_TAB_LABELS: Record<AlertTab, string> = {
  all: "הכל",
  production: "ייצור",
  sales: "מכירות",
  purchasing: "רכש",
  people: "אנשים",
};

/** Row area: the bell's areas (notification-item) plus nothing else. "sync" lives under הכל only. */
export type AlertArea = NotificationArea;

/** The tab an area belongs to; null = shown under הכל only. */
export const alertTab = (area: AlertArea): Exclude<AlertTab, "all"> | null =>
  area === "production" || area === "people" || area === "sales" ? area : null;

export const areaLabel = (area: AlertArea) => (area === "sync" ? "סנכרון" : ALERT_TAB_LABELS[area]);

export type AlertRow = {
  id: string;
  area: AlertArea;
  title: string;
  message: string | null;
  href: string | null;
  createdAt: string | null;
  unread: boolean;
  tone: "late" | "due" | "neutral";
  /** null for computed rows (BINA freshness). */
  notification: Notification | null;
};

/** How long an unread alert has been open: "40 דק׳" · "3 שע׳" · "2 ימים". */
export function alertAge(createdAt: string | null, now: Date = new Date()) {
  if (!createdAt) return null;
  const at = Date.parse(createdAt);
  if (!Number.isFinite(at)) return null;
  const minutes = Math.max(0, Math.round((now.getTime() - at) / 60_000));
  if (minutes < 60) return `${minutes} דק׳`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} שע׳`;
  return `${Math.floor(minutes / 1440)} ימים`;
}
