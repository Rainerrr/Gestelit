import { Suspense } from "react";
import { DashboardPage } from "./_components/dashboard/dashboard-page";

/** תמונת מצב: the admin home dashboard (owner feedback 10 Dec 2026). The operational board moved to /admin/today. */
export default function AdminHomePage() {
  return (
    <Suspense fallback={null}>
      <DashboardPage />
    </Suspense>
  );
}
