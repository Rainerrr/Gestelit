import { Suspense } from "react";
import { FloorMessageSheetFromUrl } from "@/components/chat/chat-ui";
import { FloorBoard } from "./_components/floor-board";

/** עבודות: the floor board (admin spec §5.4). Filters live in the URL, hence the Suspense boundary. */
export default function JobsPage() {
  return (
    <Suspense fallback={null}>
      <FloorBoard />
      {/* הודעה לרצפה (§5.11): the drawer links to ?message=1&station=<id>. */}
      <FloorMessageSheetFromUrl />
    </Suspense>
  );
}
