"use client";

import { useState } from "react";
import { X } from "lucide-react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";
import type { ReportParams } from "@/lib/sales/overlay-links";
import { QuickReportForm, type QuickReportResult } from "@/components/sales/report/quick-report-form";
import { useIsDesktop } from "./use-breakpoint";
import { tokens } from "./tokens";

/**
 * The report frame (spec §3.3, §4.4): desktop sheet from the LEFT (480px, the right sidebar stays visible);
 * phone full screen. Header "דיווח מהיר" (edit: "עריכת דיווח") with ✕ at the end; scroll body + sticky footer
 * come from QuickReportForm (P1). Closing a dirty form asks "לצאת בלי לשמור?".
 */
export function QuickReportSheet({ open, params, onClose, onSent }: {
  open: boolean;
  params: ReportParams;
  onClose: () => void;
  onSent?: (result: QuickReportResult) => void;
}) {
  const isDesktop = useIsDesktop();
  const [dirty, setDirty] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const title = params.edit ? "עריכת דיווח" : "דיווח מהיר";

  const requestClose = () => {
    if (dirty) setConfirming(true);
    else onClose();
  };

  return (
    <>
      <Dialog.Root open={open} onOpenChange={(next) => !next && requestClose()}>
        <Dialog.Portal>
          {/* Lighter scrim that stops at the right sidebar on desktop, so the sidebar stays visible and uncovered. */}
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 lg:right-[232px]" />
          <Dialog.Content
            dir="rtl"
            aria-describedby={undefined}
            onOpenAutoFocus={(event) => event.preventDefault()}
            className={cn(
              "fixed z-50 flex flex-col bg-background shadow-lg outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:duration-200 data-[state=open]:duration-300",
              isDesktop === false
                ? "inset-0 h-[100dvh] data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom"
                : "inset-y-0 left-0 h-full w-full border-r sm:max-w-[480px] data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left",
            )}
          >
            <div className="flex h-[52px] shrink-0 items-center justify-between gap-2 border-b ps-4 pe-1 lg:ps-5">
              <Dialog.Title className="text-[17px] font-semibold">{title}</Dialog.Title>
              <button type="button" onClick={requestClose} aria-label="סגירה" className={cn("flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground hover:bg-accent", tokens.focusRing)}>
                <X className="h-5 w-5" />
              </button>
            </div>
            {open ? (
              <QuickReportForm
                key={`${params.client ?? ""}|${params.edit ?? ""}|${params.resolves ?? ""}`}
                params={params}
                variant="sheet"
                onDirtyChange={setDirty}
                onCancel={requestClose}
                onSent={(result) => {
                  setDirty(false);
                  onSent?.(result);
                  onClose();
                }}
              />
            ) : null}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent dir="rtl" className="max-w-sm" aria-describedby={undefined}>
          <AlertDialogTitle className="text-right text-[17px]">לצאת בלי לשמור?</AlertDialogTitle>
          <AlertDialogFooter className="gap-2 sm:justify-start">
            <AlertDialogCancel className="mt-0">המשך דיווח</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setDirty(false);
                onClose();
              }}
            >
              יציאה
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
