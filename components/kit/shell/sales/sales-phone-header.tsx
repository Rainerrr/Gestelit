"use client";

import Link from "next/link";
import { PrintSignature } from "@/components/kit/shell/print-navigation";
import { usePathname } from "next/navigation";
import { PressMark } from "@/components/kit/press-icons";
import { ArrowRight, Plus } from "lucide-react";
import { SalesNotificationsBell } from "@/components/sales/sales-notifications-bell";
import { useSalesSession } from "@/lib/sales/use-sales-session";
import { askContextForPath, askHref, reportHref } from "@/lib/sales/overlay-links";
import { cn } from "@/lib/utils";
import { AccountMenu, Avatar } from "@/components/kit/shell/account-menu";
import { GlobalSearch } from "@/components/kit/shell/sales/sales-global-search";
import { tokens } from "@/components/kit/tokens";

/**
 * Phone header (52px, sticky, spec §2.1): start = page title (or "→ {parent}" back link on detail pages);
 * end = 🔍 · ✦ · 🔔 · avatar menu. The home view carries the original Gestelit logo.
 */
export function PhoneHeader({ title, back }: { title: string; back?: { href: string; label: string } | null }) {
  const session = useSalesSession();
  const pathname = usePathname() || "/sales";
  // ✦ inherits the page's scope (§4.10): /sales/ai?client=… on a customer page, ?scope=team on צוות.
  const ask = askContextForPath(pathname);
  const askLink = askHref(null, pathname, { phone: true, client: ask.client, scope: ask.scope });
  return (
    <header className="print-phone sticky top-0 z-30 flex h-[52px] shrink-0 items-center gap-1 border-b bg-card ps-5 pe-2 backdrop-blur">
      {!back ? <PrintSignature compact /> : null}
      <div className="min-w-0 flex-1">
        {back ? (
          <Link href={back.href} className={cn("inline-flex min-h-11 max-w-full items-center gap-1 text-[16px] font-medium", tokens.focusRing)}>
            <ArrowRight className="h-5 w-5 shrink-0" aria-hidden />
            <span className="truncate">{back.label}</span>
          </Link>
        ) : (
          <div className="flex min-w-0 flex-col leading-tight">
            <span className="text-[12px] font-medium text-primary">מכירות</span>
            <p className="truncate text-[17px] font-semibold" aria-hidden>{pathname === "/sales/ai" ? <><span className="sales-title-full">{title}</span><span className="sales-title-short">שאלו</span></> : title}</p>
          </div>
        )}
      </div>
      <GlobalSearch variant="icon" />
      {session.canAskAi && pathname !== "/sales/ai" ? (
        <Link href={askLink} aria-label="שאלו את הנתונים" className={cn("flex h-11 w-11 items-center justify-center rounded-md hover:bg-accent", tokens.focusRing)}>
          <PressMark aria-hidden className="h-5 w-5 text-primary" />
        </Link>
      ) : null}
      {pathname === "/sales/ai" && session.canWrite ? (
        <Link href={reportHref("/sales/ai")} aria-label="דיווח מהיר" className="grid size-11 place-items-center rounded-xl text-primary hover:bg-accent"><Plus size={22} /></Link>
      ) : null}
      <SalesNotificationsBell />
      <AccountMenu
        showClients={session.isManager}
        trigger={(
          <button type="button" aria-label="תפריט חשבון" className={cn("flex h-11 w-11 items-center justify-center rounded-md", tokens.focusRing)}>
            <Avatar name={session.user?.full_name ?? ""} />
          </button>
        )}
      />
    </header>
  );
}
