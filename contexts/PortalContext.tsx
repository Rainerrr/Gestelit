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
import type { PortalUser } from "@/lib/auth/portal-session";
import { usePathname, useRouter } from "next/navigation";
import { canOpenPage, landingForRole } from "@/lib/auth/portal-policy";
import { signInPathFor } from "@/lib/auth/next-path";
import {
  classifySessionResponse,
  INITIAL_PORTAL_STATE,
  nextPortalState,
  portalConnection,
  portalLoading,
  refreshRetryDelayMs,
  type PortalConnection,
  type PortalRefreshOutcome,
  type PortalRefreshState,
} from "@/lib/auth/portal-refresh";
import { readJsonResponse } from "@/lib/utils/safe-json";
import { canAccessHrRole } from "@/lib/auth/hr-access";
import { withReadDeadline } from "@/lib/client-cache/read-deadline";
import { cacheOwner, installWriteInvalidation, setCacheOwner } from "@/lib/client-cache/store";
import {
  installNavPrefetch,
  prefetchRoute,
  readPrefetchContext,
  rememberPrefetchContext,
  scheduleIdlePrefetch,
  setPrefetchContext,
  type PrefetchContext,
} from "@/lib/nav/prefetch-routes";

type PortalContextValue = {
  user: PortalUser | null;
  loading: boolean;
  /** Blocking: no known user and the session check failed repeatedly. */
  error: boolean;
  /** "reconnecting" keeps the page and shows a small banner. */
  connection: PortalConnection;
  refresh: () => Promise<void>;
};

const Context = createContext<PortalContextValue>({
  user: null,
  loading: true,
  error: false,
  connection: "ok",
  refresh: async () => {},
});

const POLL_INTERVAL_MS = 60_000;

/** Cache owner + prefetch context follow the signed-in user (lib/client-cache, lib/nav/prefetch-routes). */
const applyUser = (user: PortalUser | null) => {
  const scope = user ? `${user.id}:${user.portal_role}:${user.session_version}` : null;
  const changed = cacheOwner() !== scope;
  setCacheOwner(scope);
  if (!user) {
    setPrefetchContext(null);
    rememberPrefetchContext(null);
    return;
  }
  const previous = readPrefetchContext();
  const ctx: PrefetchContext = {
    role: user.portal_role,
    hr: canAccessHrRole(user.portal_role),
    salesManager: previous?.role === user.portal_role ? previous.salesManager : false,
  };
  setPrefetchContext(ctx);
  rememberPrefetchContext(ctx);
  if (changed) prefetchRoute(window.location.pathname, ctx);
  scheduleIdlePrefetch(ctx, window.location.pathname);
};

const rememberAdminFlag = (user: PortalUser | null) => {
  try {
    if (user?.portal_role === "admin") localStorage.setItem("isAdmin", "true");
    else localStorage.removeItem("isAdmin");
  } catch {
    // Storage may be blocked; the flag is only a UI hint.
  }
};

export function PortalProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<PortalRefreshState>(INITIAL_PORTAL_STATE);
  const stateRef = useRef(state);
  const inFlight = useRef<Promise<void> | null>(null);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const runRef = useRef<() => Promise<void>>(async () => {});

  const run = useCallback(async () => {
    let outcome: PortalRefreshOutcome;
    try {
      outcome = await withReadDeadline(async (signal) => {
        const response = await fetch("/api/auth/session", { cache: "no-store", signal });
        return classifySessionResponse(await readJsonResponse(response));
      }, { timeoutMs: 8_000 });
    } catch {
      outcome = { kind: "failure" };
    }
    const next = nextPortalState(stateRef.current, outcome);
    stateRef.current = next;
    setState(next);
    if (outcome.kind !== "failure") {
      rememberAdminFlag(next.user);
      applyUser(next.user);
    }
    if (retryTimer.current) clearTimeout(retryTimer.current);
    retryTimer.current = null;
    if (next.consecutiveFailures > 0)
      retryTimer.current = setTimeout(
        () => void runRef.current(),
        refreshRetryDelayMs(next.consecutiveFailures, Math.random()),
      );
  }, []);

  const refresh = useCallback(() => {
    // Focus, the poll and a retry can fire together; share one request.
    if (!inFlight.current)
      inFlight.current = run().finally(() => {
        inFlight.current = null;
      });
    return inFlight.current;
  }, [run]);

  useEffect(() => {
    runRef.current = refresh;
  }, [refresh]);

  useEffect(() => {
    try {
      localStorage.removeItem("adminPassword");
    } catch {
      // ignore
    }
    installWriteInvalidation();
    installNavPrefetch();
    void refresh();
    const timer = setInterval(() => { if (!document.hidden) void refresh(); }, POLL_INTERVAL_MS);
    const onFocus = () => void refresh();
    const onOnline = () => void refresh();
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);
    const onVisible = () => { if (!document.hidden) void refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      if (retryTimer.current) clearTimeout(retryTimer.current);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  const connection = portalConnection(state);
  return (
    <Context.Provider
      value={{
        user: state.user,
        loading: portalLoading(state),
        error: connection === "blocked",
        connection,
        refresh,
      }}
    >
      {children}
    </Context.Provider>
  );
}

export const usePortal = () => useContext(Context);

/** Small non-blocking notice while the session check is failing. */
export function PortalReconnectBanner() {
  const { connection, user } = usePortal();
  if (connection !== "reconnecting" || !user) return null;
  return (
    <div
      dir="rtl"
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-2 z-[60] flex justify-center px-4"
    >
      <span className="flex items-center gap-2 rounded-md border border-border bg-background/95 px-3 py-1.5 text-xs text-foreground shadow-sm">
        <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" aria-hidden />
        החיבור נותק, מנסה שוב
      </span>
    </div>
  );
}

export function PortalGate({ children }: { children: ReactNode }) {
  const { user, loading, error, refresh } = usePortal(),
    path = usePathname(),
    router = useRouter();
  const allowed = !!user && canOpenPage(user.portal_role, path);
  useEffect(() => {
    if (loading || error || allowed) return;
    const search =
      typeof window === "undefined" ? "" : window.location.search;
    router.replace(
      user ? landingForRole(user.portal_role) : signInPathFor(path, search),
    );
  }, [user, loading, error, allowed, router, path]);
  if (error)
    return (
      <div dir="rtl" className="mx-auto max-w-md p-8">
        <p>לא ניתן לבדוק את ההרשאות כרגע.</p>
        <p className="mt-2 text-sm text-muted-foreground">
          ייתכן שהחיבור לאינטרנט או רשת המשרד חוסמים את המערכת. ממשיכים לנסות
          ברקע.
        </p>
        <div className="mt-4 flex gap-4 text-sm">
          <button className="underline" onClick={() => void refresh()}>
            ניסיון נוסף
          </button>
          <a className="underline" href="/status">
            בדיקת מצב החיבור
          </a>
        </div>
      </div>
    );
  if (loading || !allowed)
    return (
      <p dir="rtl" role="status" className="p-8 text-center">
        בודקים את פרטי הכניסה…
      </p>
    );
  return (
    <>
      <PortalReconnectBanner />
      {children}
    </>
  );
}
