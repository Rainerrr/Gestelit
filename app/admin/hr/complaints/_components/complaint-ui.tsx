"use client";

import {
  complaintCategoryLabels,
  complaintStatusDot,
  complaintStatusLabels,
  isComplaintCategory,
  isComplaintStatus,
} from "@/lib/complaints/rules";
import { cn } from "@/lib/utils";

export type ComplaintHandler = { id: string; full_name: string };

export const neutralButton =
  "bg-foreground text-background can-hover:hover:bg-foreground/90";
export const fieldFocus = "focus-visible:ring-foreground/30";
export const nativeSelect =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-foreground/30";

export const ComplaintStatusBadge = ({ status, className }: { status: string; className?: string }) => (
  <span className={cn("inline-flex items-center gap-2 whitespace-nowrap", className)}>
    <span
      className={cn(
        "h-2 w-2 shrink-0 rounded-full",
        isComplaintStatus(status) ? complaintStatusDot[status] : "bg-zinc-300",
      )}
      aria-hidden="true"
    />
    {isComplaintStatus(status) ? complaintStatusLabels[status] : status}
  </span>
);

export const categoryLabel = (category: string) =>
  isComplaintCategory(category) ? complaintCategoryLabels[category] : category;

export const formatComplaintDate = (iso: string | null | undefined, withTime = true) => {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("he-IL", {
    timeZone: "Asia/Jerusalem",
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    ...(withTime ? { hour: "2-digit", minute: "2-digit", hour12: false } : {}),
  });
};
