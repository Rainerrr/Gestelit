import { Suspense } from "react";
import { ReleaseBoard } from "./_components/release-board";

/** שחרור מ-BINA (admin spec §5.6). Tabs and filters live in the URL, hence the Suspense boundary. */
export default function ReleasePage() {
  return (
    <Suspense fallback={null}>
      <ReleaseBoard />
    </Suspense>
  );
}
