"use client";

import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * The report's single filled button (spec §0.5, §4.4): its label names what is missing
 * (בחרו לקוח → בחרו מה קרה או כתבו הערה → שלח דיווח; edit: שמירת שינויים). While a step is missing a tap takes the
 * rep to that step instead of sending. Sending shows "שולח…" with a spinner.
 */
export function SendButton({ label, ready, sending, onSend, onMissing, className }: {
  label: string;
  ready: boolean;
  sending: boolean;
  onSend: () => void;
  onMissing: () => void;
  className?: string;
}) {
  return (
    <Button
      type="button"
      aria-disabled={!ready || sending}
      disabled={sending}
      onClick={() => (ready ? onSend() : onMissing())}
      className={cn("h-12 gap-2 text-[16px] lg:h-10 lg:text-sm", !ready && "opacity-60", className)}
    >
      {sending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
      {sending ? "שולח…" : label}
    </Button>
  );
}
