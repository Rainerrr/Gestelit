import { Suspense } from "react";
import { FloorReports } from "./_components/floor-reports";

/** דיווחי רצפה (admin spec §5.7): malfunctions, general and scrap reports in one inbox, `?type=` picks one. */
export default function FloorReportsPage() {
  return (
    <Suspense fallback={null}>
      <FloorReports />
    </Suspense>
  );
}
