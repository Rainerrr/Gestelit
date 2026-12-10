"use client";

import { useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import type { ReportParams } from "@/lib/sales/overlay-links";
import { AppPage } from "@/components/sales/ui/app-page";
import { PageHeader } from "@/components/sales/ui/page-header";
import { SkeletonRows } from "@/components/sales/ui/states";
import { QuickReportForm } from "./quick-report-form";

const subscribe = () => () => undefined;

/**
 * The /sales/report page body: PageHeader "דיווח מהיר" (edit: "עריכת דיווח") + the form with its sticky footer.
 * The form reads per-device preferences (last type, drafts), so it renders after hydration only.
 */
export function ReportPage({ params }: { params: ReportParams }) {
  const router = useRouter();
  const mounted = useSyncExternalStore(subscribe, () => true, () => false);
  const title = params.edit ? "עריכת דיווח" : "דיווח מהיר";
  return (
    <AppPage narrow className="max-w-[640px]">
      <PageHeader title={title} />
      <div className="flex flex-col">
        {mounted ? (
          <QuickReportForm
            key={`${params.client ?? ""}|${params.edit ?? ""}|${params.resolves ?? ""}`}
            params={params}
            variant="page"
            onSent={() => router.push("/sales")}
          />
        ) : (
          <SkeletonRows count={5} variant="item" />
        )}
      </div>
    </AppPage>
  );
}
