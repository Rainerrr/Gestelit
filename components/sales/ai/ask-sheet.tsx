"use client";

import { useEffect } from "react";
import { PressMark } from "@/components/kit/press-icons";
import { X } from "lucide-react";
import * as Dialog from "@radix-ui/react-dialog";
import { usePathname } from "next/navigation";
import { tokens } from "@/components/sales/ui/tokens";
import { cn } from "@/lib/utils";
import { AskPanel } from "./ask-panel";

/**
 * Desktop "שאלו את הנתונים" (spec §4.10): a 440px sheet from the LEFT (end) edge, so the right sidebar stays
 * visible and uncovered. Opened by ?ask=1 (+ q, scope, client) through OverlayHost; phone routes to /sales/ai.
 * Admin A2 "never cover data": non-modal, no scrim, and a click on the page does not close it, so the table behind
 * stays readable and usable while the answer is open. Header: "✦ שאלו" + the screen it was opened from (§4.3).
 */

const SCREEN_LABELS: Array<[RegExp, string]> = [
  [/^\/sales\/team/, "צוות"],
  [/^\/sales\/activity/, "פעילות"],
  [/^\/sales\/clients\/[^/]+/, "לקוח"],
  [/^\/sales\/clients/, "לקוחות"],
  [/^\/sales\/jobs/, "עבודות"],
  [/^\/sales\/?$/, "היום"],
];

/** "לקוחות · שלי": the screen and the scope the questions run in ("צוות" alone on the team screen). */
export function askContextLine(pathname: string | null, scope: string | null | undefined) {
  const screen = SCREEN_LABELS.find(([pattern]) => pattern.test(pathname ?? ""))?.[1] ?? null;
  const scopeLabel = scope === "personal" || scope === "mine" ? "שלי" : scope === "team" ? "הצוות" : null;
  // On צוות the scope is the screen itself: "צוות", not "צוות · הצוות".
  if (screen === "צוות" && scope === "team") return screen;
  return [screen, scopeLabel].filter(Boolean).join(" · ");
}

/** The desktop sheet width; the shell pushes its content by the same amount. */
export const ASK_SHEET_WIDTH = 440;

export type AskSheetProps = {
  open: boolean;
  /** Question to send right away (from "שאלו את הנתונים: '{q}'"). */
  q?: string | null;
  /** Inherited scope: "team" on צוות, else the viewer's default. */
  scope?: string | null;
  /** client_ref when opened from a customer page. */
  client?: string | null;
  onClose: () => void;
  /** "bottom": the phone's bottom sheet (over a scrim); "side": the desktop sheet that pushes the page. */
  layout?: "side" | "bottom";
};

export function AskSheet({ open, q, scope, client, onClose, layout = "side" }: AskSheetProps) {
  const bottom = layout === "bottom";
  const pathname = usePathname();
  const context = askContextLine(pathname, scope);
  // A2 "never cover data": while the sheet is open the sales shell pads its content by the sheet's width (the
  // shell reads --ask-push), so the page's figures and the reps table move beside the sheet instead of under it.
  useEffect(() => {
    if (!open || bottom) return;
    const root = document.documentElement;
    root.style.setProperty("--ask-push", `${ASK_SHEET_WIDTH}px`);
    return () => {
      root.style.removeProperty("--ask-push");
    };
  }, [open, bottom]);
  return (
    <Dialog.Root open={open} modal={bottom} onOpenChange={(next) => !next && onClose()}>
      <Dialog.Portal>
        {bottom ? <Dialog.Overlay className="fixed inset-0 z-50 bg-foreground/30 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0" /> : null}
        <Dialog.Content
          dir="rtl"
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={bottom ? undefined : (event) => event.preventDefault()}
          className={bottom
            ? "fixed inset-x-0 bottom-0 z-50 flex h-[92dvh] flex-col overflow-hidden rounded-t-2xl border-t bg-background shadow-float outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom data-[state=closed]:duration-200 data-[state=open]:duration-300 motion-reduce:animate-none"
            : "fixed inset-y-0 left-0 z-50 flex h-full w-full flex-col border-r bg-background shadow-float outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left data-[state=closed]:duration-200 data-[state=open]:duration-300 motion-reduce:animate-none sm:max-w-[440px]"}
        >
          {bottom ? <span aria-hidden className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-rule-strong" /> : null}
          {open ? (
            <AskPanel
              variant="sheet"
              q={q}
              scope={scope}
              client={client}
              title={(
                <div className="min-w-0 leading-tight">
                  <Dialog.Title className="flex items-center gap-2 text-[19px] font-semibold"><PressMark className="size-6 text-primary" />שאלו</Dialog.Title>
                  {context ? <p className="truncate text-[12px] text-muted-foreground">{context}</p> : null}
                </div>
              )}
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
