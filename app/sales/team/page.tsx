import { Suspense } from "react";
import { TeamPage } from "@/components/sales/team/team-page";

/** צוות (spec §4.8). Managers only; the page sends reps to /sales. */
export default function SalesTeamPage() {
  return (
    <Suspense fallback={null}>
      <TeamPage />
    </Suspense>
  );
}
