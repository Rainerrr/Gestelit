"use client";

import { SimilarActivityDialog, similarActivity } from "@/components/sales/report/similar-activity-dialog";
import type { SimilarActivity } from "@/lib/data/sales-similar";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { dateKey } from "@/components/ui/hebrew-calendar";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { addDays, israelDate } from "@/lib/sales/dates";
import { shortDate } from "@/lib/sales/format";
import { SalesApiError } from "@/lib/sales/fetcher";
import { createActivity } from "@/lib/sales/data/activity";
import { useToast } from "@/components/sales/ui/toast";
import { tokens } from "@/components/sales/ui/tokens";

/**
 * קביעת חזרה (spec §4.11): chips מחר · 3 ימים · שבוע · תאריך… + note; primary "שמירה".
 * Saved as an open follow-up activity on the customer (event_type follow_up, status follow_up, no contact),
 * which feeds Today, the bell and the Outlook calendar feed.
 */

type Choice = "tomorrow" | "3d" | "week" | "date";
const CHOICES: { key: Choice; label: string; days: number | null }[] = [
  { key: "tomorrow", label: "מחר", days: 1 },
  { key: "3d", label: "3 ימים", days: 3 },
  { key: "week", label: "שבוע", days: 7 },
  { key: "date", label: "תאריך…", days: null },
];

const parseDay = (value: string) => {
  const [y, m, d] = value.split("-").map(Number);
  return new Date(y, m - 1, d);
};

export function FollowUpDialog({ open, onOpenChange, clientRef, customerName }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clientRef: string;
  customerName: string;
}) {
  const { toast } = useToast();
  const [choice, setChoice] = useState<Choice>("tomorrow");
  const [customDate, setCustomDate] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [previous, setPrevious] = useState<SimilarActivity | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const today = israelDate();
  const days = CHOICES.find((item) => item.key === choice)?.days ?? null;
  const date = days !== null ? addDays(today, days) : customDate;

  const reset = () => {
    setPrevious(null);
    setChoice("tomorrow");
    setCustomDate(null);
    setNote("");
    setError(null);
  };

  const handleOpenChange = (next: boolean) => {
    if (saving) return;
    if (!next) reset();
    onOpenChange(next);
  };

  const handleSave = async (confirmedId?: string) => {
    if (saving || (previous && !confirmedId)) return;
    setPrevious(null);
    if (!date) {
      setError("בחרו תאריך");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const text = note.trim();
      await createActivity({
        clientRef,
        customerName,
        type: "follow_up",
        status: "follow_up",
        contactOccurred: false,
        note: text || "חזרה שנקבעה מכרטיס הלקוח",
        nextAction: text || "לחזור ללקוח",
        followUpDate: date,
      }, confirmedId);
      toast({ text: `תזכורת ל-${shortDate(date)} · תופיע בהיום וביומן` });
      reset();
      onOpenChange(false);
    } catch (saveError) {
      const duplicate = similarActivity(saveError);
      if (duplicate) { setPrevious(duplicate); return; }
      setError(saveError instanceof SalesApiError ? saveError.message : "החזרה לא נשמרה. נסו שוב.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent dir="rtl" desktopBreakpoint="lg" className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>קביעת חזרה</DialogTitle>
          <DialogDescription>{customerName}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div role="radiogroup" aria-label="מתי לחזור" className="flex flex-wrap gap-2">
            {CHOICES.map((item) => (
              <button
                key={item.key}
                type="button"
                role="radio"
                aria-checked={choice === item.key}
                onClick={() => setChoice(item.key)}
                className={cn(tokens.chip, tokens.focusRing, choice === item.key ? tokens.chipSelected : tokens.chipIdle)}
              >
                {item.key === "date" && customDate && choice === "date" ? shortDate(customDate) : item.label}
              </button>
            ))}
          </div>
          {choice === "date" ? (
            <DatePicker
              value={customDate ? parseDay(customDate) : undefined}
              onChange={(value) => setCustomDate(value ? dateKey(value) : null)}
              allowPast={false}
              label="תאריך החזרה"
            />
          ) : null}
          <label className="block space-y-1.5">
            <span className="text-[13px] text-muted-foreground">הערה</span>
            <Textarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} maxLength={1000} className={tokens.input} />
          </label>
          {previous && (
            <SimilarActivityDialog previous={previous} onBack={() => setPrevious(null)}
              onSeparate={() => void handleSave(previous.id)} />
          )}
          {error ? <p role="alert" className="text-[13px] text-late">{error}</p> : null}
        </div>
        <DialogFooter className="gap-2">
          <Button onClick={() => void handleSave()} disabled={saving} className="h-11 lg:h-9">{saving ? "שומר…" : "שמירה"}</Button>
          <Button variant="ghost" onClick={() => handleOpenChange(false)} disabled={saving} className="h-11 lg:h-9">ביטול</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
