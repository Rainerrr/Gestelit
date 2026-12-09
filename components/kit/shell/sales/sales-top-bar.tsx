"use client";

import { Sparkles } from "lucide-react";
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
    <div className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-3 border-b bg-background/95 px-6 backdrop-blur">
      <GlobalSearch variant="field" className="flex-1" />
      <div className="ms-auto flex items-center gap-1">
        {session.canAskAi ? (
          <Button type="button" variant="ghost" className="h-9 gap-1.5 text-[14px]" aria-label="שאלו את הנתונים" onClick={() => overlay.open("ask", askContextForPath(pathname))}>
            <Sparkles className="text-primary" aria-hidden />
            שאלו את הנתונים
          </Button>
        ) : null}
        <SalesNotificationsBell />
      </div>
    </div>
  );
}
