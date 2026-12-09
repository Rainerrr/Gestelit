import { Suspense } from "react";
import { StationsScreen } from "./_components/stations-screen";

/** תחנות (admin spec §5.9): stations, and their maintenance with `?view=maintenance`. */
export default function StationsPage() {
  return (
    <Suspense fallback={null}>
      <StationsScreen />
    </Suspense>
  );
}
