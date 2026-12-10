"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { EmptyLine } from "@/components/kit/data/states";
import { stationTypeLabel } from "@/app/admin/stations/_components/station-labels";

/** "סוגי תחנות" (inside the תחנות ⋯ sheet): one row per type in use; clearing a type moves its stations to "אחר". */
export const StationTypeManager = ({ stationTypes, onClear }: { stationTypes: string[]; onClear: (stationType: string) => Promise<void> }) => {
  const [loadingKey, setLoadingKey] = useState<string | null>(null);

  const handleClear = async (stationType: string) => {
    setLoadingKey(stationType);
    try {
      await onClear(stationType);
    } finally {
      setLoadingKey(null);
    }
  };

  const types = stationTypes.filter((type) => type && type !== "other");
  if (!types.length) return <EmptyLine text="כל התחנות מסווגות כ'אחר'. סוג נקבע בעריכת תחנה." />;

  return (
    <ul className="divide-y rounded-lg border">
      {types.map((type) => (
        <li key={type} className="flex min-h-11 items-center justify-between gap-3 px-3 text-[13px]">
          <span title={type}>{stationTypeLabel(type)}</span>
          <Button type="button" size="sm" variant="ghost" disabled={loadingKey === type} onClick={() => void handleClear(type)}>
            {loadingKey === type ? "מעביר…" : "העברה ל'אחר'"}
          </Button>
        </li>
      ))}
    </ul>
  );
};
