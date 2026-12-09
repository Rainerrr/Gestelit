"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  fetchNotificationsAdminApi,
  cleanupNotificationsAdminApi,
  updateNotificationAdminApi,
  checkDueJobsAdminApi,
} from "@/lib/api/notifications";
import { triggerMaintenanceCheckApi } from "@/lib/api/maintenance";
import type { Notification } from "@/lib/types";

type ToastVariant = "success" | "error" | "info" | "warning";

type ToastNotification = {
  id: string;
  variant: ToastVariant;
  title: string;
  message: string;
  exiting: boolean;
};

type NotifyOptions = {
  title: string;
  message: string;
  variant?: ToastVariant;
};

type NotificationContextValue = {
  notifications: Notification[];
  unreadCount: number;
  isLoading: boolean;
  notify: (options: NotifyOptions) => void;
  markAsRead: (id: string) => Promise<void>;
  markAllAsRead: () => Promise<void>;
  dismissNotification: (id: string) => Promise<void>;
  clearAll: () => Promise<void>;
  refreshNotifications: () => Promise<void>;
};

const NotificationContext = createContext<NotificationContextValue | null>(null);

export const useNotification = () => {
  const context = useContext(NotificationContext);
  if (!context) {
    throw new Error("useNotification must be used within NotificationProvider");
  }
  return context;
};

const TOAST_VISIBLE_DURATION = 4000;
const TOAST_EXIT_DURATION = 400;
const POLL_FALLBACK_INTERVAL = 5000;
const DUE_JOBS_CHECK_INTERVAL = 3600000;
const MAX_RETRIES = 10;
const MAX_BACKOFF_MS = 30000;

type NotificationProviderProps = {
  children: ReactNode;
  /** false = no stream, no polling, no API calls (e.g. a purchasing user, who cannot read admin notifications). */
  enabled?: boolean;
  /**
   * Legacy view-time scans (cleanup, due-jobs, maintenance POSTs). The portal shell passes false: opening a page
   * never POSTs (admin UX spec R14). The scans belong in a cron.
   */
  sideEffects?: boolean;
};

const notificationTypeToVariant: Record<string, ToastVariant> = {
  report_malfunction: "error",
  report_scrap: "warning",
  report_general: "info",
  session_started: "success",
  session_completed: "success",
  session_aborted: "warning",
  first_product_qa_pending: "warning",
  job_due_soon: "warning",
  station_maintenance_due: "warning",
  attendance_deviation: "warning",
};

type StreamEvent =
  | { type: "initial"; notifications: Notification[] }
  | { type: "insert"; notification: Notification }
  | { type: "update"; notification: Notification }
  | { type: "delete"; notificationId: string }
  | { type: "error"; message: string };

