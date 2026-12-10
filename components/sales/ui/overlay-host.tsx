"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { usePortal } from "@/contexts/PortalContext";
import { useAssistantDock } from "@/components/ai/assistant-dock";
import { useOverlay, askHref } from "@/lib/sales/overlay-links";
import { NewClientSheet } from "@/components/sales/report/new-client-sheet";
import { AskSheet } from "@/components/sales/ai/ask-sheet";
import { QuickReportSheet } from "./quick-report-sheet";
import { useIsDesktop } from "./use-breakpoint";

/**
 * Mounts the overlay the URL asks for (spec §2.2): ?report=1 → QuickReportSheet, ?newClient=1 → NewClientSheet,
 * ?ask=1 → AskSheet (desktop; on phone it routes to /sales/ai). Rendered by the shell inside <Suspense>.
 * On /sales/report the page renders the form itself, so the report overlay is not mounted there.
 *
 * Admin viewing /sales/* (A1/A2, §4.4): there is one assistant. Every sales ✦ entry (top bar, צוות, a customer
 * page, the search "ask" option) opens the portal ✦ dock instead of the sales sheet: it pushes the page, keeps
 * the history / saved / memory tabs and shows the salesTeam chips. The sales sheet stays for sales roles.
 */
export function OverlayHost({ pathname }: { pathname: string }) {
  const router = useRouter();
  const { current, close } = useOverlay();
  const isDesktop = useIsDesktop();

  const { user } = usePortal();
  const dock = useAssistantDock();
  const toDock = user?.portal_role === "admin";
  const askOnPhone = current?.kind === "ask" && isDesktop === false && !toDock;
  const askQ = current?.kind === "ask" ? current.params.q : null;
  const askScope = current?.kind === "ask" ? current.params.scope : null;
  const askClient = current?.kind === "ask" ? current.params.client : null;
  useEffect(() => {
    if (askOnPhone) router.replace(askHref(askQ, pathname, { phone: true, scope: askScope, client: askClient }));
  }, [askOnPhone, askQ, askScope, askClient, pathname, router]);

  // Admin: hand ?ask=1 to the dock once, then drop the sales overlay params.
  const handedOff = useRef<string | null>(null);
  const askOpen = current?.kind === "ask";
  useEffect(() => {
    if (!toDock || !askOpen) {
      handedOff.current = null;
      return;
    }
    const key = `${askQ ?? ""}|${askScope ?? ""}|${askClient ?? ""}`;
    if (handedOff.current === key) return;
    handedOff.current = key;
    const question = askQ?.trim();
    if (question) dock.ask({ prompt: question, label: question });
    else dock.open({ tab: "chat" });
    close();
  }, [toDock, askOpen, askQ, askScope, askClient, dock, close]);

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
        open={current?.kind === "ask" && isDesktop === true && !toDock}
        q={askQ}
        scope={askScope}
        client={askClient}
        onClose={close}
      />
    </>
  );
}
