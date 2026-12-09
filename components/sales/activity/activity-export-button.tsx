"use client";

import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { salesFetchBlob, SalesApiError } from "@/lib/sales/fetcher";
import { activityExportUrl, type ActivityFilters } from "@/lib/sales/data/activity";
import { israelDate } from "@/lib/sales/dates";
import { useToast } from "@/components/sales/ui/toast";

/**
 * "ייצוא ל-Excel" (spec §4.5, H3): always ghost, only with sales_export (the caller decides). While the file is
 * built the button reads "מכין קובץ…" and is disabled. Same filters as the screen, through the adapter's export URL.
 */
export function ActivityExportButton({ filters, className }: { filters: ActivityFilters; className?: string }) {
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();

  const handleExport = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { blob, filename } = await salesFetchBlob(activityExportUrl(filters));
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename ?? `gestelit-activity-${israelDate()}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      toast({ text: error instanceof SalesApiError ? error.message : "לא הצלחנו להכין את הקובץ. נסו שוב.", tone: "danger" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button
      type="button"
      variant="ghost"
      onClick={handleExport}
      disabled={busy}
      aria-busy={busy || undefined}
      className={cn("h-11 gap-1.5 text-[14px] lg:h-9 lg:text-[13px]", className)}
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Download className="h-4 w-4" aria-hidden />}
      {busy ? "מכין קובץ…" : "ייצוא ל-Excel"}
    </Button>
  );
}
