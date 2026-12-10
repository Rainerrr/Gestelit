"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { EmptyLine } from "@/components/kit/data/states";

/** "מחלקות" (inside the עובדים ⋯ sheet): one row per department in use; clearing one leaves its workers without one. */
export const DepartmentManager = ({ departments, onClear }: { departments: string[]; onClear: (department: string) => Promise<void> }) => {
  const [loadingKey, setLoadingKey] = useState<string | null>(null);

  const handleClear = async (department: string) => {
    setLoadingKey(department);
    try {
      await onClear(department);
    } finally {
      setLoadingKey(null);
    }
  };

  if (!departments.length) return <EmptyLine text="עדיין לא הוגדרו מחלקות. מחלקה נקבעת בעריכת עובד." />;

  return (
    <ul className="divide-y rounded-lg border">
      {departments.map((department) => (
        <li key={department} className="flex min-h-11 items-center justify-between gap-3 px-3 text-[13px]">
          <span>{department}</span>
          <Button type="button" size="sm" variant="ghost" disabled={loadingKey === department} onClick={() => void handleClear(department)}>
            {loadingKey === department ? "מסיר…" : "הסרת המחלקה"}
          </Button>
        </li>
      ))}
    </ul>
  );
};
