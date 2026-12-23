"use client";

import { PressMark } from "@/components/kit/press-icons";

import { Button } from "@/components/ui/button";
import { SalesNotificationsBell } from "@/components/sales/sales-notifications-bell";
import { usePathname } from "next/navigation";
import { askContextForPath, useOverlay } from "@/lib/sales/overlay-links";
import { useSalesSession } from "@/lib/sales/use-sales-session";
import { GlobalSearch } from "@/components/kit/shell/sales/sales-global-search";

/**
 * Desktop top bar (56px, spec §2.1): GlobalSearch field at the start; ✦ שאלו את הנתונים (ghost) + bell at the end.
 * ✦ inherits the page's scope (§4.10): the customer on a customer page, team on צוות.
 */
export function TopBar() {
  const overlay = useOverlay();
  const session = useSalesSession();
  const pathname = usePathname() || "/sales";
  return (
    <div className="print-toolbar sticky top-0 z-30 flex h-14 shrink-0 items-center gap-3 border-b bg-card px-5">
      <GlobalSearch variant="field" className="flex-1" />
      <div className="ms-auto flex items-center gap-2">
        {session.canAskAi && pathname !== "/sales/ai" ? (
          // Same anatomy as the portal top bar (A1): the typographic ✦ and the short label "שאלו".
          <Button type="button" variant="ghost" className="print-ask h-9 gap-2 rounded-lg bg-primary-tint px-3 text-[14px] font-medium text-primary hover:bg-primary/15 hover:text-primary aria-pressed:bg-primary-fill aria-pressed:text-primary-fill-foreground" aria-label="שאלו את הנתונים" onClick={() => overlay.open("ask", askContextForPath(pathname))}>
            <PressMark aria-hidden className="h-4 w-4" />
            שאלו
          </Button>
        ) : null}
        <SalesNotificationsBell />
      </div>
    </div>
  );
}
