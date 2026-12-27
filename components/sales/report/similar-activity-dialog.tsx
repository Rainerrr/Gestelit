"use client";

import { CopyCheck } from "lucide-react";
import { useRef } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { SalesApiError } from "@/lib/sales/fetcher";
import { eventTypeLabel } from "@/lib/sales/labels";
import { shortDate } from "@/lib/sales/format";
import type { SimilarActivity } from "@/lib/data/sales-similar";

export function similarActivity(error: unknown): SimilarActivity | null {
  if (!(error instanceof SalesApiError) || error.code !== "SALES_SIMILAR_ACTIVITY") return null;
  const previous = error.payload.previous as SimilarActivity | undefined;
  return previous?.id && Number.isFinite(Date.parse(previous.eventAt)) ? previous : null;
}

export function SimilarActivityDialog({ previous, onBack, onSeparate }: {
  previous: SimilarActivity;
  onBack: () => void;
  onSeparate: () => void;
}) {
  const back = useRef<HTMLButtonElement>(null);
  const date = new Intl.DateTimeFormat("he-IL", {
    day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jerusalem",
  }).format(new Date(previous.eventAt));

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onBack(); }}>
      <DialogContent dir="rtl" desktopBreakpoint="lg" className="sm:max-w-[450px]"
        onOpenAutoFocus={(event) => { event.preventDefault(); back.current?.focus(); }}>
        <DialogHeader>
          <DialogTitle>כבר יש דיווח דומה</DialogTitle>
          <DialogDescription>אצל {previous.customer} כבר נרשמה פעילות מאותו סוג בהפרש של עד 10 דקות. הדיווח החדש עדיין לא נשמר.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2 rounded-xl border border-primary/20 bg-primary/5 p-4 text-start text-sm">
          <div className="flex items-center gap-2 font-semibold">
            <CopyCheck className="size-4 text-primary" aria-hidden />
            {eventTypeLabel(previous.type)}
            <bdi className="ms-auto text-xs font-normal">{date}</bdi>
          </div>
          <div className="text-xs text-muted-foreground">{previous.author}</div>
          {previous.preview && <p dir="auto" className="line-clamp-4 whitespace-pre-wrap break-words">{previous.preview}</p>}
          {previous.followUp && <p>חזרה בתאריך <bdi>{shortDate(previous.followUp)}</bdi></p>}
        </div>
        <DialogFooter className="gap-2">
          <Button ref={back} type="button" className="h-11" onClick={onBack}>חזרה לטיוטה</Button>
          <Button variant="outline" type="button" className="h-11" onClick={onSeparate}>שמירה כדיווח נפרד</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
