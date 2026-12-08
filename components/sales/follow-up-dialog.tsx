"use client";

import { useState } from "react";
import { CalendarClock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PRIMARY_ACTION } from "@/components/sales/status-dot";
import { refreshSalesNotifications } from "@/components/sales/sales-notifications-bell";
import { createSalesFollowUpApi } from "@/lib/api/sales-work";
import { addDays, israelDate } from "@/lib/sales/dates";

export type SalesCustomerRef = { customer_code: number | null; local_client_id: string | null; customer_name: string };

/** "קבע פולואפ": customer + date + note. Reminders come from the bell and the morning cron. */
export function FollowUpDialog({ customer, onSaved }: { customer: SalesCustomerRef; onSaved?: () => void }) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(() => addDays(israelDate(), 1));
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const handleSave = async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setError("בחרו תאריך");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await createSalesFollowUpApi({ ...customer, date, note: note.trim() });
      setOpen(false);
      setNote("");
      refreshSalesNotifications();
      onSaved?.();
    } catch (saveError) {
      setError(saveError instanceof Error && saveError.message === "SALES_CLIENT_FORBIDDEN"
        ? "אפשר לקבוע פולואפ רק ללקוח שמשויך אליך."
        : "הפולואפ לא נשמר. נסו שוב.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} className="h-9 gap-2">
        <CalendarClock className="h-4 w-4" />קבע פולואפ
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent dir="rtl" className="text-right sm:max-w-md">
          <DialogHeader>
            <DialogTitle>קביעת פולואפ</DialogTitle>
            <DialogDescription>{customer.customer_name}. ביום שנבחר תופיע תזכורת בפעמון וברשימת הפולואפים.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <label className="block space-y-1 text-sm">
              <span>מתי לחזור</span>
              <Input type="date" dir="ltr" value={date} onChange={(event) => setDate(event.target.value)} className="h-10" />
            </label>
            <div className="flex flex-wrap gap-1.5">
              {[["מחר", 1], ["בעוד 3 ימים", 3], ["בעוד שבוע", 7]].map(([label, days]) => (
                <Button key={label} type="button" variant="outline" size="sm" onClick={() => setDate(addDays(israelDate(), Number(days)))}>{label}</Button>
              ))}
            </div>
            <label className="block space-y-1 text-sm">
              <span>מה צריך לעשות</span>
              <Textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={1000} rows={3} placeholder="לדוגמה: לחזור עם מחיר מעודכן" />
            </label>
            {error ? <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p> : null}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setOpen(false)}>ביטול</Button>
              <Button onClick={() => void handleSave()} disabled={saving} className={PRIMARY_ACTION}>{saving ? "שומר…" : "שמירה"}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
