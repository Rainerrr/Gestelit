import { Suspense } from "react";
import { SkeletonRows } from "@/components/kit/data/states";
import { ProcurementLedger } from "./_components/procurement-ledger";

/** רכש (admin spec §5.12): Hila's ledger. Rendered inside the portal shell (app/purchasing/layout.tsx). */
export default function PurchasingPage() {
  return (
    <Suspense fallback={<div className="px-4 py-4 lg:px-5"><SkeletonRows count={12} variant="row" /></div>}>
      <ProcurementLedger />
    </Suspense>
  );
}
