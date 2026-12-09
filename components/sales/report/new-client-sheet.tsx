"use client";

/**
 * STUB created by P0 with the final export signature. OWNED BY P1 (spec §7 P1, §4.11 לקוח חדש), which replaces
 * the body with the slim form + live duplicate check. Desktop: sheet from the left, 480px; phone: bottom, 85dvh.
 */

import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import type { Hit } from "@/lib/sales/data/search";

export type NewClientSheetProps = {
  open: boolean;
  /** Pre-filled customer name (from the search query). */
  name?: string | null;
  /** "report" = opened from the report's customer picker; picking/creating returns to the report. */
  back?: "report" | null;
  onClose: () => void;
  /** "בחר אותו" or a successful create. Without it the sheet opens the customer page. */
  onPicked?: (hit: Hit) => void;
};

export function NewClientSheet({ open, name, onClose }: NewClientSheetProps) {
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent side="left" dir="rtl" aria-describedby={undefined} className="w-full sm:max-w-[480px]">
        <SheetTitle className="text-[18px]">לקוח חדש</SheetTitle>
        <p className="mt-4 text-[15px] text-muted-foreground">הטופס ייבנה בחבילה P1.{name ? ` שם: ${name}` : ""}</p>
      </SheetContent>
    </Sheet>
  );
}
