"use client";

import { useEffect, useState } from "react";
import { FilePlus2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { PRIMARY_ACTION } from "@/components/sales/status-dot";
import type { SalesCustomerRef } from "@/components/sales/follow-up-dialog";
import { createSalesQuoteApi } from "@/lib/api/sales-work";
import { fetchSalesPortalClientsApi } from "@/lib/api/sales-portal";
import { israelDate } from "@/lib/sales/dates";

const ERRORS: Record<string, string> = {
  SALES_CLIENT_FORBIDDEN: "אפשר לרשום הצעה רק ללקוח שמשויך אליך.",
  SALES_FORBIDDEN: "אפשר לרשום הצעה רק ללקוח שמשויך אליך.",
  SALES_CLIENT_SELECTION_REQUIRED: "בחרו לקוח מהרשימה.",
  SALES_QUOTE_DATE_INVALID: "תאריך השליחה צריך להיות היום או בשנה האחרונה.",
  SALES_QUOTE_AMOUNT_INVALID: "הסכום אינו תקין.",
};

/** "הצעה חדשה": interim manual quote entry until BINA quotes are synced (plan 1.4 part 0). */
export function NewQuoteDialog({ customer, onSaved, triggerClassName }: { customer?: SalesCustomerRef; onSaved?: () => void; triggerClassName?: string }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<SalesCustomerRef | null>(customer ?? null);
  const [search, setSearch] = useState("");
  const [options, setOptions] = useState<SalesCustomerRef[]>([]);
  const [form, setForm] = useState({ quote_no: "", amount: "", currency: "ILS", sent_on: israelDate(), description: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (customer || !open || search.trim().length < 2) {
      setOptions([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const result = await fetchSalesPortalClientsApi({ search: search.trim(), limit: 8 }) as { ownClients: SalesCustomerRef[] };
        setOptions(result.ownClients ?? []);
      } catch {
        setOptions([]);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [customer, open, search]);

  const handleSave = async () => {
    if (!selected) {
      setError(ERRORS.SALES_CLIENT_SELECTION_REQUIRED);
      return;
    }
    setSaving(true);
    setError("");
    try {
      await createSalesQuoteApi({ customer_code: selected.customer_code, local_client_id: selected.local_client_id, ...form });
      setOpen(false);
      setForm({ quote_no: "", amount: "", currency: "ILS", sent_on: israelDate(), description: "" });
      if (!customer) setSelected(null);
      onSaved?.();
    } catch (saveError) {
      setError(ERRORS[saveError instanceof Error ? saveError.message : ""] ?? "ההצעה לא נשמרה. נסו שוב.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} className={triggerClassName ?? "h-9 gap-2"}>
        <FilePlus2 className="h-4 w-4" />הצעה חדשה
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent dir="rtl" className="text-right sm:max-w-md">
          <DialogHeader>
            <DialogTitle>רישום הצעת מחיר</DialogTitle>
            <DialogDescription>אם אין תשובה תוך יומיים, תקבלו תזכורת בבוקר ואחר כך כל 3 ימים, עד שתסמנו מה קרה.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {customer ? (
              <p className="text-sm"><span className="text-muted-foreground">לקוח: </span>{customer.customer_name}</p>
            ) : (
              <div className="space-y-1 text-sm">
                <label htmlFor="quote-customer-search">לקוח</label>
                {selected ? (
                  <div className="flex items-center justify-between rounded-md border border-border px-3 py-2">
                    <span>{selected.customer_name}</span>
                    <Button variant="ghost" size="sm" onClick={() => setSelected(null)}>החלפה</Button>
                  </div>
                ) : (
                  <>
                    <Input id="quote-customer-search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="שם או קוד לקוח" className="h-10" />
                    {options.length > 0 ? (
                      <ul className="max-h-48 divide-y divide-border overflow-y-auto rounded-md border border-border">
                        {options.map((option) => (
                          <li key={`${option.customer_code ?? option.local_client_id}`}>
                            <button type="button" onClick={() => setSelected(option)} className="w-full px-3 py-2 text-right text-sm hover:bg-accent">
                              {option.customer_name}{option.customer_code ? <span className="text-xs text-muted-foreground"> · <bdi>{option.customer_code}</bdi></span> : null}
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </>
                )}
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1 text-sm"><span>מספר הצעה</span><Input value={form.quote_no} onChange={(event) => setForm((current) => ({ ...current, quote_no: event.target.value }))} maxLength={40} dir="ltr" className="h-10" /></label>
              <label className="space-y-1 text-sm"><span>נשלחה בתאריך</span><Input type="date" dir="ltr" value={form.sent_on} max={israelDate()} onChange={(event) => setForm((current) => ({ ...current, sent_on: event.target.value }))} className="h-10" /></label>
              <label className="space-y-1 text-sm"><span>סכום</span><Input inputMode="decimal" value={form.amount} onChange={(event) => setForm((current) => ({ ...current, amount: event.target.value }))} dir="ltr" className="h-10" /></label>
              <label className="space-y-1 text-sm"><span>מטבע</span>
                <select value={form.currency} onChange={(event) => setForm((current) => ({ ...current, currency: event.target.value }))} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                  <option value="ILS">₪ שקל</option><option value="USD">$ דולר</option><option value="EUR">€ אירו</option>
                </select>
              </label>
            </div>
            <label className="block space-y-1 text-sm"><span>תיאור קצר</span><Input value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} maxLength={500} className="h-10" placeholder="לדוגמה: 500 חוברות A4" /></label>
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
