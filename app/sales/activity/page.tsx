import { Suspense } from "react";
import { ActivityPage } from "@/components/sales/activity/activity-page";

/** פעילות (spec §4.5). The page reads its filters from the URL, hence the Suspense boundary. */
export default function SalesActivityPage() {
  return (
    <Suspense fallback={null}>
      <ActivityPage />
    </Suspense>
  );
}
