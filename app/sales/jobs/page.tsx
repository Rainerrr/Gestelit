import { Suspense } from "react";
import { JobsPage } from "@/components/sales/jobs/jobs-page";

/** עבודות (spec §4.9). Absorbs JobLookup and the old business "orders" report (/sales/business redirects here). */
export default function SalesJobsPage() {
  return (
    <Suspense fallback={null}>
      <JobsPage />
    </Suspense>
  );
}
