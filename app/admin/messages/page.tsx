"use client";

import { Suspense } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { AdminChatConsole, FloorMessageSheetFromUrl } from "@/components/chat/chat-ui";

/**
 * הודעות לרצפה `/admin/messages` (admin spec §5.11): out of the nav until floor adoption (decision Q4), reachable
 * from עבודות / משמרת and the bell. One list + one thread; "הודעה חדשה" opens the sheet (?message=1).
 */
function MessagesPage() {
  const router = useRouter();
  const pathname = usePathname() || "/admin/messages";
  const searchParams = useSearchParams();

  const openSheet = () => {
    const next = new URLSearchParams(searchParams?.toString() ?? "");
    next.set("message", "1");
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };

  return (
    <AppPage variant="fluid">
      <PageHeader
        title="הודעות לרצפה"
        context="שיחות עם העובדים שבמשמרת"
        actions={[<Button key="new" type="button" variant="outline" onClick={openSheet}>הודעה חדשה</Button>]}
        showTitleOnPhone
        screen={{ screen: "messages", filters: {}, counts: {} }}
      />
      <AdminChatConsole />
      <FloorMessageSheetFromUrl />
    </AppPage>
  );
}

export default function AdminMessagesPage() {
  return (
    <Suspense fallback={null}>
      <MessagesPage />
    </Suspense>
  );
}
