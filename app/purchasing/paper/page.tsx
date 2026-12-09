import { Suspense } from "react";
import { SkeletonRows } from "@/components/kit/data/states";
import { PaperBoard } from "./_components/paper-board";

/** נייר (admin spec §5.13, R6). */
export default function PaperPage() {
  return (
    <Suspense fallback={<div className="px-4 py-4 lg:px-5"><SkeletonRows count={10} variant="row" /></div>}>
      <PaperBoard />
    </Suspense>
  );
}
