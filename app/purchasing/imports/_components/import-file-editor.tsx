"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DatePicker } from "@/components/ui/date-picker";
import { dateKey } from "@/components/ui/hebrew-calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { Section } from "@/components/kit/page/section";
import { Dash, Money } from "@/components/kit/data/cells";
import { usePortal } from "@/contexts/PortalContext";
import { EmptyLine, InlineError, SkeletonRows } from "@/components/kit/data/states";
import { useToast } from "@/components/kit/feedback/toast";
import { AskChip } from "@/components/ai/ask-chip";
import { ExportButton } from "@/components/kit/data/export-button";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import type { XlsxSheet } from "@/lib/export/xlsx";
import { cn } from "@/lib/utils";
import { tokens } from "@/components/kit/tokens";
import { date, pct } from "@/lib/format/display";
import { filterHebrew } from "@/lib/search/hebrew";
import {
  COST_KINDS,
  COST_KIND_LABELS,
  CURRENCY_LABELS,
  IMPORT_CURRENCIES,
  INCOTERMS,
  calculateLandedCost,
  defaultsForDate,
  lineToIls,
  type ComponentSource,
  type CostKind,
  type CostLine,
  type ImportCurrency,
  type ImportFileInput,
  type StageResult,
} from "@/lib/landed-cost/calculator";
import { useJson } from "../../_components/use-json";
import { upliftPct, type ImportFileRow, type ImportsPayload } from "./import-data";

/**
 * Import-file editor (admin spec §5.14): reading width, a sticky result band (cost per ton · total · uplift over the
 * goods · estimate → actual), grouped fields (הזמנה · משלוח · מטבע ושער), the cost-lines table with a ₪ total, one
 * filled "שמירה". Amounts format on blur ("21,600"); the rate field is hidden on ILS lines; one supplier combobox.
 * Save = POST /api/admin/imports (purchasing may write here; audited in save_import_file).
 */

type LineForm = { kind: CostKind; stage: "estimated" | "final"; amount: string; currency: ImportCurrency; fx_rate: string; is_refundable_deposit: boolean; note: string; source?: "manual" | "hashavshevet_import" };
type FileForm = Record<"reference" | "po_document_no" | "work_year" | "supplier_code" | "supplier_name" | "incoterm" | "origin_port" | "paper_type" | "fx_rate" | "fx_date" | "total_tons" | "order_date" | "port_release_pct_override" | "notes", string> & { currency: ImportCurrency; status: "estimated" | "final" };

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const emptyFile = (): FileForm => ({ reference: "", po_document_no: "", work_year: "", supplier_code: "", supplier_name: "", incoterm: "FOB", origin_port: "", paper_type: "", currency: "USD", fx_rate: "", fx_date: "", total_tons: "", order_date: today(), status: "estimated", port_release_pct_override: "", notes: "" });
const emptyLine = (kind: CostKind = "goods", currency: ImportCurrency = "ILS"): LineForm => ({ kind, stage: "estimated", amount: "", currency: kind === "goods" ? currency : "ILS", fx_rate: "", is_refundable_deposit: kind === "deposit", note: "" });

/** "21,600.5" → 21600.5; empty or invalid → null. */
const parseAmount = (value: string) => {
  const clean = value.replace(/[,\s₪]/g, "");
  if (!clean) return null;
  const n = Number(clean);
  return Number.isFinite(n) ? n : null;
};
const formatAmount = (value: string) => {
  const n = parseAmount(value);
  return n === null ? value : new Intl.NumberFormat("he-IL", { maximumFractionDigits: 4 }).format(n);
};

const SOURCE_WORDS: Record<ComponentSource, string> = { lines: "לפי שורות", default: "ברירת מחדל", file_pct: "אחוז התיק", estimate: "לפי הערכה", none: "", missing: "חסר" };
const ORIGINAL_DEFAULT = "2000-01-01";

