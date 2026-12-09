"use client";

import { useEffect } from "react";
import { AppPage } from "@/components/sales/ui/app-page";
import { PageHeader } from "@/components/sales/ui/page-header";
import { AccountSection } from "./account-section";
import { CalendarSection } from "./calendar-section";
import { ThemeSection } from "./theme-section";

/** הגדרות (spec §4.12): יומן Outlook (#calendar, absorbs /sales/calendar) · תצוגה · חשבון. Max width 640, start-aligned so the h1 sits where every other page's does. */
export function SettingsPage() {
  useEffect(() => {
    // The page renders on the client, so the browser's own jump to #calendar may run before the section exists.
    if (window.location.hash === "#calendar") document.getElementById("calendar")?.scrollIntoView({ block: "start" });
  }, []);

  return (
    <AppPage>
      {/* The page keeps the shared 1120 frame so the h1 lines up with other pages; the 640 column starts at it. */}
      <div className="max-w-[640px] space-y-6">
        <PageHeader title="הגדרות" />
        <CalendarSection />
        <ThemeSection />
        <AccountSection />
      </div>
    </AppPage>
  );
}
