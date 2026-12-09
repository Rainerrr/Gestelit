import { Suspense } from "react";
import { SalesDailyLogDashboard } from "./_components/sales-daily-log-dashboard";

/** יומן מכירות (admin spec §5.22, transitional; Q3: kept until /sales/team parity). Filters live in the URL. */
export default function SalesDailyLogPage() {
  return (
    <Suspense fallback={null}>
      <SalesDailyLogDashboard />
    </Suspense>
  );
}
