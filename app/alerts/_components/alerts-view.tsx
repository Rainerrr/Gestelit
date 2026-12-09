"use client";

import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { DataTable, type DataColumn } from "@/components/kit/data/data-table";
import { EmptyLine } from "@/components/kit/data/states";
import { ExportButton } from "@/components/kit/data/export-button";
import { useBinaFreshness } from "@/components/kit/shell/freshness-chip";
import { usePortal } from "@/contexts/PortalContext";
import { useNotification } from "@/contexts/NotificationContext";
import { ACTIONABLE_TYPES, isActionable, notificationHref } from "@/components/notifications/notification-item";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import { dateTime, freshness, int, relative } from "@/lib/format/display";
import { cn } from "@/lib/utils";
import { alertAge, alertTab, areaLabel, ALERT_TAB_LABELS, ALERT_TABS, type AlertRow, type AlertTab } from "./alerts-data";

/**
 * התראות (admin spec §5.23): the actionable alerts inbox. PageHeader "{n} פתוחות" + tabs הכל · ייצור · מכירות ·
 * רכש · אנשים (?tab=) → one DataTable: מתי · אזור · מה (a sentence link) · פתוחה · one action. Unread rows are bold.
 * Source: the shell's NotificationProvider (GET /api/admin/notifications, the bell's own list) filtered to the
 * actionable types, plus the computed "BINA לא עודכן" line from the freshness check. Nothing is fetched or written on view.
 */

