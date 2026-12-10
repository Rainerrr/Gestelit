import { Suspense } from "react";
import { SkeletonRows } from "@/components/kit/data/states";
import { SuppliersBoard } from "./_components/suppliers-board";

/** ספקים (admin spec §5.15). */
export default function SuppliersPage() {
  return (
    <Suspense fallback={<div className="px-4 py-4 lg:px-5"><SkeletonRows count={10} variant="row" /></div>}>
      <SuppliersBoard />
    </Suspense>
  );
}
