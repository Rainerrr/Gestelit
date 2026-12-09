"use client";

/**
 * STUB created by P0 with the final export signature. OWNED BY P6 (spec §7 P6, §4.10), which replaces the body
 * with the chat (ask-panel.tsx). Desktop only: 440px sheet from the left; phone routes to /sales/ai instead.
 */

import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";

export type AskSheetProps = {
  open: boolean;
  /** Question to send right away (from "שאלו את הנתונים: '{q}'"). */
  q?: string | null;
  /** Inherited scope: "team" on צוות, else the viewer's default. */
  scope?: string | null;
  /** client_ref when opened from a customer page. */
  client?: string | null;
  onClose: () => void;
};

export function AskSheet({ open, q, onClose }: AskSheetProps) {
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent side="left" dir="rtl" aria-describedby={undefined} className="w-full sm:max-w-[440px]">
        <SheetTitle className="text-[18px]">שאלו את הנתונים</SheetTitle>
        <p className="mt-4 text-[15px] text-muted-foreground">החלון ייבנה בחבילה P6.{q ? ` שאלה: ${q}` : ""}</p>
      </SheetContent>
    </Sheet>
  );
}
