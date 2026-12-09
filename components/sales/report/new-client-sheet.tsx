"use client";

import { useRouter } from "next/navigation";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { reportHref, useOverlay } from "@/lib/sales/overlay-links";
import { useSalesSession } from "@/lib/sales/use-sales-session";
import type { Hit } from "@/lib/sales/data/search";
import { useIsDesktop } from "@/components/sales/ui/use-breakpoint";
import { NewClientForm } from "./new-client-form";

/**
 * לקוח חדש (spec §4.11): desktop sheet from the left (480px), phone bottom sheet (85dvh).
 * Opened by the URL (?newClient=1&name=…, OverlayHost) or locally by the report form with `onPicked`.
 * "בחר אותו" or a successful create: `onPicked` when given (the report keeps its state); with back="report" the URL
 * flow returns to the report with that customer; otherwise the customer page opens.
 */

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

export function NewClientSheet({ open, name, back, onClose, onPicked }: NewClientSheetProps) {
  const router = useRouter();
  const overlay = useOverlay();
  const isDesktop = useIsDesktop();
  const session = useSalesSession();

  const handleResult = (hit: Hit) => {
    if (onPicked) {
      onPicked(hit);
      return;
    }
    if (back === "report") {
      router.replace(reportHref(overlay.currentPath, { client: hit.client_ref }), { scroll: false });
      return;
    }
    router.push(`/sales/clients/${encodeURIComponent(hit.client_ref)}`);
  };

  const allowed = session.loading || session.canManageClients;

  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent
        side={isDesktop === false ? "bottom" : "left"}
        dir="rtl"
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          // Focus the empty name field only; a pre-filled name keeps the keyboard closed on phone.
          if (name) event.preventDefault();
        }}
        className={cn(
          "flex flex-col gap-0 overflow-hidden p-0",
          isDesktop === false ? "h-[85dvh] rounded-t-xl pb-0" : "h-full w-full sm:max-w-[480px]",
        )}
      >
        <div className="flex h-[52px] shrink-0 items-center border-b pe-14 ps-4 lg:ps-5">
          <SheetTitle className="text-[17px]">לקוח חדש</SheetTitle>
        </div>
        {open && allowed ? (
          <NewClientForm key={name ?? ""} initialName={name ?? ""} onPicked={handleResult} onCreated={handleResult} onCancel={onClose} />
        ) : open ? (
          <p className="px-4 py-4 text-[15px] text-muted-foreground lg:px-5">אין הרשאה לפעולה הזו.</p>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
