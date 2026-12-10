"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Mic, Square } from "lucide-react";
import { AddToCalendarButton } from "@/components/sales/add-to-calendar-button";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { dateKey } from "@/components/ui/hebrew-calendar";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { money } from "@/lib/sales/format";
import { filterHebrew } from "@/lib/search/hebrew";
import { createSalesActivityApi, fetchSalesClientsApi, summarizeSalesNoteApi } from "@/lib/api/sales-daily-log";
import type { SalesActivityInput, SalesClientActivity } from "@/lib/data/sales-log";
import { SALES_EVENT_TYPE_LABELS, type SalesEventType, type SalesStatus } from "@/lib/data/sales-log-utils";
import { ScopeSwitch } from "@/components/kit/page/scope-switch";
import { kit, tokens } from "@/components/kit/tokens";

/**
 * "דיווח חדש" on יומן מכירות (admin spec §5.22): the old inline quick-report card moved into a side sheet (the
 * page leads with its table). Same fields and API; Hebrew date pickers replace the native date inputs (kill list);
 * "✦ סיכום מהטקסט" is the one AI entry (A1); the filled button is "שמירת דיווח".
 */

type SalesAiSummary = {
  summary: string;
  customerIntent: string;
  revenueSignal: number | null;
  nextAction: string | null;
  nextActionDate: string | null;
  riskOrObjection: string | null;
  productsDiscussed: string[];
  suggestedStatus: SalesStatus;
  confidence: "low" | "medium" | "high";
};

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;
type SpeechRecognitionInstance = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
};

const getSpeechRecognition = () => {
  if (typeof window === "undefined") return null;
  const speechWindow = window as typeof window & { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor };
  return speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition ?? null;
};

const REPORT_TYPES: SalesEventType[] = ["call", "meeting", "lead", "sale", "follow_up"];
const CONFIDENCE: Record<SalesAiSummary["confidence"], string> = { low: "נמוכה", medium: "בינונית", high: "גבוהה" };

const ERRORS: Record<string, string> = {
  INVALID_EVENT_TYPE: "סוג הפעילות לא תקין.",
  SALESPERSON_REQUIRED: "צריך למלא איש מכירות.",
  CUSTOMER_REQUIRED: "צריך למלא לקוח.",
  NOTE_REQUIRED: "צריך לכתוב או להקליט מה היה.",
  INVALID_ESTIMATED_REVENUE: "השווי המשוער לא יכול להיות שלילי.",
  INVALID_ACTUAL_REVENUE: "הסכום שנסגר לא יכול להיות שלילי.",
  RATE_LIMITED: "יותר מדי בקשות כרגע. נסו שוב בעוד דקה.",
};
const errorText = (error: unknown, fallback: string) => (error instanceof Error && ERRORS[error.message]) || fallback;

const nowTime = () => {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
};
const parseDay = (value: string | null | undefined) => (value ? new Date(`${value}T12:00:00`) : undefined);

const emptyForm = (salesperson = ""): SalesActivityInput => ({
  event_type: "call",
  salesperson,
  customer_name: "",
  customer_code: null,
  contact_person: "",
  raw_note: "",
  estimated_revenue: null,
  actual_revenue: null,
  currency: "ILS",
  status: "open",
  source: "manual",
  next_action_date: "",
  ai_next_action: "",
});

function Field({ label, htmlFor, children, action, className }: { label: string; htmlFor?: string; children: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <div className="flex min-h-6 items-center justify-between gap-2">
        <label htmlFor={htmlFor} className="text-[13px] text-muted-foreground">{label}</label>
        {action}
      </div>
      {children}
    </div>
  );
}

