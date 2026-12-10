"use client";

import { useSyncExternalStore } from "react";
import { useNotification } from "@/contexts/NotificationContext";
import { usePortal } from "@/contexts/PortalContext";
import { useBinaFreshness } from "@/components/kit/shell/freshness-chip";
import { getComputedAlerts, subscribeComputedAlerts } from "@/components/kit/shell/use-nav-badges";
import { freshness } from "@/lib/format/display";
import { ACTIONABLE_TYPES, isActionable, notificationHref } from "./notification-item";
import type { AlertRow } from "@/app/alerts/_components/alerts-data";

/**
 * The one alert source for the bell and /alerts (admin spec §5.1, §5.23), so they always agree:
 *  - computed actionable rows from the shell's badge GETs: late jobs, new complaints, attendance days to check;
 *  - the computed "BINA לא עודכן" line (freshness, amber after 2h);
 *  - stored actionable notifications (GET /api/admin/notifications via NotificationProvider).
 * A stored notification that points at the same record as a computed row replaces it (it carries read state).
 * Computed rows stay open while their condition holds. Nothing is written on view.
 */
export function useAlertRows() {
  const { user } = usePortal();
  const role = user?.portal_role ?? null;
  const isAdmin = role === "admin";
  const { notifications, isLoading } = useNotification();
  const latestSync = useBinaFreshness(role === "admin" || role === "purchasing");
  const computed = useSyncExternalStore(subscribeComputedAlerts, getComputedAlerts, () => null);

  const rows: AlertRow[] = [];
  const sync = latestSync === undefined ? null : freshness(latestSync);
  if (sync && sync.tone !== "neutral") {
    const hours = sync.minutes === null ? null : Math.floor(sync.minutes / 60);
    rows.push({
      id: "bina-sync",
      area: "sync",
      title: hours === null ? "BINA לא מסונכרן" : `BINA לא עודכן ${hours} שע׳`,
      message: sync.text,
      href: role === "admin" ? "/admin/settings/sync" : null,
      createdAt: latestSync ?? null,
      unread: true,
      tone: sync.tone === "late" ? "late" : "due",
      notification: null,
    });
  }

  if (isAdmin) {
    const stored: AlertRow[] = notifications.filter(isActionable).map((notification) => {
      const meta = ACTIONABLE_TYPES[notification.notification_type];
      return {
        id: notification.id,
        area: meta?.area ?? "production",
        title: notification.title,
        message: notification.message,
        href: notificationHref(notification),
        createdAt: notification.created_at,
        unread: !notification.is_read,
        tone: meta?.tone ?? "neutral",
        notification,
      };
    });
    const storedHrefs = new Set(stored.filter((row) => row.unread).map((row) => row.href).filter(Boolean));
    for (const alert of computed ?? []) {
      if (storedHrefs.has(alert.href)) continue;
      rows.push({ ...alert, unread: true, notification: null });
    }
    rows.push(...stored);
  }

  // Open first (late before due), newest first inside each.
  const toneRank = (row: AlertRow) => (row.tone === "late" ? 0 : row.tone === "due" ? 1 : 2);
  rows.sort((a, b) => Number(b.unread) - Number(a.unread) || toneRank(a) - toneRank(b) || (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));

  const openCount = rows.filter((row) => row.unread).length;
  const loading = isAdmin && ((isLoading && notifications.length === 0) || computed === null);
  return { rows, openCount, loading, isAdmin, role };
}
