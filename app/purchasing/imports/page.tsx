import { Suspense } from "react";
import { SkeletonRows } from "@/components/kit/data/states";
import { ImportFilesList } from "./_components/import-files-list";

/** תיקי יבוא (admin spec §5.14, R7). */
export default function ImportsPage() {
  return (
    <Suspense fallback={<div className="px-4 py-4 lg:px-5"><SkeletonRows count={10} variant="row" /></div>}>
      <ImportFilesList />
    </Suspense>
  );
}
