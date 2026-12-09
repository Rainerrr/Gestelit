import { Suspense } from "react";
import { WorkersScreen } from "./_components/workers-screen";

/** עובדים (admin spec §5.10): floor workers with the adoption columns. */
export default function WorkersPage() {
  return (
    <Suspense fallback={null}>
      <WorkersScreen />
    </Suspense>
  );
}
