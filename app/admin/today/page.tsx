import { Suspense } from "react";
import { TodayBoard } from "../_components/home/today-board";

/** היום (admin spec §5.2): the operational owner board, one click from תמונת מצב ("דורש טיפול היום ›"). */
export default function AdminTodayPage() {
  return (
    <Suspense fallback={null}>
      <TodayBoard />
    </Suspense>
  );
}
