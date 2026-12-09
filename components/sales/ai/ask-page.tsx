"use client";

import { useCallback } from "react";
import { AppPage } from "@/components/sales/ui/app-page";
import { PageHeader } from "@/components/sales/ui/page-header";
import { EmptyState } from "@/components/sales/ui/states";
import { useSalesSession } from "@/lib/sales/use-sales-session";
import { useUrlFilters, type FilterSchema } from "@/lib/sales/url-state";
import { AskPanel } from "./ask-panel";

/**
 * /sales/ai (spec §4.10): the ask chat as a page. Phone: bottom tabs stay visible and the composer sits 16px
 * above them. ?q= is sent once and then dropped from the URL, so a refresh does not ask again.
 */

const ASK_SCHEMA = {
  q: { kind: "string" },
  scope: { kind: "string" },
  client: { kind: "string" },
} as const satisfies FilterSchema;

export function AskPage() {
  const session = useSalesSession();
  const { values, set } = useUrlFilters(ASK_SCHEMA);
  const handleConsumed = useCallback(() => set({ q: null }), [set]);
  return (
    <AppPage className="flex min-h-[calc(100dvh-124px-env(safe-area-inset-bottom))] flex-col lg:min-h-[calc(100dvh-56px)]">
      {/* The shared 1120 frame keeps the h1 where every other page's sits; the 760 chat column starts at it (as settings does). */}
      <div className="flex w-full max-w-[760px] flex-1 flex-col space-y-6">
        <PageHeader title="שאלו את הנתונים" />
        {!session.loading && session.user && !session.canAskAi ? (
          <EmptyState text="אין הרשאה לפעולה הזו." />
        ) : (
          <AskPanel variant="page" q={values.q} scope={values.scope} client={values.client} onQuestionConsumed={handleConsumed} />
        )}
      </div>
    </AppPage>
  );
}
