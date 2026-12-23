"use client";

import { useCallback } from "react";
import { PressMark } from "@/components/kit/press-icons";
import { AppPage } from "@/components/sales/ui/app-page";
import { PageHeader } from "@/components/sales/ui/page-header";
import Link from "next/link";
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
    <AppPage className="directory-page flex min-h-[calc(100dvh-124px-env(safe-area-inset-bottom))] flex-col lg:min-h-[calc(100dvh-56px)]">
      <div className="mx-auto flex w-full min-w-0 flex-1 flex-col">
        <PageHeader title="שאלו את הנתונים" titleAddon={<PressMark className="order-first size-[30px] text-primary" />} />
        {session.loading ? (
          <p role="status" className="directory-status">בודק הרשאות…</p>
        ) : session.error || !session.user ? (
          <div role="alert" className="directory-status">
            לא הצלחנו לבדוק את ההרשאות.
            <button onClick={session.reload}>ניסיון נוסף</button>
          </div>
        ) : !session.canAskAi ? (
          <div className="directory-status">
            אין הרשאה לשאול שאלות על נתוני המכירות.
            <Link href="/sales">חזרה למסך היום</Link>
          </div>
        ) : (
          <AskPanel key={session.user.id} variant="page" q={values.q} scope={values.scope} client={values.client} onQuestionConsumed={handleConsumed} />
        )}
      </div>
    </AppPage>
  );
}