export function AlertsView() {
  const params = useSearchParams();
  const { user } = usePortal();
  const role = user?.portal_role ?? null;
  const isAdmin = role === "admin";
  const { notifications, isLoading, markAsRead, markAllAsRead } = useNotification();
  const latestSync = useBinaFreshness(role === "admin" || role === "purchasing");
  const tabParam = params?.get("tab");
  const tab: AlertTab = ALERT_TABS.includes(tabParam as AlertTab) ? (tabParam as AlertTab) : "all";

  const rows: AlertRow[] = [];
  const sync = latestSync === undefined ? null : freshness(latestSync);
  if (sync && sync.tone !== "neutral") {
    const hours = sync.minutes === null ? null : Math.floor(sync.minutes / 60);
    rows.push({
      id: "bina-sync",
      area: "sync",
      title: hours === null ? "BINA לא מסונכרן" : `BINA לא עודכן ${hours} שע׳`,
      message: sync.text,
      href: "/admin/settings/sync",
      createdAt: latestSync ?? null,
      unread: true,
      tone: sync.tone === "late" ? "late" : "due",
      notification: null,
    });
  }
  if (isAdmin) {
    for (const notification of notifications.filter(isActionable)) {
      const meta = ACTIONABLE_TYPES[notification.notification_type];
      rows.push({
        id: notification.id,
        area: meta?.area ?? "production",
        title: notification.title,
        message: notification.message,
        href: notificationHref(notification),
        createdAt: notification.created_at,
        unread: !notification.is_read,
        tone: meta?.tone ?? "neutral",
        notification,
      });
    }
  }

  const visible = rows.filter((row) => tab === "all" || alertTab(row.area) === tab);
  const openCount = rows.filter((row) => row.unread).length;
  const tabCount = (id: AlertTab) => rows.filter((row) => row.unread && (id === "all" || alertTab(row.area) === id)).length;
  const loading = isAdmin && isLoading && notifications.length === 0;

  const handleOpen = (row: AlertRow) => {
    if (row.notification && row.unread) void markAsRead(row.notification.id);
  };

  const columns: DataColumn<AlertRow>[] = [
    {
      key: "when",
      header: "מתי",
      width: 128,
      cell: (row) => (row.createdAt ? <time dateTime={row.createdAt} title={dateTime(row.createdAt)} className="num text-muted-foreground">{relative(row.createdAt)}</time> : <span className="text-ink-3">—</span>),
      exportLabel: "מתי",
      exportType: "datetime",
      exportValue: (row) => row.createdAt,
    },
    { key: "area", header: "אזור", width: 88, hideBelow: "lg", cell: (row) => <span className="text-muted-foreground">{areaLabel(row.area)}</span>, exportValue: (row) => areaLabel(row.area) },
    {
      key: "what",
      header: "מה",
      cell: (row) => {
        const body = (
          <span className="flex min-w-0 items-center gap-2">
            <span aria-hidden className={cn("h-1.5 w-1.5 shrink-0 rounded-full", row.tone === "late" ? "bg-late" : row.tone === "due" ? "bg-due" : "bg-ink-3", !row.unread && "opacity-40")} />
            <span className={cn("truncate", row.unread ? "font-semibold text-foreground" : "text-muted-foreground")}>{row.title}</span>
            {row.message ? <span className="hidden truncate text-muted-foreground xl:inline">· {row.message}</span> : null}
          </span>
        );
        return row.href ? (
          <Link href={row.href} onClick={() => handleOpen(row)} className="block min-w-0 hover:underline">{body}</Link>
        ) : body;
      },
      exportLabel: "התראה",
      exportValue: (row) => [row.title, row.message].filter(Boolean).join(" · "),
    },
    {
      key: "age",
      header: "פתוחה",
      width: 96,
      cell: (row) => {
        const age = row.unread ? alertAge(row.createdAt) : null;
        return age ? <span className={cn("num", row.tone === "late" && "text-late")}>{age}</span> : null;
      },
      noExport: true,
    },
    {
      key: "action",
      header: <span className="sr-only">פעולה</span>,
      width: 112,
      cell: (row) => (row.notification && row.unread ? (
        <button type="button" onClick={() => void markAsRead(row.notification!.id)} className="text-[13px] text-primary hover:underline">סימון כנקרא</button>
      ) : null),
      noExport: true,
    },
  ];

  const emptyText = !isAdmin
    ? role === "purchasing"
      ? "אין התראות רכש פתוחות. התראות על חשבוניות ספק עוד לא מוגדרות; כשהסנכרון עם BINA מאחר, זה יופיע כאן."
      : "אין התראות לתפקיד שלך."
    : tab === "all"
      ? "אין התראות שדורשות טיפול. עבודות באיחור, תקלות, פניות וחריגות נוכחות יופיעו כאן."
      : tab === "sales"
        ? "אין התראות מכירות. פולואפים באיחור והצעות ללא תגובה מופיעים במסך צוות."
        : tab === "purchasing"
          ? "אין התראות רכש. התראות על חשבוניות ספק עוד לא מוגדרות."
          : `אין התראות ${ALERT_TAB_LABELS[tab]} פתוחות.`;

  return (
    <AppPage variant="fluid">
      <PageHeader
        title="התראות"
        context={<span className="num">{loading ? "טוען…" : openCount ? `${int(openCount)} פתוחות` : "אין התראות פתוחות"}</span>}
        actions={isAdmin && openCount > 0 ? [<Button key="read" variant="outline" size="sm" onClick={() => void markAllAsRead()}>סימון הכל כנקרא</Button>] : []}
        exportSlot={
          <ExportButton
            filename={xlsxFilename("התראות")}
            columns={columns}
            rows={visible}
            disabled={!visible.length}
            details={{ title: "התראות", filters: tab === "all" ? undefined : { "אזור": ALERT_TAB_LABELS[tab] }, source: "Gestelit · התראות מנהל" }}
          />
        }
        tabs={{ tabs: ALERT_TABS.map((id) => ({ id, label: ALERT_TAB_LABELS[id], count: tabCount(id) || null })) }}
        screen={{ screen: "alerts", tab, filters: tab === "all" ? {} : { "אזור": ALERT_TAB_LABELS[tab] }, counts: { open: openCount, rows: visible.length } }}
      />
      <DataTable
        caption="התראות"
        density="compact"
        columns={columns}
        rows={visible}
        rowKey={(row) => row.id}
        loading={loading}
        empty={<EmptyLine text={emptyText} />}
        mobileRow={(row) => (
          <div className="min-w-0">
            <div className="flex items-baseline justify-between gap-3">
              {row.href ? (
                <Link href={row.href} onClick={() => handleOpen(row)} className={cn("min-w-0 truncate text-[15px]", row.unread ? "font-semibold" : "text-muted-foreground")}>{row.title}</Link>
              ) : (
                <span className={cn("min-w-0 truncate text-[15px]", row.unread ? "font-semibold" : "text-muted-foreground")}>{row.title}</span>
              )}
              <span className="shrink-0 num text-[12px] text-muted-foreground">{row.createdAt ? relative(row.createdAt) : ""}</span>
            </div>
            {row.message ? <div className="mt-0.5 truncate text-[13px] text-muted-foreground">{row.message}</div> : null}
          </div>
        )}
      />
    </AppPage>
  );
}
