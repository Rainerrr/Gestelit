"use client";

/**
 * STUB created by P0 with the final export signature. OWNED BY P1 (spec §7 P1), which replaces the body.
 *
 * Layout contract with the frame (QuickReportSheet and the /sales/report page): the form renders two siblings,
 * a scrolling body (`flex-1 min-h-0 overflow-y-auto`) and a sticky footer, inside the frame's `flex h-full flex-col`.
 * The send button label names what is missing: בחרו לקוח → בחרו מה קרה או כתבו הערה → שלח דיווח.
 */

import { Button } from "@/components/ui/button";
import type { ReportParams } from "@/lib/sales/overlay-links";

export type QuickReportResult = {
  activityId: string;
  clientRef: string | null;
  customerName: string;
  /** "שיחה 3" when the backend returned a touch label. */
  touchLabel: string | null;
};

export type QuickReportFormProps = {
  /** From the URL: client (client_ref), type, resolves, edit, voice. */
  params: ReportParams;
  /** "sheet" inside QuickReportSheet; "page" on /sales/report. */
  variant: "sheet" | "page";
  /** Tells the frame whether closing needs the "לצאת בלי לשמור?" confirm. */
  onDirtyChange?: (dirty: boolean) => void;
  /** After a successful send/save. The frame closes (sheet) or routes to /sales (page). */
  onSent?: (result: QuickReportResult) => void;
  /** Desktop footer "ביטול". */
  onCancel?: () => void;
};

export function QuickReportForm({ params, variant, onCancel }: QuickReportFormProps) {
  return (
    <>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 lg:px-5">
        <p className="text-[15px] text-muted-foreground">
          טופס הדיווח ייבנה בחבילה P1.
          {params.client ? ` לקוח: ${params.client}.` : ""}
          {params.edit ? ` עריכה: ${params.edit}.` : ""}
        </p>
      </div>
      <div className="sticky bottom-0 flex shrink-0 items-center gap-2 border-t bg-background px-4 py-3 pb-[max(env(safe-area-inset-bottom),0.75rem)] lg:px-5">
        {variant === "sheet" ? (
          <Button type="button" variant="ghost" className="hidden h-11 lg:inline-flex" onClick={onCancel}>ביטול</Button>
        ) : null}
        <Button type="button" className="h-12 flex-1 text-[16px] lg:h-10 lg:text-sm" disabled>
          {params.client ? "בחרו מה קרה או כתבו הערה" : "בחרו לקוח"}
        </Button>
      </div>
    </>
  );
}
