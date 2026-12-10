import { Suspense } from "react";
import { WeeklyView } from "../_components/home/weekly-view";

/** השבוע (admin spec §5.3): the weekly review. Moved here from /admin/bina/weekly. */
export default function AdminWeeklyPage() {
  return (
    <Suspense fallback={null}>
      <WeeklyView />
    </Suspense>
  );
}
