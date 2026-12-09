import { Suspense } from "react";
import { AlertsView } from "./_components/alerts-view";

/** התראות (admin spec §5.23): the actionable alerts inbox for every portal role. */
export default function AlertsPage() {
  return (
    <Suspense fallback={null}>
      <AlertsView />
    </Suspense>
  );
}