const toInput = (form: FileForm, id: string | null): ImportFileInput => ({
  id,
  reference: form.reference.trim(),
  po_document_no: form.po_document_no.trim() || null,
  work_year: parseAmount(form.work_year),
  supplier_code: parseAmount(form.supplier_code),
  supplier_name: form.supplier_name.trim(),
  incoterm: (form.incoterm || null) as ImportFileInput["incoterm"],
  origin_port: form.origin_port.trim(),
  paper_type: form.paper_type.trim() || null,
  currency: form.currency,
  fx_rate: parseAmount(form.fx_rate),
  fx_date: form.fx_date || null,
  total_tons: parseAmount(form.total_tons),
  order_date: form.order_date || null,
  status: form.status,
  port_release_pct_override: parseAmount(form.port_release_pct_override),
  notes: form.notes,
});
const toLines = (lines: LineForm[]): CostLine[] => lines.filter((line) => parseAmount(line.amount) !== null).map((line) => ({
  kind: line.kind, stage: line.stage, amount: parseAmount(line.amount) as number, currency: line.currency,
  fx_rate: line.currency === "ILS" ? null : parseAmount(line.fx_rate), is_refundable_deposit: line.kind === "deposit" || line.is_refundable_deposit,
  note: line.note, source: line.source ?? "manual",
}));

const s = (value: unknown) => (value === null || value === undefined ? "" : String(value));

