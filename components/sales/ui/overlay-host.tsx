"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useOverlay, askHref } from "@/lib/sales/overlay-links";
import { NewClientSheet } from "@/components/sales/report/new-client-sheet";
import { AskSheet } from "@/components/sales/ai/ask-sheet";
import { QuickReportSheet } from "./quick-report-sheet";
import { useIsDesktop } from "./use-breakpoint";

/**
 * Mounts the overlay the URL asks for (spec §2.2): ?report=1 → QuickReportSheet, ?newClient=1 → NewClientSheet,
 * ?ask=1 → AskSheet (desktop; on phone it routes to /sales/ai). Rendered by the shell inside <Suspense>.
 * On /sales/report the page renders the form itself, so the report overlay is not mounted there.
 */
export function OverlayHost({ pathname }: { pathname: string }) {
  const router = useRouter();
  const { current, close } = useOverlay();
  const isDesktop = useIsDesktop();

  const askOnPhone = current?.kind === "ask" && isDesktop === false;
  const askQ = current?.kind === "ask" ? current.params.q : null;
  const askScope = current?.kind === "ask" ? current.params.scope : null;
  const askClient = current?.kind === "ask" ? current.params.client : null;
  useEffect(() => {
    if (askOnPhone) router.replace(askHref(askQ, pathname, { phone: true, scope: askScope, client: askClient }));
  }, [askOnPhone, askQ, askScope, askClient, pathname, router]);

  const onReportPage = pathname === "/sales/report";

  return (
    <>
      <QuickReportSheet
        open={current?.kind === "report" && !onReportPage}
        params={current?.kind === "report" ? current.params : {}}
        onClose={close}
      />
      <NewClientSheet
        open={current?.kind === "newClient"}
        name={current?.kind === "newClient" ? current.params.name : null}
        back={current?.kind === "newClient" ? current.params.back : null}
        onClose={close}
      />
      <AskSheet
        open={current?.kind === "ask" && isDesktop === true}
        q={askQ}
        scope={askScope}
        client={askClient}
        onClose={close}
      />
    </>
  );
}
