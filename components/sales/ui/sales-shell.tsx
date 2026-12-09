"use client";

import { Suspense, useEffect, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { PortalGate } from "@/contexts/PortalContext";
import { useSalesSession } from "@/lib/sales/use-sales-session";
import { reportHref } from "@/lib/sales/overlay-links";
import { useSalesResource } from "@/lib/sales/fetcher";
import { listDueFollowUps } from "@/lib/sales/data/followups";
import { listQuotes } from "@/lib/sales/data/quotes";
import { useSalesNotifications } from "@/components/sales/sales-notifications-bell";
import { SystemThemeSync } from "./account-menu";
import { BottomTabs } from "./bottom-tabs";
import { activeNavKey, bottomTabs, navItems, titleForPath } from "./nav-config";
import { OverlayHost } from "./overlay-host";
import { usePageMeta } from "./page-meta";
import { PhoneHeader } from "./phone-header";
import { SideNav } from "./side-nav";
import { ToastProvider } from "./toast";
import { TopBar } from "./top-bar";
import { useIsDesktop, useOnline } from "./use-breakpoint";

/**
 * The sales shell (spec §3.3, §4.0). Desktop ≥1024: right sidebar + top bar. Phone: sticky header + bottom tabs
 * (hidden while the report is open). Hosts the toast provider, the overlays (report / newClient / ask), the
 * old-hash redirects (§2.3) and the single bell. Pages render no chrome of their own.
 * The chrome is chosen in JS (not CSS) so the bell, search and nav exist once in the DOM per viewport.
 */

const customerRefFromPath = (pathname: string) => {
  const match = /^\/sales\/clients\/([^/]+)$/.exec(pathname);
  return match ? decodeURIComponent(match[1]) : null;
};

function HashRedirects({ pathname }: { pathname: string }) {
  const router = useRouter();
  useEffect(() => {
    if (pathname !== "/sales") return;
    const apply = () => {
      const hash = window.location.hash;
      if (hash === "#new-report") router.replace(reportHref("/sales"));
      else if (hash === "#my-reports") router.replace("/sales/activity?scope=mine");
    };
    apply();
    window.addEventListener("hashchange", apply);
    return () => window.removeEventListener("hashchange", apply);
  }, [pathname, router]);
  return null;
}

/** A quote joins the Today queue after this many days without an answer (same rule as היום, spec §4.2). */
const QUOTE_QUEUE_DAYS = 2;

/**
 * The "היום" badge (spec §2.1) = overdue + due-today follow-ups + my quotes waiting ≥2 days, i.e. the same count
 * as "לטיפול עכשיו". Refetches with every sales:invalidate. Until it loads, the bell's reminder count stands in.
 */
function useTodayQueueCount(enabled: boolean, fallback: number) {
  const queue = useSalesResource(enabled ? "shell:today-queue-count" : null, async (signal) => {
    const [followUps, quotes] = await Promise.all([listDueFollowUps({ signal }), listQuotes({}, signal)]);
    const due = followUps.items.filter((item) => item.due === "late" || item.due === "today").length;
    const stale = quotes.stale.filter((quote) => quote.status === "sent" && (quote.is_stale || quote.days_waiting >= QUOTE_QUEUE_DAYS)).length;
    return due + stale;
  });
  return queue.data ?? fallback;
}

function OfflineBar() {
  const online = useOnline();
  if (online) return null;
  return (
    <div role="status" className="border-b bg-muted px-4 py-2 text-center text-[13px] text-foreground">
      אין חיבור. נסו שוב כשהחיבור יחזור.
    </div>
  );
}

function ShellChrome({ children }: { children: ReactNode }) {
  const pathname = usePathname() || "/sales";
  const searchParams = useSearchParams();
  const router = useRouter();
  const session = useSalesSession();
  const isDesktop = useIsDesktop();
  const meta = usePageMeta();
  const { todayCount: reminderCount } = useSalesNotifications();
  const todayCount = useTodayQueueCount(Boolean(session.user), reminderCount);

  const navUser = { isManager: session.isManager };
  const badges = todayCount ? { today: todayCount } : {};
  const activeKey = activeNavKey(pathname);
  const reportOpen = searchParams?.get("report") === "1" || pathname === "/sales/report";
  const customerRef = customerRefFromPath(pathname);
  const ownMeta = meta && meta.path === pathname ? meta : null;
  const title = ownMeta?.title || titleForPath(pathname);

  const currentPath = () => {
    const query = searchParams?.toString() ?? "";
    return query ? `${pathname}?${query}` : pathname;
  };
  // ⊕ knows its context: on a customer page it opens the report with that customer.
  const handleReport = () => router.push(reportHref(currentPath(), { client: customerRef }), { scroll: false });

  if (isDesktop === null) return <main className="min-h-dvh bg-background">{children}</main>;

  if (isDesktop) {
    return (
      <div className="flex min-h-dvh bg-background">
        <SideNav
          items={navItems(navUser, badges)}
          activeKey={activeKey}
          user={session.user ? { name: session.user.full_name, roleLine: session.roleLine } : null}
          onReport={handleReport}
          canReport={session.canWrite || session.loading}
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar />
          <OfflineBar />
          <main id="sales-main" className="min-w-0 flex-1">{children}</main>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-background">
      <PhoneHeader title={title} back={ownMeta?.back ?? null} />
      <OfflineBar />
      {/* Clearance for the fixed bottom tabs, applied once here so old pages clear the bar too. */}
      <main id="sales-main" className={reportOpen ? "min-w-0" : "min-w-0 pb-[calc(72px+env(safe-area-inset-bottom))]"}>{children}</main>
      {!reportOpen ? (
        <BottomTabs
          tabs={bottomTabs(navUser, badges)}
          activeKey={activeKey}
          onReport={handleReport}
          reportContext={customerRef ? ownMeta?.title ?? null : null}
          canReport={session.canWrite || session.loading}
        />
      ) : null}
    </div>
  );
}

export function SalesShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() || "/sales";
  if (pathname === "/sales/login") return <>{children}</>;
  return (
    <PortalGate>
      <ToastProvider>
        <div dir="rtl">
          <SystemThemeSync />
          <HashRedirects pathname={pathname} />
          <Suspense fallback={<main className="min-h-dvh bg-background">{children}</main>}>
            <ShellChrome>{children}</ShellChrome>
          </Suspense>
          <Suspense fallback={null}>
            <OverlayHost pathname={pathname} />
          </Suspense>
        </div>
      </ToastProvider>
    </PortalGate>
  );
}
