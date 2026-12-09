import { Suspense } from "react";
import { TodayPage, TodaySkeleton } from "@/components/sales/today/today-page";

/** היום: the landing page of every sales role (spec §4.2, §4.3). Suspense because overlays read the search params. */
export default function SalesTodayRoute() {
  return (
    <Suspense fallback={<TodaySkeleton />}>
      <TodayPage />
    </Suspense>
  );
}
