"use client";

import { Suspense } from "react";
import { useAdminGuard } from "@/hooks/useAdminGuard";
import { usePortal } from "@/contexts/PortalContext";
import { canAccessHr } from "@/lib/auth/hr-access";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { EmptyLine, SkeletonRows } from "@/components/kit/data/states";
import { AttendanceBoard } from "./_components/attendance-board";

/**
 * נוכחות ושעות (admin spec §5.18, §6.6): week grid by worker and a daily log, exceptions first. Merges the old
 * labour "יום עובד" tab. Every filter is in the URL: ?tab=log · ?week= · ?status=flagged · ?date= · ?q= · ?day= (drawer)
 * · ?settings=1 (import, rates, thresholds). HR data: behind canAccessHr.
 */
export default function AttendancePage() {
  const { hasAccess } = useAdminGuard();
  const { user } = usePortal();
  if (!hasAccess) return null;
  if (!canAccessHr(user))
    return (
      <AppPage variant="fluid">
        <PageHeader title="נוכחות ושעות" showTitleOnPhone />
        <EmptyLine text="נתוני נוכחות ותעריפים זמינים למורשי משאבי אנוש בלבד." />
      </AppPage>
    );
  return (
    <Suspense fallback={<div className="px-5 py-4"><SkeletonRows count={10} variant="row" /></div>}>
      <AttendanceBoard />
    </Suspense>
  );
}