export const NotificationProvider = ({ children, enabled = true, sideEffects = true }: NotificationProviderProps) => {
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [toasts, setToasts] = useState<ToastNotification[]>([]);
  const [isLoading, setIsLoading] = useState(enabled);
  const [portalMounted, setPortalMounted] = useState(false);
  const mountedRef = useRef(true);
  const lastCleanupRef = useRef<string | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);
  const retryRef = useRef(0);
  const backoffTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const initialLoadDoneRef = useRef(false);
  const connectRef = useRef<() => void>(() => {});

  // Enable portal rendering after hydration
  useEffect(() => {
    queueMicrotask(() => setPortalMounted(true));
  }, []);

  // Toast trigger for a notification
  const showNotificationToast = useCallback((n: Notification) => {
    const variant = notificationTypeToVariant[n.notification_type] ?? "info";
    const toastId = `toast-${n.id}`;

    const newToast: ToastNotification = {
      id: toastId,
      variant,
      title: n.title,
      message: n.message,
      exiting: false,
    };

    setToasts((prev) => [...prev, newToast]);

    setTimeout(() => {
      setToasts((prev) =>
        prev.map((t) => (t.id === toastId ? { ...t, exiting: true } : t)),
      );
    }, TOAST_VISIBLE_DURATION);

    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== toastId));
    }, TOAST_VISIBLE_DURATION + TOAST_EXIT_DURATION);
  }, []);

  // Manual toast notification (for programmatic use)
  const notify = useCallback((options: NotifyOptions) => {
    const { title, message, variant = "info" } = options;
    const toastId = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

    const newToast: ToastNotification = {
      id: toastId,
      variant,
      title,
      message,
      exiting: false,
    };

    setToasts((prev) => [...prev, newToast]);

    setTimeout(() => {
      setToasts((prev) =>
        prev.map((t) => (t.id === toastId ? { ...t, exiting: true } : t)),
      );
    }, TOAST_VISIBLE_DURATION);

    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== toastId));
    }, TOAST_VISIBLE_DURATION + TOAST_EXIT_DURATION);
  }, []);

  // Polling fallback
  const loadNotifications = useCallback(async () => {
    try {
      const { notifications: data } = await fetchNotificationsAdminApi({ limit: 50 });
      if (mountedRef.current) {
        setNotifications(data);
        setIsLoading(false);
      }
    } catch {
      if (mountedRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  const startPolling = useCallback(() => {
    if (pollIntervalRef.current) return;
    pollIntervalRef.current = setInterval(() => {
      void loadNotifications();
    }, POLL_FALLBACK_INTERVAL);
  }, [loadNotifications]);

  const stopPolling = useCallback(() => {
    if (pollIntervalRef.current) {
      clearInterval(pollIntervalRef.current);
      pollIntervalRef.current = null;
    }
  }, []);

  // SSE connection
  const connect = useCallback(() => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }

    const url = new URL("/api/admin/notifications/stream", window.location.origin);
    const es = new EventSource(url.toString(), { withCredentials: true });
    eventSourceRef.current = es;

    es.onmessage = (event: MessageEvent<string>) => {
      if (!mountedRef.current) return;

      const payload = JSON.parse(event.data) as StreamEvent;

      if (payload.type === "initial") {
        setNotifications(payload.notifications);
        setIsLoading(false);
        initialLoadDoneRef.current = true;
        retryRef.current = 0;
        stopPolling();
      }

      if (payload.type === "insert") {
        setNotifications((prev) => [payload.notification, ...prev]);
        if (initialLoadDoneRef.current && !payload.notification.is_read) {
          showNotificationToast(payload.notification);
        }
      }

      if (payload.type === "update") {
        setNotifications((prev) =>
          prev.map((n) => (n.id === payload.notification.id ? payload.notification : n)),
        );
      }

      if (payload.type === "delete") {
        setNotifications((prev) =>
          prev.filter((n) => n.id !== payload.notificationId),
        );
      }

      if (payload.type === "error") {
        console.warn("[NotificationContext] SSE channel event:", payload.message);
        if (payload.message === "CHANNEL_CLOSED") {
          // Force reconnection on channel closure
          es.close();
          eventSourceRef.current = null;
          if (!mountedRef.current) return;
          const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** retryRef.current);
          retryRef.current += 1;
          backoffTimeoutRef.current = setTimeout(() => {
            if (mountedRef.current) connectRef.current();
          }, delay);
        }
      }
    };

    es.onerror = () => {
      es.close();
      eventSourceRef.current = null;

      if (!mountedRef.current) return;

      if (retryRef.current >= MAX_RETRIES) {
        startPolling();
        return;
      }

      const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** retryRef.current);
      retryRef.current += 1;

      backoffTimeoutRef.current = setTimeout(() => {
        if (mountedRef.current) connectRef.current();
      }, delay);
    };
  }, [showNotificationToast, stopPolling, startPolling]);

  useEffect(() => {
    connectRef.current = connect;
  }, [connect]);

  // Main connection effect
  useEffect(() => {
    mountedRef.current = true;
    if (!enabled) {
      return () => {
        mountedRef.current = false;
      };
    }
    connect();

    return () => {
      mountedRef.current = false;
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
      if (backoffTimeoutRef.current) {
        clearTimeout(backoffTimeoutRef.current);
        backoffTimeoutRef.current = null;
      }
      stopPolling();
    };
  }, [connect, stopPolling, enabled]);

  // Daily cleanup - run once per day on mount
  useEffect(() => {
    if (!enabled || !sideEffects) return;
    const today = new Date().toISOString().slice(0, 10);
    if (lastCleanupRef.current !== today) {
      lastCleanupRef.current = today;
      void cleanupNotificationsAdminApi().catch(() => {});
    }
  }, [enabled, sideEffects]);

  // Check due jobs and maintenance periodically
  useEffect(() => {
    if (!enabled || !sideEffects) return;
    void checkDueJobsAdminApi().catch(() => {});
    void triggerMaintenanceCheckApi().catch(() => {});

    const interval = setInterval(() => {
      void checkDueJobsAdminApi().catch(() => {});
      void triggerMaintenanceCheckApi().catch(() => {});
    }, DUE_JOBS_CHECK_INTERVAL);

    return () => clearInterval(interval);
  }, [enabled, sideEffects]);

  const markAsRead = useCallback(async (id: string) => {
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)),
    );
    await updateNotificationAdminApi(id, { is_read: true }).catch(() => {});
  }, []);

  const markAllAsRead = useCallback(async () => {
    const unread = notifications.filter((n) => !n.is_read);
    setNotifications((prev) =>
      prev.map((n) => ({ ...n, is_read: true })),
    );
    await Promise.all(
      unread.map((n) =>
        updateNotificationAdminApi(n.id, { is_read: true }).catch(() => {}),
      ),
    );
  }, [notifications]);

  const dismissNotification = useCallback(async (id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
    await updateNotificationAdminApi(id, { is_dismissed: true }).catch(() => {});
  }, []);

  const clearAll = useCallback(async () => {
    setNotifications([]);
    await cleanupNotificationsAdminApi({ deleteAll: true }).catch(() => {});
  }, []);

  const unreadCount = notifications.filter((n) => !n.is_read && !n.is_dismissed).length;

  return (
    <NotificationContext.Provider
      value={{
        notifications,
        unreadCount,
        isLoading,
        notify,
        markAsRead,
        markAllAsRead,
        dismissNotification,
        clearAll,
        refreshNotifications: loadNotifications,
      }}
    >
      {children}
      {/* Toast Container - rendered via portal to escape stacking context */}
      {portalMounted &&
        createPortal(
          <div
            style={{
              position: "fixed",
              zIndex: 9999,
              bottom: "1.5rem",
              left: "1.5rem",
              display: "flex",
              flexDirection: "column",
              gap: "0.75rem",
              pointerEvents: "none",
              direction: "rtl",
              maxWidth: "min(420px, calc(100vw - 3rem))",
            }}
          >
            {toasts.map((toast) => (
              <ToastItem key={toast.id} toast={toast} />
            ))}
          </div>,
          document.body,
        )}
    </NotificationContext.Provider>
  );
};

/** Toast tone: a dot + word colour only; the surface stays neutral (spec R3, §1.4 shadow-float). */
const variantDot: Record<ToastVariant, string> = {
  success: "bg-ok",
  error: "bg-late",
  warning: "bg-due",
  info: "bg-ink-3",
};

const ToastItem = ({ toast }: { toast: ToastNotification }) => (
  <div
    className={`pointer-events-auto w-full rounded-lg border bg-popover px-4 py-3 text-popover-foreground shadow-float ${
      toast.exiting ? "animate-toast-out" : "animate-toast-in"
    }`}
  >
    <div className="flex items-start gap-2.5">
      <span aria-hidden className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${variantDot[toast.variant]}`} />
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-semibold leading-5">{toast.title}</div>
        <div className="mt-0.5 line-clamp-2 text-[13px] leading-5 text-muted-foreground">{toast.message}</div>
      </div>
    </div>
  </div>
);
