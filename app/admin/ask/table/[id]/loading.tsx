import { AppPage } from "@/components/kit/page/app-page";
import { SkeletonRows } from "@/components/kit/data/states";

/** Skeleton in the real layout while the stored spec re-runs. */
export default function Loading() {
  return (
    <AppPage variant="fluid">
      <div className="space-y-1" aria-hidden>
        <div className="h-7 w-64 animate-pulse rounded bg-sunken" />
        <div className="h-4 w-80 animate-pulse rounded bg-sunken" />
      </div>
      <div className="rounded-lg border bg-card">
        <SkeletonRows count={8} variant="table" />
      </div>
    </AppPage>
  );
}
