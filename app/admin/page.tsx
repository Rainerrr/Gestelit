import { Suspense } from "react";
import { TodayBoard } from "./_components/home/today-board";

/** היום (admin spec §5.2): the owner board. */
export default function AdminTodayPage() {
  return (
    <Suspense fallback={null}>
      <TodayBoard />
    </Suspense>
  );
}