export function ImportFileEditor({ id }: { id: string }) {
  const { user } = usePortal();
  const isNew = id === "new";
  const router = useRouter();
  const { toast } = useToast();
  const file = useJson<ImportsPayload>(isNew ? null : `/api/admin/imports?id=${encodeURIComponent(id)}`, { errorText: "לא הצלחנו לפתוח את התיק." });
  const list = useJson<ImportsPayload>("/api/admin/imports");
  const [form, setForm] = useState<FileForm>(emptyFile);
  const [lines, setLines] = useState<LineForm[]>(() => (isNew ? [emptyLine("goods", "USD")] : []));
  const [version, setVersion] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const loadedId = useRef<string | null>(null);

  useEffect(() => {
    const row = file.data?.files?.[0] as ImportFileRow | undefined;
    if (!row || loadedId.current === `${row.id}|${row.updated_at}`) return;
    loadedId.current = `${row.id}|${row.updated_at}`;
    setForm({
      reference: s(row.reference), po_document_no: s(row.po_document_no), work_year: s(row.work_year), supplier_code: s(row.supplier_code),
      supplier_name: s(row.supplier_name), incoterm: s(row.incoterm), origin_port: s(row.origin_port), paper_type: s(row.paper_type),
      currency: row.currency, fx_rate: s(row.fx_rate), fx_date: s(row.fx_date), total_tons: s(row.total_tons), order_date: s(row.order_date),
      status: row.status, port_release_pct_override: s(row.port_release_pct_override), notes: s(row.notes),
    });
    setLines((file.data?.lines ?? []).map((line) => ({
      kind: line.kind as CostKind, stage: line.stage as LineForm["stage"], amount: formatAmount(s(line.amount)), currency: line.currency as ImportCurrency,
      fx_rate: s(line.fx_rate), is_refundable_deposit: Boolean(line.is_refundable_deposit), note: s(line.note), source: line.source as LineForm["source"],
    })));
    setVersion(row.updated_at);
  }, [file.data]);

  const defaults = useMemo(() => list.data?.defaults ?? file.data?.defaults ?? [], [list.data, file.data]);
  const applied = useMemo(() => defaultsForDate(defaults, form.order_date || null), [defaults, form.order_date]);
  const input = useMemo(() => toInput(form, isNew ? null : id), [form, isNew, id]);
  const costLines = useMemo(() => toLines(lines), [lines]);
  // "תיק יבוא-2026-02", never "תיק יבוא יבוא-2026-02" (references often start with the word already).
  const fileTitle = form.reference ? (form.reference.trim().startsWith("יבוא") ? `תיק ${form.reference.trim()}` : `תיק יבוא ${form.reference.trim()}`) : "תיק יבוא חדש";
  const preview = useMemo(() => calculateLandedCost(input, costLines, applied), [input, costLines, applied]);
  const current = form.status === "final" ? preview.final : preview.estimated;
  const uplift = upliftPct({ total_ils: current.total_ils, per_ton_ils: current.per_ton_ils, components: current.components });

  const setField = (key: keyof FileForm, value: string) => setForm((prev) => ({ ...prev, [key]: value }));
  const setLine = (index: number, patch: Partial<LineForm>) => setLines((prev) => prev.map((line, j) => (j === index ? { ...line, ...patch } : line)));

  const handleSave = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      const response = await fetch("/api/admin/imports", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "file", file: input, lines: costLines, updated_at: version }),
      });
      const body = (await response.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!response.ok)
        throw Error(response.status === 409 ? "התיק השתנה מאז שנפתח. רעננו את הדף לפני שמירה." : body.error === "INVALID_DUPLICATE_REFERENCE" ? "כבר קיים תיק עם אסמכתא זו." : "השמירה נכשלה. בדקו אסמכתא, סכומים ושערים.");
      toast({ text: "התיק נשמר", tone: "success" });
      if (isNew && body.id) router.replace(`/purchasing/imports/${body.id}`);
      else file.retry();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "השמירה נכשלה.");
    } finally {
      setSaving(false);
    }
  };

  const title = isNew ? "תיק יבוא חדש" : form.reference ? `תיק ${form.reference}` : "תיק יבוא";
  const canSave = Boolean(form.reference.trim()) && !saving && (isNew || Boolean(version));

  if (!isNew && file.loading) return <AppPage variant="reading"><SkeletonRows count={10} variant="row" /></AppPage>;
  if (!isNew && file.error && !file.data) return <AppPage variant="reading"><InlineError text={file.error} onRetry={file.retry} /></AppPage>;
  if (!isNew && file.data && !file.data.files?.length) return <AppPage variant="reading"><EmptyLine text="התיק לא נמצא." action={<Link className="text-primary hover:underline" href="/purchasing/imports?view=costs">לכל התיקים</Link>} /></AppPage>;

  // A stage with no lines is unknown ("—"), never "0 ₪" (kill list): the breakdown then uses the estimate.
  const stageTotal = (stage: LineForm["stage"]) => {
    const stageLines = costLines.filter((line) => line.kind !== "deposit" && !line.is_refundable_deposit && line.stage === stage);
    if (!stageLines.length) return { value: null, reason: stage === "final" ? "אין עדיין שורות בפועל; העלות בפועל מחושבת לפי ההערכה" : "אין שורות הערכה" };
    const value = stageLines.reduce<number | null>((sum, line) => {
      const ils = lineToIls(line, input);
      return sum === null || ils === null ? null : sum + ils;
    }, 0);
    return { value, reason: value === null ? "חסר שער בחלק מהשורות" : null };
  };
  const ilsTotal = stageTotal("estimated");
  const ilsFinal = stageTotal("final");

  return (
    <AppPage variant="reading" className="space-y-5">
      <PageHeader
        title={title}
        showTitleOnPhone
        back={{ href: "/purchasing/imports?view=costs", label: "תיקי יבוא" }}
        context={form.supplier_name ? <span>{form.supplier_name}{form.paper_type ? ` · ${form.paper_type}` : ""}{form.order_date ? ` · ${date(form.order_date)}` : ""}</span> : undefined}
        primary={<Button size="sm" className="h-9" disabled={!canSave} onClick={() => void handleSave()}>{saving ? "שומר…" : "שמירה"}</Button>}
        actions={isNew ? [] : [<AskChip key="ask" label="מול רכש מקומי" prompt={`השוו את תיק היבוא ${form.reference} (${form.paper_type || "נייר"}) לרכש מקומי של אותה משפחה באותה שנה, לפי ₪ לטון.`} requires="get_landed_costs" />]}
        screen={{ screen: "imports", filters: { "תיק": form.reference }, counts: { lines: costLines.length } }}
      />

      {/* Sticky result band (48px): what the file costs per ton right now. */}
      <div className="sticky top-[52px] z-20 -mx-4 border-y bg-background/95 px-4 py-2 backdrop-blur lg:top-14 lg:mx-0 lg:rounded-lg lg:border">
        <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[13px]">
          <span><span className="text-muted-foreground">עלות לטון </span><span className="num text-[18px] font-semibold">{current.per_ton_ils == null ? "—" : <Money value={current.per_ton_ils} />}</span></span>
          <span><span className="text-muted-foreground">סה״כ </span><span className="num font-semibold">{current.total_ils == null ? "—" : <Money value={current.total_ils} />}</span></span>
          {uplift != null ? <span><bdi dir="ltr" className="num">{uplift > 0 ? "+" : ""}{pct(uplift)}</bdi> על הסחורה</span> : null}
          <span className="num text-muted-foreground">
            הערכה {preview.estimated.per_ton_ils == null ? "—" : <Money value={preview.estimated.per_ton_ils} />} ← בפועל {preview.final.per_ton_ils == null ? "—" : <Money value={preview.final.per_ton_ils} />}
          </span>
          {preview.lines_missing_fx > 0 ? <span className="text-due">{preview.lines_missing_fx} שורות בלי שער: הסכום לא יחושב</span> : null}
          {!form.total_tons ? <span className="text-due">חסרה כמות בטון</span> : null}
        </div>
      </div>
      {saveError ? <InlineError text={saveError} /> : null}

      <Section title="הזמנה">
        <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="אסמכתא / מספר תיק"><Input value={form.reference} onChange={(event) => setField("reference", event.target.value)} dir="auto" /></Field>
          <Field label="ספק" className="lg:col-span-2">
            <SupplierCombobox
              name={form.supplier_name}
              code={form.supplier_code}
              suppliers={list.data?.suppliers ?? []}
              onChange={(next) => setForm((prev) => ({ ...prev, supplier_name: next.name, supplier_code: next.code }))}
            />
          </Field>
          <Field label="משפחת נייר"><Input value={form.paper_type} onChange={(event) => setField("paper_type", event.target.value)} placeholder="למשל כרומו מט" /></Field>
          <Field label="טונות בתיק"><Input inputMode="decimal" dir="ltr" className="num text-end" value={form.total_tons} onChange={(event) => setField("total_tons", event.target.value)} onBlur={(event) => setField("total_tons", formatAmount(event.target.value))} /></Field>
          <Field label="תאריך הזמנה"><DatePicker value={form.order_date ? new Date(`${form.order_date}T12:00:00`) : undefined} onChange={(value) => setField("order_date", value ? dateKey(value) : "")} label="תאריך הזמנה" className="h-9 rounded-md border border-input bg-card" /></Field>
          <Field label="מספר הזמנת רכש (לא חובה)"><Input dir="ltr" value={form.po_document_no} onChange={(event) => setField("po_document_no", event.target.value)} /></Field>
          <Field label="מצב התיק">
            <select className={selectClass} value={form.status} onChange={(event) => setField("status", event.target.value)}>
              <option value="estimated">הערכה</option>
              <option value="final">סופי</option>
            </select>
          </Field>
        </div>
      </Section>

      <Section title="משלוח">
        <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="תנאי מסירה">
            <select className={selectClass} value={form.incoterm} onChange={(event) => setField("incoterm", event.target.value)}>
              <option value="">—</option>
              {INCOTERMS.map((term) => <option key={term} value={term}>{term === "OTHER" ? "אחר" : term}</option>)}
            </select>
          </Field>
          <Field label="נמל מוצא"><Input value={form.origin_port} onChange={(event) => setField("origin_port", event.target.value)} /></Field>
          <Field label="אחוז שחרור לתיק זה" hint={applied ? `ריק = ${applied.port_release_pct}% (ברירת מחדל)` : "ריק = ברירת מחדל"}>
            <Input inputMode="decimal" dir="ltr" className="num text-end" value={form.port_release_pct_override} onChange={(event) => setField("port_release_pct_override", event.target.value)} />
          </Field>
          <Field label="שנת עבודה ב-BINA"><Input inputMode="numeric" dir="ltr" className="num text-end" value={form.work_year} onChange={(event) => setField("work_year", event.target.value)} /></Field>
        </div>
      </Section>

      <Section title="מטבע ושער">
        <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="מטבע הסחורה">
            <select className={selectClass} value={form.currency} onChange={(event) => setField("currency", event.target.value)}>
              {IMPORT_CURRENCIES.map((currency) => <option key={currency} value={currency}>{CURRENCY_LABELS[currency]}</option>)}
            </select>
          </Field>
          {form.currency !== "ILS" ? (
            <>
              <Field label="שער לש״ח" hint="ברירת מחדל לשורות במטבע הזה"><Input inputMode="decimal" dir="ltr" className="num text-end" value={form.fx_rate} onChange={(event) => setField("fx_rate", event.target.value)} /></Field>
              <Field label="תאריך השער"><DatePicker value={form.fx_date ? new Date(`${form.fx_date}T12:00:00`) : undefined} onChange={(value) => setField("fx_date", value ? dateKey(value) : "")} label="תאריך השער" className="h-9 rounded-md border border-input bg-card" /></Field>
            </>
          ) : null}
          <Field label="הערות" className={form.currency !== "ILS" ? "" : "lg:col-span-3"}><Input value={form.notes} onChange={(event) => setField("notes", event.target.value)} /></Field>
        </div>
      </Section>

      <Section title="שורות עלות" count={lines.length}>
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full min-w-[760px] text-[13px]">
            <thead className="bg-sunken text-[12px] text-muted-foreground">
              <tr className="border-b border-rule-strong">
                <th className="h-9 px-3 text-start font-semibold">סוג עלות</th>
                <th className="h-9 px-3 text-start font-semibold">שלב</th>
                <th className="h-9 px-3 text-end font-semibold">סכום</th>
                <th className="h-9 px-3 text-start font-semibold">מטבע</th>
                <th className="h-9 px-3 text-end font-semibold">שער</th>
                <th className="h-9 px-3 text-end font-semibold">₪</th>
                <th className="h-9 px-3 text-start font-semibold">הערה</th>
                <th className="h-9 w-10 px-1"><span className="sr-only">פעולות</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {lines.map((line, index) => {
                const ils = parseAmount(line.amount) === null ? null : lineToIls({ amount: parseAmount(line.amount) as number, currency: line.currency, fx_rate: parseAmount(line.fx_rate) }, input);
                const deposit = line.kind === "deposit" || line.is_refundable_deposit;
                return (
                  <tr key={index} className="h-10">
                    <td className="px-2">
                      <select aria-label="סוג עלות" className={selectClass} value={line.kind} onChange={(event) => setLine(index, { kind: event.target.value as CostKind, is_refundable_deposit: event.target.value === "deposit" || line.is_refundable_deposit })}>
                        {COST_KINDS.map((kind) => <option key={kind} value={kind}>{COST_KIND_LABELS[kind]}</option>)}
                      </select>
                    </td>
                    <td className="px-2">
                      <select aria-label="שלב" className={cn(selectClass, "min-w-[84px]")} value={line.stage} onChange={(event) => setLine(index, { stage: event.target.value as LineForm["stage"] })}>
                        <option value="estimated">הערכה</option>
                        <option value="final">בפועל</option>
                      </select>
                    </td>
                    <td className="px-2">
                      <Input aria-label="סכום" inputMode="decimal" dir="ltr" className="num h-8 min-w-24 text-end" value={line.amount} onChange={(event) => setLine(index, { amount: event.target.value })} onBlur={(event) => setLine(index, { amount: formatAmount(event.target.value) })} />
                    </td>
                    <td className="px-2">
                      <select aria-label="מטבע" className={selectClass} value={line.currency} onChange={(event) => setLine(index, { currency: event.target.value as ImportCurrency })}>
                        {IMPORT_CURRENCIES.map((currency) => <option key={currency} value={currency}>{CURRENCY_LABELS[currency]}</option>)}
                      </select>
                    </td>
                    <td className="px-2">
                      {line.currency === "ILS" ? <span className="block text-end text-ink-3">—</span> : (
                        <Input aria-label="שער לש״ח" inputMode="decimal" dir="ltr" className="num h-8 min-w-20 text-end" placeholder={line.currency === form.currency && form.fx_rate ? form.fx_rate : "חובה"} value={line.fx_rate} onChange={(event) => setLine(index, { fx_rate: event.target.value })} />
                      )}
                    </td>
                    <td className="px-3 text-end">
                      {ils === null ? <Dash reason="חסר שער" /> : <span className={cn("num", deposit && "text-muted-foreground line-through")} title={deposit ? "פיקדון מוחזר: לא נכלל בעלות" : undefined}><Money value={ils} /></span>}
                    </td>
                    <td className="px-2"><Input aria-label="הערה" className="h-8 min-w-28" value={line.note} onChange={(event) => setLine(index, { note: event.target.value })} /></td>
                    <td className="px-1">
                      <LineMenu
                        deposit={deposit}
                        depositLocked={line.kind === "deposit"}
                        onToggleDeposit={() => setLine(index, { is_refundable_deposit: !line.is_refundable_deposit })}
                        onRemove={() => setLines((prev) => prev.filter((_, j) => j !== index))}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
            {lines.length ? (
              <tfoot className="rule-double bg-sunken font-semibold">
                <tr className="h-9">
                  {/* Only the lines typed here: default port release / freight are added in "פירוק העלות" below. */}
                  <td className="px-3" colSpan={5}>
                    שורות שהוזנו <span className="font-normal text-muted-foreground">(ללא ברירות מחדל וללא פיקדון)</span>
                  </td>
                  <td className="px-3 text-end whitespace-nowrap">
                    <span className="text-[11px] font-normal text-muted-foreground">הערכה </span>
                    {ilsTotal.value === null ? <Dash reason={ilsTotal.reason ?? undefined} /> : <Money value={ilsTotal.value} />}
                    <span className="text-[11px] font-normal text-muted-foreground"> · בפועל </span>
                    {ilsFinal.value === null ? <Dash reason={ilsFinal.reason ?? undefined} /> : <Money value={ilsFinal.value} />}
                  </td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            ) : null}
          </table>
          {!lines.length ? <EmptyLine text="אין עדיין שורות עלות. התחילו בשורת סחורה." /> : null}
          <div className="flex flex-wrap items-center gap-1 border-t px-2 py-1.5">
            {(["goods", "port_release", "freight", "customs", "deposit", "other"] as CostKind[]).map((kind) => (
              <Button key={kind} type="button" variant="ghost" size="sm" onClick={() => setLines((prev) => [...prev, emptyLine(kind, form.currency)])}>+ {COST_KIND_LABELS[kind]}</Button>
            ))}
            <ExportButton
              className="ms-auto"
              filename={xlsxFilename(fileTitle, { to: new Date() })}
              sheets={[costLinesSheet(costLines, input)]}
              details={{ title: `${fileTitle} · שורות עלות`, range: form.order_date ? `הזמנה ${date(form.order_date)}` : null, generatedBy: user?.full_name || user?.email || null, source: "תיק יבוא שהוזן במערכת", caveats: ["שורות שהוזנו בלבד: ברירות מחדל לשחרור והובלה מחושבות במסך בפירוק העלות.", "פיקדון מוחזר אינו עלות ומופיע בעמודה נפרדת."] }}
              disabled={!costLines.length}
            />
          </div>
        </div>
      </Section>

      <Section title="פירוק העלות">
        <ResultTable estimated={preview.estimated} final={preview.final} deposits={preview.deposits_excluded_ils} />
      </Section>

      <Section title="ברירות מחדל לשחרור והובלה" collapsible count={defaults.length}>
        <DefaultsSection defaults={defaults} onSaved={() => list.retry()} />
      </Section>
    </AppPage>
  );
}

const selectClass = "h-9 w-full min-w-0 rounded-md border border-input bg-card px-2 text-[16px] lg:text-[13px]";

function Field({ label, hint, className, children }: { label: string; hint?: string; className?: string; children: ReactNode }) {
  return (
    <label className={cn("block min-w-0 space-y-1", className)}>
      <span className="block text-[12px] text-muted-foreground">{label}</span>
      {children}
      {hint ? <span className="block text-[11px] text-ink-3">{hint}</span> : null}
    </label>
  );
}

/** One supplier field: pick from the BINA list, or type a name that is not on it. */
function SupplierCombobox({ name, code, suppliers, onChange }: { name: string; code: string; suppliers: { supplier_code: number; supplier_name: string }[]; onChange: (next: { name: string; code: string }) => void }) {
  const [open, setOpen] = useState(false);
  const matches = useMemo(() => filterHebrew(suppliers, name, (row) => `${row.supplier_name} ${row.supplier_code}`).slice(0, 8), [suppliers, name]);
  return (
    <Popover open={open && matches.length > 0} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <div className="relative">
          <Input
            role="combobox"
            aria-expanded={open}
            aria-label="ספק"
            value={name}
            placeholder="שם ספק מ-BINA או ספק חדש"
            onFocus={() => setOpen(true)}
            onChange={(event) => {
              onChange({ name: event.target.value, code: "" });
              setOpen(true);
            }}
          />
          {code ? <span className="num pointer-events-none absolute end-2 top-1/2 -translate-y-1/2 text-[11px] text-ink-3">{code}</span> : name ? <span className="pointer-events-none absolute end-2 top-1/2 -translate-y-1/2 text-[11px] text-ink-3">לא ברשימה</span> : null}
        </div>
      </PopoverTrigger>
      <PopoverContent dir="rtl" align="start" className="w-[var(--radix-popover-trigger-width)] p-1" onOpenAutoFocus={(event) => event.preventDefault()}>
        <ul role="listbox" aria-label="ספקים">
          {matches.map((row) => (
            <li key={row.supplier_code} role="option" aria-selected={String(row.supplier_code) === code}>
              <button type="button" className="flex min-h-9 w-full items-center justify-between gap-3 rounded px-2 text-start text-[13px] hover:bg-accent" onClick={() => { onChange({ name: row.supplier_name, code: String(row.supplier_code) }); setOpen(false); }}>
                <span className="truncate">{row.supplier_name}</span>
                <span className="num text-[11px] text-ink-3">{row.supplier_code}</span>
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

/** ⋯ on a cost line: deposit toggle and remove (never a trash icon on the row). */
function LineMenu({ deposit, depositLocked, onToggleDeposit, onRemove }: { deposit: boolean; depositLocked: boolean; onToggleDeposit: () => void; onRemove: () => void }) {
  const [open, setOpen] = useState(false);
  const item = "flex min-h-9 w-full items-center rounded px-2 text-start text-[13px] hover:bg-accent";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label="פעולות לשורה" className={cn("flex h-8 w-8 items-center justify-center rounded-md hover:bg-sunken", tokens.focusRing)}>
          <MoreHorizontal className="h-4 w-4 text-ink-3" />
        </button>
      </PopoverTrigger>
      <PopoverContent dir="rtl" align="end" className="w-48 p-1">
        {!depositLocked ? <button type="button" className={item} onClick={() => { onToggleDeposit(); setOpen(false); }}>{deposit ? "לא פיקדון" : "פיקדון מוחזר"}</button> : null}
        <button type="button" className={cn(item, "text-late")} onClick={() => { onRemove(); setOpen(false); }}>הסרת השורה</button>
      </PopoverContent>
    </Popover>
  );
}

function ResultTable({ estimated, final, deposits }: { estimated: StageResult; final: StageResult; deposits: number | null }) {
  const kinds = COST_KINDS.filter((kind) => kind !== "deposit") as Exclude<CostKind, "deposit">[];
  const cell = (stage: StageResult, kind: Exclude<CostKind, "deposit">) => {
    const component = stage.components[kind];
    if (component.source === "none") return <span className="text-ink-3">—</span>;
    // One marker for a missing value: the "—" (its reason in the tooltip), never "חסר" next to it.
    if (component.ils == null) return <Dash reason={component.source === "missing" ? "חסרה שורת סחורה" : "חסר שער או כמות"} />;
    return (
      <span className="inline-flex items-baseline justify-end gap-2">
        {component.source !== "lines" && component.source !== "missing" && SOURCE_WORDS[component.source] ? <span className="text-[11px] text-muted-foreground">{SOURCE_WORDS[component.source]}</span> : null}
        <Money value={component.ils} reason={component.source === "missing" ? "חסרה שורת סחורה" : "חסר שער או כמות"} />
      </span>
    );
  };
  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <table className="w-full text-[13px]">
        <thead className="bg-sunken text-[12px] text-muted-foreground">
          <tr className="border-b border-rule-strong"><th className="h-9 px-3 text-start font-semibold">רכיב</th><th className="h-9 px-3 text-end font-semibold">הערכה</th><th className="h-9 px-3 text-end font-semibold">בפועל</th></tr>
        </thead>
        <tbody className="divide-y divide-border">
          {kinds.map((kind) => (
            <tr key={kind} className="h-9"><td className="px-3">{COST_KIND_LABELS[kind]}</td><td className="px-3 text-end">{cell(estimated, kind)}</td><td className="px-3 text-end">{cell(final, kind)}</td></tr>
          ))}
        </tbody>
        <tfoot className="rule-double bg-sunken font-semibold">
          <tr className="h-9"><td className="px-3">סה״כ עלות מועמסת</td><td className="px-3 text-end"><Money value={estimated.total_ils} /></td><td className="px-3 text-end"><Money value={final.total_ils} /></td></tr>
          <tr className="h-9"><td className="px-3">עלות לטון</td><td className="px-3 text-end"><Money value={estimated.per_ton_ils} /></td><td className="px-3 text-end"><Money value={final.per_ton_ils} /></td></tr>
        </tfoot>
      </table>
      {deposits ? <p className="border-t px-3 py-2 text-[12px] text-muted-foreground">פיקדון שהוחרג מהעלות: <Money value={deposits} /></p> : null}
    </div>
  );
}

function DefaultsSection({ defaults, onSaved }: { defaults: ImportsPayload["defaults"]; onSaved: () => void }) {
  const { toast } = useToast();
  const [draft, setDraft] = useState({ valid_from: today(), port_release_pct: "4", freight_amount_ils: "2,600", freight_basis_tons: "25", note: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const handleAdd = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/admin/imports", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "default", valid_from: draft.valid_from, port_release_pct: parseAmount(draft.port_release_pct), freight_amount_ils: parseAmount(draft.freight_amount_ils), freight_basis_tons: parseAmount(draft.freight_basis_tons), note: draft.note }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string; filesDatedAfter?: number };
      if (!response.ok) throw Error(body.error === "INVALID_DUPLICATE_DEFAULT_DATE" ? "כבר קיימת ברירת מחדל מתאריך זה." : "השמירה נכשלה. בדקו את הערכים.");
      toast({ text: `ברירת המחדל נשמרה. היא חלה על תיקים מ-${date(draft.valid_from)} בלי סכום בפועל או אחוז משלהם (${body.filesDatedAfter ?? 0} תיקים).`, tone: "success" });
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "השמירה נכשלה.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      <div className="overflow-hidden rounded-lg border bg-card">
        <table className="w-full text-[13px]">
          <thead className="bg-sunken text-[12px] text-muted-foreground">
            <tr className="border-b border-rule-strong">
              <th className="h-9 px-3 text-start font-semibold">בתוקף מ</th><th className="h-9 px-3 text-end font-semibold">שחרור %</th><th className="h-9 px-3 text-end font-semibold">הובלה (₪)</th><th className="h-9 px-3 text-end font-semibold">לכל טון</th><th className="h-9 px-3 text-start font-semibold">הערה</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {defaults.map((row) => (
              <tr key={row.valid_from} className="h-9">
                <td className="px-3">{row.valid_from <= ORIGINAL_DEFAULT ? "ברירת מחדל מקורית" : <span className="num">{date(row.valid_from)}</span>}</td>
                <td className="px-3 text-end num">{row.port_release_pct}%</td>
                <td className="px-3 text-end"><Money value={row.freight_amount_ils} /></td>
                <td className="px-3 text-end num">{row.freight_basis_tons}</td>
                <td className="px-3 text-muted-foreground">{row.note ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[12px] text-muted-foreground">שינוי נשמר כשורה חדשה עם תאריך תחולה, וחל רק על תיקים מאותו יום ואילך שאין להם סכום בפועל או אחוז משלהם.</p>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-5">
        <Field label="בתוקף מתאריך"><DatePicker value={new Date(`${draft.valid_from}T12:00:00`)} onChange={(value) => value && setDraft({ ...draft, valid_from: dateKey(value) })} label="בתוקף מתאריך" clearable={false} className="h-9 rounded-md border border-input bg-card" /></Field>
        <Field label="שחרור %"><Input inputMode="decimal" dir="ltr" className="num text-end" value={draft.port_release_pct} onChange={(event) => setDraft({ ...draft, port_release_pct: event.target.value })} /></Field>
        <Field label="הובלה (₪)"><Input inputMode="decimal" dir="ltr" className="num text-end" value={draft.freight_amount_ils} onChange={(event) => setDraft({ ...draft, freight_amount_ils: event.target.value })} onBlur={(event) => setDraft({ ...draft, freight_amount_ils: formatAmount(event.target.value) })} /></Field>
        <Field label="לכל טון"><Input inputMode="decimal" dir="ltr" className="num text-end" value={draft.freight_basis_tons} onChange={(event) => setDraft({ ...draft, freight_basis_tons: event.target.value })} /></Field>
        <Field label="הערה"><Input value={draft.note} onChange={(event) => setDraft({ ...draft, note: event.target.value })} /></Field>
      </div>
      {error ? <InlineError text={error} /> : null}
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void handleAdd()}>שמירת ברירת מחדל חדשה</Button>
    </div>
  );
}

/** The cost lines as typed (⤓ on the table): ₪ per stage in its own summed column, deposits apart (never a cost). */
function costLinesSheet(lines: CostLine[], input: ImportFileInput): XlsxSheet {
  return {
    name: "שורות עלות",
    columns: [
      { key: "kind", label: "סוג עלות", type: "text", labels: COST_KIND_LABELS },
      { key: "stage", label: "שלב", type: "text", labels: { estimated: "הערכה", final: "בפועל" } },
      { key: "amount", label: "סכום", type: "money", currencyKey: "currency" },
      { key: "currency", label: "מטבע", type: "text", labels: CURRENCY_LABELS },
      { key: "fx", label: "שער לש״ח", type: "decimal" },
      { key: "estimated", label: "₪ הערכה", type: "money", currency: "ILS", sum: true },
      { key: "final", label: "₪ בפועל", type: "money", currency: "ILS", sum: true },
      { key: "deposit", label: "₪ פיקדון (לא עלות)", type: "money", currency: "ILS", sum: true },
      { key: "note", label: "הערה", type: "text" },
    ],
    rows: lines.map((line) => {
      const ils = lineToIls(line, input);
      const deposit = line.kind === "deposit" || line.is_refundable_deposit;
      return {
        kind: line.kind, stage: line.stage, amount: line.amount, currency: line.currency,
        fx: line.currency === "ILS" ? null : line.fx_rate ?? (line.currency === input.currency ? input.fx_rate : null),
        estimated: !deposit && line.stage === "estimated" ? ils : null,
        final: !deposit && line.stage === "final" ? ils : null,
        deposit: deposit ? ils : null,
        note: [line.note, ils === null ? "חסר שער" : null].filter(Boolean).join(" · ") || null,
      };
    }),
  };
}