export function SalesQuickReport({ open, onOpenChange, onSaved }: { open: boolean; onOpenChange: (open: boolean) => void; onSaved: (message: string) => void }) {
  const [form, setForm] = useState<SalesActivityInput>(() => emptyForm());
  const [day, setDay] = useState<Date | undefined>(() => new Date());
  const [time, setTime] = useState(nowTime);
  const [calendarNote, setCalendarNote] = useState("");
  const [aiSummary, setAiSummary] = useState<SalesAiSummary | null>(null);
  const [clients, setClients] = useState<SalesClientActivity[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "summary" | null>(null);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const speechRef = useRef<SpeechRecognitionInstance | null>(null);
  const patch = (update: Partial<SalesActivityInput>) => setForm((current) => ({ ...current, ...update }));

  // Customer suggestions from BINA + the app, as the name is typed (non-critical: failures stay silent).
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      void fetchSalesClientsApi({ search: form.customer_name, limit: 8 })
        .then((result) => setClients((result as { rows: SalesClientActivity[] }).rows))
        .catch(() => undefined);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [form.customer_name, open]);

  const suggestions = useMemo(() => {
    if (!form.customer_name.trim()) return clients.slice(0, 6);
    return filterHebrew(clients, form.customer_name, (client) => client.customer_name ?? "").slice(0, 6);
  }, [clients, form.customer_name]);

  const ready = Boolean(form.event_type && form.salesperson?.trim() && form.customer_name?.trim() && form.raw_note?.trim());

  const handleSpeech = () => {
    const Recognition = getSpeechRecognition();
    if (!Recognition) {
      setError("הדפדפן הזה לא תומך בהקלטה. אפשר להקליד.");
      return;
    }
    if (listening) {
      speechRef.current?.stop();
      speechRef.current = null;
      setListening(false);
      return;
    }
    const recognition = new Recognition();
    recognition.lang = "he-IL";
    recognition.interimResults = false;
    recognition.continuous = false;
    recognition.onresult = (event) => {
      const transcript = Array.from(event.results).filter((result) => result.isFinal !== false).map((result) => result[0]?.transcript ?? "").join(" ").trim();
      if (transcript) setForm((current) => ({ ...current, raw_note: `${current.raw_note ? `${current.raw_note}\n` : ""}${transcript}`, source: "voice" }));
    };
    recognition.onend = () => {
      speechRef.current = null;
      setListening(false);
    };
    recognition.onerror = () => {
      speechRef.current = null;
      setListening(false);
      setError("לא הצלחנו לקלוט דיבור. אפשר להמשיך בכתיבה.");
    };
    speechRef.current = recognition;
    setListening(true);
    recognition.start();
  };

  const handleSummarize = async () => {
    if (!form.raw_note?.trim()) return;
    setBusy("summary");
    setError(null);
    try {
      const result = (await summarizeSalesNoteApi({ rawNote: form.raw_note, eventType: form.event_type, customerName: form.customer_name, salesperson: form.salesperson })) as SalesAiSummary;
      setAiSummary(result);
      setCalendarNote((current) => current || result.nextAction || "");
      setForm((current) => ({
        ...current,
        ai_summary: result.summary,
        ai_next_action: result.nextAction ?? "",
        next_action_date: result.nextActionDate ?? "",
        estimated_revenue: result.revenueSignal ?? current.estimated_revenue ?? null,
        status: result.suggestedStatus,
        ai_confidence: result.confidence,
        source: current.source === "voice" ? "voice" : "ai_assisted",
        metadata: { customerIntent: result.customerIntent, riskOrObjection: result.riskOrObjection, productsDiscussed: result.productsDiscussed },
      }));
    } catch (summaryError) {
      setError(errorText(summaryError, "לא הצלחנו לסכם כרגע. אפשר לשמור בלי סיכום."));
    } finally {
      setBusy(null);
    }
  };

  const handleSave = async () => {
    if (!ready || busy) return;
    setBusy("save");
    setError(null);
    try {
      const eventAt = day ? `${dateKey(day)}T${time || "00:00"}` : null;
      await createSalesActivityApi({ ...form, event_at: eventAt, metadata: { ...form.metadata, calendar_event_note: calendarNote.trim() || null } });
      onSaved(`הדיווח על ${form.customer_name} נשמר`);
      setForm(emptyForm(form.salesperson));
      setDay(new Date());
      setTime(nowTime());
      setCalendarNote("");
      setAiSummary(null);
      setPicked(null);
      onOpenChange(false);
    } catch (saveError) {
      setError(errorText(saveError, "הדיווח לא נשמר. נסו שוב."));
    } finally {
      setBusy(null);
    }
  };

  const nextDay = parseDay(form.next_action_date);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="left" dir="rtl" className="flex w-full flex-col gap-0 p-0 sm:max-w-[520px]">
        <div className="border-b px-5 py-4">
          <SheetTitle className="text-start text-[17px] font-semibold">דיווח חדש</SheetTitle>
          <SheetDescription className="text-start text-[13px]">כותבים או מקליטים מה היה; הסיכום מהטקסט ממלא את השאר.</SheetDescription>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <ScopeSwitch<SalesEventType>
            ariaLabel="סוג פעילות"
            options={REPORT_TYPES.map((type) => ({ value: type, label: SALES_EVENT_TYPE_LABELS[type] }))}
            value={form.event_type}
            onChange={(event_type) => patch({ event_type })}
          />
          {/* "מתי" gets the wider column so the Hebrew date ("10 בדצמבר 2026") stays on one line next to the time. */}
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
            <Field label="איש מכירות" htmlFor="qr-salesperson">
              <Input id="qr-salesperson" value={form.salesperson} onChange={(event) => patch({ salesperson: event.target.value })} placeholder="שם איש המכירות" />
            </Field>
            <Field label="מתי">
              <div className="flex gap-2">
                <DatePicker value={day} onChange={setDay} allowFuture={false} label="תאריך הפעילות" clearable={false} className="flex-1 rounded-md [&_button]:rounded-md [&_span]:whitespace-nowrap" />
                <Input aria-label="שעה" type="time" dir="ltr" value={time} onChange={(event) => setTime(event.target.value)} className="w-[88px] shrink-0 num" />
              </div>
            </Field>
            <Field label="לקוח" htmlFor="qr-customer">
              <Input
                id="qr-customer"
                value={form.customer_name}
                onChange={(event) => {
                  setPicked(null);
                  patch({ customer_name: event.target.value, customer_code: null });
                }}
                placeholder="שם לקוח או בחירה מהרשימה"
                autoComplete="off"
              />
            </Field>
            <Field label="איש קשר" htmlFor="qr-contact">
              <Input id="qr-contact" value={String(form.contact_person ?? "")} onChange={(event) => patch({ contact_person: event.target.value })} placeholder="לא חובה" />
            </Field>
          </div>
          {suggestions.length && picked !== form.customer_name ? (
            <ul aria-label="לקוחות מתאימים" className={cn(tokens.surface, tokens.rowDivider)}>
              {suggestions.map((client) => (
                <li key={`${client.customer_code ?? "local"}-${client.customer_name}`}>
                  <button
                    type="button"
                    onClick={() => {
                      setPicked(client.customer_name);
                      patch({ customer_name: client.customer_name, customer_code: client.customer_code, salesperson: form.salesperson || client.salesperson || "" });
                    }}
                    className={cn("flex min-h-10 w-full items-center justify-between gap-3 px-3 text-start text-[14px] hover:bg-sunken", tokens.focusRing)}
                  >
                    <span className="truncate">{client.customer_name}</span>
                    <span className="shrink-0 text-[12px] text-ink-3 num">{client.customer_code ?? "מקומי"} · {money(client.invoice_revenue)}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}

          <Field
            label="מה היה"
            htmlFor="qr-note"
            action={(
              <span className="flex items-center gap-1">
                <Button type="button" variant="ghost" size="sm" className="h-8 gap-1.5 px-2" onClick={handleSpeech} aria-pressed={listening}>
                  {listening ? <Square className="h-3.5 w-3.5 fill-current" aria-hidden /> : <Mic className="h-4 w-4" aria-hidden />}
                  {listening ? "עצירה" : "הקלטה"}
                </Button>
                <button type="button" onClick={() => void handleSummarize()} disabled={busy === "summary" || !form.raw_note?.trim()} className={cn(kit.askChip, "disabled:opacity-50", tokens.focusRing)}>
                  <span aria-hidden className="text-primary">✦</span>
                  {busy === "summary" ? "מסכם…" : "סיכום מהטקסט"}
                </button>
              </span>
            )}
          >
            <Textarea
              id="qr-note"
              value={form.raw_note}
              onChange={(event) => patch({ raw_note: event.target.value })}
              placeholder="לדוגמה: דיברתי עם הלקוח על חידוש הזמנה, ביקש הצעת מחיר עד מחר, צריך אספקה מהירה…"
              className="min-h-28"
            />
          </Field>

          {aiSummary ? (
            <div className="space-y-2 rounded-lg bg-sunken p-3 text-[14px] leading-6">
              <p>{aiSummary.summary}</p>
              <dl className="grid gap-x-4 gap-y-1 text-[13px] sm:grid-cols-2">
                <div><dt className="inline text-muted-foreground">מה הלקוח רוצה: </dt><dd className="inline">{aiSummary.customerIntent}</dd></div>
                {aiSummary.riskOrObjection ? <div><dt className="inline text-muted-foreground">מה מעכב: </dt><dd className="inline">{aiSummary.riskOrObjection}</dd></div> : null}
                {aiSummary.confidence !== "high" ? <div><dt className="inline text-muted-foreground">ודאות: </dt><dd className="inline">{CONFIDENCE[aiSummary.confidence]}</dd></div> : null}
              </dl>
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="שווי משוער (₪)" htmlFor="qr-estimated">
              <Input id="qr-estimated" dir="ltr" inputMode="decimal" type="number" min="0" className="num" value={String(form.estimated_revenue ?? "")} onChange={(event) => patch({ estimated_revenue: event.target.value })} />
            </Field>
            <Field label="כמה נסגר (₪)" htmlFor="qr-actual">
              <Input id="qr-actual" dir="ltr" inputMode="decimal" type="number" min="0" className="num" value={String(form.actual_revenue ?? "")} onChange={(event) => patch({ actual_revenue: event.target.value })} placeholder="רק אם נסגר" />
            </Field>
            <Field label="הצעד הבא" htmlFor="qr-next" className="sm:col-span-2">
              <Input id="qr-next" value={String(form.ai_next_action ?? "")} onChange={(event) => patch({ ai_next_action: event.target.value })} placeholder="מה עושים עכשיו?" />
            </Field>
            <Field
              label="מתי לחזור ללקוח"
              action={(
                <AddToCalendarButton
                  date={String(form.next_action_date ?? "")}
                  customerName={form.customer_name}
                  customerCode={form.customer_code}
                  nextAction={form.ai_next_action}
                  calendarNote={calendarNote}
                  eventTypeLabel={SALES_EVENT_TYPE_LABELS[form.event_type]}
                  contactPerson={form.contact_person}
                  salesperson={form.salesperson}
                  estimatedRevenue={form.estimated_revenue}
                  currency={form.currency}
                />
              )}
            >
              <div className="rounded-md border border-input bg-card">
                <DatePicker value={nextDay} onChange={(value) => patch({ next_action_date: value ? dateKey(value) : "" })} allowPast={false} label="מועד חזרה" />
              </div>
            </Field>
            <Field label="מה לרשום ביומן" htmlFor="qr-calendar">
              <Input id="qr-calendar" value={calendarNote} onChange={(event) => setCalendarNote(event.target.value)} placeholder="לחזור עם הצעת המחיר המעודכנת" />
            </Field>
          </div>
        </div>
        <div className="flex items-center justify-between gap-3 border-t px-5 py-3">
          {error ? <p role="alert" className="min-w-0 text-[13px] text-late">{error}</p> : <span className="text-[12px] text-ink-3">{ready ? "" : "איש מכירות, לקוח ומה היה: חובה"}</span>}
          <Button onClick={() => void handleSave()} disabled={!ready || busy === "save"} className="shrink-0">
            {busy === "save" ? "שומר…" : "שמירת דיווח"}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
