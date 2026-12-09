import { Suspense } from "react";
import { FloorBoard } from "./_components/floor-board";

/** עבודות: the floor board (admin spec §5.4). Filters live in the URL, hence the Suspense boundary. */
export default function JobsPage() {
  return (
    <Suspense fallback={null}>
      <FloorBoard />
    </Suspense>
  );
}
