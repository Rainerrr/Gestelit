"use client";

import { detachDevice } from "@/lib/automations/device";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Section } from "@/components/sales/ui/section";
import { SkeletonRows } from "@/components/sales/ui/states";
import { tokens } from "@/components/sales/ui/tokens";
import { usePortal } from "@/contexts/PortalContext";
import { useSalesSession } from "@/lib/sales/use-sales-session";

/** חשבון (spec §4.12): name · role line · email, and יציאה (outline). Same sign-out as the account menu. */
export function AccountSection() {
  const session = useSalesSession();
  const router = useRouter();
  const { refresh } = usePortal();
  const [busy, setBusy] = useState(false);

  const handleLogout = async () => {
    setBusy(true);
    await detachDevice().catch(() => null);
    await fetch("/api/auth/session", { method: "DELETE" }).catch(() => null);
    try {
      localStorage.removeItem("isAdmin");
    } catch {
      // Storage blocked: nothing to clear.
    }
    await refresh();
    router.replace("/sign-in");
  };

  const user = session.user;
  return (
    <Section title="חשבון">
      <div className="space-y-4">
        {session.loading && !user ? (
          <SkeletonRows count={1} variant="line" className="max-w-xs" />
        ) : user ? (
          <p className={tokens.body}>
            <span className="font-medium">{user.full_name}</span>
            <span className="text-muted-foreground"> · {session.roleLine}</span>
            {user.email ? <span className="text-muted-foreground"> · <bdi dir="ltr">{user.email}</bdi></span> : null}
          </p>
        ) : null}
        <Button variant="outline" className="h-11 w-full sm:w-auto lg:h-9" onClick={() => router.push("/account/automations")}>דוח יומי והתראות</Button>
        <Button variant="outline" className="h-11 w-full sm:w-auto lg:h-9" disabled={busy} onClick={() => void handleLogout()}>יציאה</Button>
      </div>
    </Section>
  );
}
