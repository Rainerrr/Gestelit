"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { addDays, israelDate } from "@/lib/sales/dates";
import { SalesApiError } from "@/lib/sales/fetcher";
import { createQuote } from "@/lib/sales/data/quotes";
import { useToast } from "@/components/sales/ui/toast";
import { tokens } from "@/components/sales/ui/tokens";

/**
 * רישום הצעה (spec §4.11): the customer is locked (from the page); מס׳ הצעה, סכום + מטבע (₪ default),
 * נשלחה (today), תיאור; primary "שמירת הצעה". The quote then waits under "הצעות שמחכות לתשובה".
 */

const CURRENCIES = [
  { value: "ILS", label: "₪" },
  { value: "USD", label: "$" },
  { value: "EUR", label: "€" },
] as const;

const fieldLabel = "text-[13px] text-muted-foreground";

export function QuoteDialog({ open, onOpenChange, clientRef, customerName }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clientRef: string;
  customerName: string;
}) {
  const { toast } = useToast();
  const today = israelDate();
  const [quoteNo, setQuoteNo] = useState("");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState<string>("ILS");
  const [sentOn, setSentOn] = useState(today);
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setQuoteNo("");
    setAmount("");
    setCurrency("ILS");
    setSentOn(israelDate());
    setDescription("");
    setError(null);
  };

  const handleOpenChange = (next: boolean) => {
    if (saving) return;
    if (!next) reset();
    onOpenChange(next);
  };

  const handleSave = async () => {
    const cleanAmount = amount.replace(/[,\s₪]/g, "");
    if (cleanAmount && !(Number(cleanAmount) >= 0)) {
      setError("סכום לא תקין");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await createQuote({ clientRef, quoteNo, description, amount: cleanAmount || null, currency, sentOn });
      toast({ text: "ההצעה נשמרה · תופיע בהצעות שמחכות לתשובה" });
      reset();
      onOpenChange(false);
    } catch (saveError) {
      setError(saveError instanceof SalesApiError ? saveError.message : "ההצעה לא נשמרה. נסו שוב.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent dir="rtl" desktopBreakpoint="lg" className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>רישום הצעה</DialogTitle>
          <DialogDescription>{customerName}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block space-y-1.5">
            <span className={fieldLabel}>מס׳ הצעה</span>
            <Input value={quoteNo} onChange={(event) => setQuoteNo(event.target.value)} maxLength={40} dir="ltr" className={cn("text-start", tokens.input)} />
          </label>
          <label className="block space-y-1.5">
            <span className={fieldLabel}>נשלחה</span>
            <Input type="date" value={sentOn} min={addDays(today, -365)} max={today} onChange={(event) => setSentOn(event.target.value || today)} className={tokens.input} />
          </label>
          <div className="space-y-1.5 sm:col-span-2">
            <label htmlFor="quote-amount" className={fieldLabel}>סכום</label>
            <div className="flex gap-2">
              <Input id="quote-amount" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} dir="ltr" className={cn("flex-1 text-start tabular-nums", tokens.input)} />
              <div role="radiogroup" aria-label="מטבע" className="inline-flex h-11 shrink-0 items-stretch rounded-md border border-input p-0.5 md:h-9">
                {CURRENCIES.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    role="radio"
                    aria-checked={currency === item.value}
                    aria-label={item.value}
                    onClick={() => setCurrency(item.value)}
                    className={cn("min-w-10 rounded border px-2 text-[15px]", tokens.focusRing, currency === item.value ? tokens.chipSelected : "border-transparent hover:bg-accent")}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <label className="block space-y-1.5 sm:col-span-2">
            <span className={fieldLabel}>תיאור</span>
            <Input value={description} onChange={(event) => setDescription(event.target.value)} maxLength={500} className={tokens.input} />
          </label>
          {error ? <p role="alert" className="text-[13px] text-red-700 dark:text-red-300 sm:col-span-2">{error}</p> : null}
        </div>
        <DialogFooter className="gap-2">
          <Button onClick={() => void handleSave()} disabled={saving} className="h-11 lg:h-9">{saving ? "שומר…" : "שמירת הצעה"}</Button>
          <Button variant="ghost" onClick={() => handleOpenChange(false)} disabled={saving} className="h-11 lg:h-9">ביטול</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
