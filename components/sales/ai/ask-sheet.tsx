"use client";

import { X } from "lucide-react";
import * as Dialog from "@radix-ui/react-dialog";
import { tokens } from "@/components/sales/ui/tokens";
import { cn } from "@/lib/utils";
import { AskPanel } from "./ask-panel";

/**
 * Desktop "שאלו את הנתונים" (spec §4.10): a 440px sheet from the LEFT (end) edge, so the right sidebar stays
 * visible and uncovered. Opened by ?ask=1 (+ q, scope, client) through OverlayHost; phone routes to /sales/ai.
 */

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

export function AskSheet({ open, q, scope, client, onClose }: AskSheetProps) {
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 lg:right-[232px]" />
        <Dialog.Content
          dir="rtl"
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => event.preventDefault()}
          className="fixed inset-y-0 left-0 z-50 flex h-full w-full flex-col border-r bg-background shadow-float outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left data-[state=closed]:duration-200 data-[state=open]:duration-300 sm:max-w-[440px]"
        >
          {open ? (
            <AskPanel
              variant="sheet"
              q={q}
              scope={scope}
              client={client}
              title={<Dialog.Title className="truncate text-[17px] font-semibold">שאלו את הנתונים</Dialog.Title>}
              closeButton={(
                <button type="button" onClick={onClose} aria-label="סגירה" className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent", tokens.focusRing)}>
                  <X className="h-5 w-5" />
                </button>
              )}
            />
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
