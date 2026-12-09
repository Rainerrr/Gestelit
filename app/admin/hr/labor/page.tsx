"use client";

import { Suspense } from "react";
import { useAdminGuard } from "@/hooks/useAdminGuard";
import { usePortal } from "@/contexts/PortalContext";
import { canAccessHr } from "@/lib/auth/hr-access";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { EmptyLine, SkeletonRows } from "@/components/kit/data/states";
import { LaborBoard } from "./_components/labor-board";

/**
 * עלות עבודה (admin spec §5.19, §6.6): labour cost by PKA and output vs standard by worker, with the setup and
 * stoppage Pareto. Moved from /admin/reports/labor (its "יום עובד" tab now lives in נוכחות ושעות). Behind the HR gate.
 * URL: ?tab=workers · ?period= (today|7d|month|quarter|custom) · ?from=&to= · ?sort= · ?below=1.
 */
export default function LaborPage() {
  const { hasAccess } = useAdminGuard();
  const { user } = usePortal();
  if (!hasAccess) return null;
  if (!canAccessHr(user))
    return (
      <AppPage variant="fluid">
        <PageHeader title="עלות עבודה" showTitleOnPhone />
        <EmptyLine text="עלות עבודה ותעריפים זמינים למורשי משאבי אנוש בלבד." />
      </AppPage>
    );
  return (
    <Suspense fallback={<div className="px-5 py-4"><SkeletonRows count={10} variant="row" /></div>}>
      <LaborBoard />
    </Suspense>
  );
}
