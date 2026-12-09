"use client";

import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { EmptyLine } from "@/components/kit/data/states";

/**
 * התראות (admin spec §5.23). F0 STUB, owned by P1 from here: the actionable alerts inbox for every portal role
 * (grouped by area, each row a link, "סימון הכל כנקרא"). Until P1 lands, the bell in the top bar lists them.
 */
export default function AlertsPage() {
  return (
    <AppPage variant="fluid">
      <PageHeader title="התראות" context="התראות שדורשות טיפול, מכל האזורים" screen={{ screen: "alerts", filters: {}, counts: {} }} />
      <EmptyLine text="הרשימה המלאה תופיע כאן. בינתיים ההתראות זמינות בפעמון שבראש המסך." />
    </AppPage>
  );
}
