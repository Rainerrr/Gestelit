"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  COST_KINDS,
  COST_KIND_LABELS,
  CURRENCY_LABELS,
  IMPORT_CURRENCIES,
  INCOTERMS,
  calculateLandedCost,
  defaultsForDate,
  type ComponentSource,
  type CostKind,
  type CostLine,
  type ImportCurrency,
  type ImportFileInput,
  type LandedDefaults,
  type StageResult,
} from "@/lib/landed-cost/calculator";

type FileRow = Record<string, unknown> & {
  id: string;
  reference: string;
  supplier_name: string;
  total_tons: number | null;
  status: "estimated" | "final";
  updated_at: string;
  estimated: { total_ils: number | null; per_ton_ils: number | null };
  final: { total_ils: number | null; per_ton_ils: number | null };
  deposits_excluded_ils: number | null;
  lines_missing_fx: number;
};
type LineForm = {
  kind: CostKind;
  stage: "estimated" | "final";
  amount: string;
  currency: ImportCurrency;
  fx_rate: string;
  is_refundable_deposit: boolean;
  note: string;
  source?: "manual" | "hashavshevet_import";
};
type FileForm = Record<
  | "reference"
  | "po_document_no"
  | "work_year"
  | "supplier_code"
  | "supplier_name"
  | "incoterm"
  | "origin_port"
  | "paper_type"
  | "fx_rate"
  | "fx_date"
  | "total_tons"
  | "order_date"
  | "port_release_pct_override"
  | "notes",
  string
> & { currency: ImportCurrency; status: "estimated" | "final" };

const selectClass = "h-10 w-full rounded-md border bg-background px-3 text-sm";
const emptyFile = (): FileForm => ({
  reference: "",
  po_document_no: "",
  work_year: "",
  supplier_code: "",
  supplier_name: "",
  incoterm: "FOB",
  origin_port: "",
  paper_type: "",
  currency: "USD",
  fx_rate: "",
  fx_date: "",
  total_tons: "",
  order_date: new Date().toISOString().slice(0, 10),
  status: "estimated",
  port_release_pct_override: "",
  notes: "",
});
const emptyLine = (kind: CostKind = "goods"): LineForm => ({
  kind,
  stage: "estimated",
  amount: "",
  currency: kind === "goods" ? "USD" : "ILS",
  fx_rate: "",
  is_refundable_deposit: kind === "deposit",
  note: "",
});
const sourceLabels: Record<ComponentSource, string> = {
  lines: "לפי שורות",
  default: "ברירת מחדל",
  file_pct: "אחוז התיק",
  estimate: "לפי הערכה",
  none: "—",
  missing: "חסר",
};
const nOrNull = (v: string) => (v.trim() === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const ils = (v: number | null | undefined) =>
  v == null ? null : v.toLocaleString("he-IL", { maximumFractionDigits: 0 });

const toInput = (f: FileForm, id: string | null): ImportFileInput => ({
  id,
  reference: f.reference.trim(),
  po_document_no: f.po_document_no.trim() || null,
  work_year: nOrNull(f.work_year),
  supplier_code: nOrNull(f.supplier_code),
  supplier_name: f.supplier_name,
  incoterm: (f.incoterm || null) as ImportFileInput["incoterm"],
  origin_port: f.origin_port,
  paper_type: f.paper_type.trim() || null,
  currency: f.currency,
  fx_rate: nOrNull(f.fx_rate),
  fx_date: f.fx_date || null,
  total_tons: nOrNull(f.total_tons),
  order_date: f.order_date || null,
  status: f.status,
  port_release_pct_override: nOrNull(f.port_release_pct_override),
  notes: f.notes,
});
const toLines = (lines: LineForm[]): CostLine[] =>
  lines
    .filter((l) => nOrNull(l.amount) != null)
    .map((l) => ({
      kind: l.kind,
      stage: l.stage,
      amount: Number(l.amount),
      currency: l.currency,
      fx_rate: nOrNull(l.fx_rate),
      is_refundable_deposit: l.kind === "deposit" || l.is_refundable_deposit,
      note: l.note,
      source: l.source ?? "manual",
    }));

export function ImportFilesTab() {
  const [files, setFiles] = useState<FileRow[]>([]);
  const [defaults, setDefaults] = useState<LandedDefaults[]>([]);
  const [suppliers, setSuppliers] = useState<{ supplier_code: number; supplier_name: string }[]>([]);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<{ id: string | null; updated_at: string | null } | null>(null);
  const [form, setForm] = useState<FileForm>(emptyFile);
  const [lines, setLines] = useState<LineForm[]>([]);
  const [newDefault, setNewDefault] = useState({
    valid_from: new Date().toISOString().slice(0, 10),
    port_release_pct: "4",
    freight_amount_ils: "2600",
    freight_basis_tons: "25",
    note: "",
  });

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setBusy(true);
      try {
        const r = await fetch(`/api/admin/imports?${new URLSearchParams({ search })}`, { signal: controller.signal });
        if (!r.ok) throw Error();
        const body = await r.json();
        if (controller.signal.aborted) return;
        setFiles(body.files ?? []);
        setDefaults(body.defaults ?? []);
        setSuppliers(body.suppliers ?? []);
      } catch {
        if (!controller.signal.aborted) setMessage("לא הצלחנו לטעון את תיקי הייבוא. נסו לרענן.");
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    }, 250);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [search, revision]);

  const openFile = useCallback(async (id: string) => {
    setMessage("");
    setBusy(true);
    try {
      const r = await fetch(`/api/admin/imports?id=${id}`);
      if (!r.ok) throw Error();
      const body = await r.json();
      const f = body.files?.[0];
      if (!f) throw Error();
      const s = (v: unknown) => (v == null ? "" : String(v));
      setForm({
        reference: s(f.reference),
        po_document_no: s(f.po_document_no),
        work_year: s(f.work_year),
        supplier_code: s(f.supplier_code),
        supplier_name: s(f.supplier_name),
        incoterm: s(f.incoterm),
        origin_port: s(f.origin_port),
        paper_type: s(f.paper_type),
        currency: f.currency,
        fx_rate: s(f.fx_rate),
        fx_date: s(f.fx_date),
        total_tons: s(f.total_tons),
        order_date: s(f.order_date),
        status: f.status,
        port_release_pct_override: s(f.port_release_pct_override),
        notes: s(f.notes),
      });
      setLines(
        (body.lines ?? []).map((l: Record<string, unknown>) => ({
          kind: l.kind as CostKind,
          stage: l.stage as LineForm["stage"],
          amount: s(l.amount),
          currency: l.currency as ImportCurrency,
          fx_rate: s(l.fx_rate),
          is_refundable_deposit: Boolean(l.is_refundable_deposit),
          note: s(l.note),
          source: l.source as LineForm["source"],
        })),
      );
      setEditing({ id, updated_at: f.updated_at });
    } catch {
      setMessage("לא הצלחנו לפתוח את התיק.");
    } finally {
      setBusy(false);
    }
  }, []);

  const handleNew = () => {
    setMessage("");
    setForm(emptyFile());
    setLines([emptyLine("goods")]);
    setEditing({ id: null, updated_at: null });
  };

  const applied = useMemo(() => defaultsForDate(defaults, form.order_date || null), [defaults, form.order_date]);
  const preview = useMemo(
    () => calculateLandedCost(toInput(form, editing?.id ?? null), toLines(lines), applied),
    [form, lines, applied, editing],
  );

  const handleSave = async () => {
    if (!editing) return;
    setBusy(true);
    setMessage("");
    try {
      const r = await fetch("/api/admin/imports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "file",
          file: toInput(form, editing.id),
          lines: toLines(lines),
          updated_at: editing.updated_at,
        }),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok)
        throw Error(
          r.status === 409
            ? "התיק השתנה מאז שנפתח. פתחו אותו מחדש לפני שמירה."
            : body.error === "INVALID_DUPLICATE_REFERENCE"
              ? "כבר קיים תיק עם אסמכתא זו."
              : "השמירה נכשלה. בדקו אסמכתא, סכומים ושערים.",
        );
      setMessage("התיק נשמר");
      setRevision((n) => n + 1);
      await openFile(body.id);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "השמירה נכשלה");
    } finally {
      setBusy(false);
    }
  };

  const handleAddDefault = async () => {
    setBusy(true);
    setMessage("");
    try {
      const r = await fetch("/api/admin/imports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "default", ...newDefault }),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok)
        throw Error(
          body.error === "INVALID_DUPLICATE_DEFAULT_DATE"
            ? "כבר קיימת ברירת מחדל מתאריך זה."
            : "השמירה נכשלה. בדקו את הערכים.",
        );
      setMessage(
        `ברירת המחדל נשמרה. היא חלה על תיקים מתאריך ${new Date(newDefault.valid_from).toLocaleDateString("he-IL")} שאין להם סכום בפועל או אחוז משלהם (${body.filesDatedAfter ?? 0} תיקים קיימים).`,
      );
      setRevision((n) => n + 1);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "השמירה נכשלה");
    } finally {
      setBusy(false);
    }
  };

  const field = (key: keyof FileForm, label: string, type = "text", ltr = false) => (
    <label className="text-sm" key={key}>
      {label}
      <Input
        type={type}
        dir={ltr ? "ltr" : undefined}
        value={String(form[key] ?? "")}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
      />
    </label>
  );
  const setLine = (i: number, patch: Partial<LineForm>) =>
    setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        עלות מועמסת לטון: מחיר הסחורה + שחרור מהנמל + הובלה + עלויות נוספות, בש״ח לפי השער של כל שורה. פיקדון שמוחזר
        אינו עלות ואינו נכלל. אפשר להזין כבר בשלב ההזמנה (הערכה) ולעדכן סכומים בפועל כשהחשבוניות מגיעות.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-56 flex-1 text-sm">
          חיפוש תיק
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="אסמכתא, ספק, נמל או סוג נייר" />
        </label>
        <Button variant="outline" onClick={handleNew} disabled={busy}>
          תיק ייבוא חדש
        </Button>
      </div>
      {message && <p role="status">{message}</p>}
      {busy && <p role="status">טוען…</p>}
      <Card className="min-w-0 max-w-full">
        <div className="max-h-[420px] overflow-auto">
          <table className="w-full text-right text-sm">
            <thead className="sticky top-0 bg-card">
              <tr>
                {["אסמכתא", "ספק", "טון", "מצב", "עלות לטון (הערכה)", "עלות לטון (בפועל)", "פיקדון שהוחרג"].map((h) => (
                  <th key={h} className="whitespace-nowrap border-b p-3 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {files.map((f) => (
                <tr
                  key={f.id}
                  className={`cursor-pointer border-b last:border-0 hover:bg-muted/40 ${editing?.id === f.id ? "bg-muted/60" : ""}`}
                  onClick={() => void openFile(f.id)}
                >
                  <td className="p-3 font-medium">
                    <bdi>{f.reference}</bdi>
                  </td>
                  <td className="p-3">{f.supplier_name || "—"}</td>
                  <td className="p-3">{f.total_tons == null ? <span className="text-muted-foreground">חסר</span> : <bdi>{f.total_tons}</bdi>}</td>
                  <td className="p-3">
                    <StatusDot status={f.status} />
                  </td>
                  <td className="p-3">
                    <Money value={f.estimated?.per_ton_ils} missing={f.lines_missing_fx ? "חסר שער" : "חסר נתון"} />
                  </td>
                  <td className="p-3">
                    <Money value={f.final?.per_ton_ils} missing={f.lines_missing_fx ? "חסר שער" : "חסר נתון"} />
                  </td>
                  <td className="p-3">
                    <Money value={f.deposits_excluded_ils} missing="חסר שער" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!files.length && !busy && (
            <p className="p-8 text-center text-muted-foreground">עדיין אין תיקי ייבוא. פתחו תיק חדש כדי להתחיל.</p>
          )}
        </div>
      </Card>

      {editing && (
        <section className="space-y-5 border-t pt-5">
          <h2 className="text-lg font-semibold">{editing.id ? `תיק ${form.reference}` : "תיק ייבוא חדש"}</h2>
          <div className="grid gap-4 md:grid-cols-4">
            {field("reference", "אסמכתא / מספר תיק")}
            <label className="text-sm">
              ספק
              <select
                className={selectClass}
                value={form.supplier_code}
                onChange={(e) => {
                  const s = suppliers.find((x) => String(x.supplier_code) === e.target.value);
                  setForm({ ...form, supplier_code: e.target.value, supplier_name: s?.supplier_name ?? form.supplier_name });
                }}
              >
                <option value="">ספק שאינו ברשימה</option>
                {suppliers.map((s) => (
                  <option key={s.supplier_code} value={String(s.supplier_code)}>
                    {s.supplier_name} · {s.supplier_code}
                  </option>
                ))}
              </select>
            </label>
            {field("supplier_name", "שם ספק")}
            {field("paper_type", "סוג נייר")}
            {field("po_document_no", "מספר הזמנת רכש (לא חובה)")}
            {field("work_year", "שנת עבודה", "number", true)}
            <label className="text-sm">
              תנאי מסירה
              <select className={selectClass} value={form.incoterm} onChange={(e) => setForm({ ...form, incoterm: e.target.value })}>
                <option value="">לא ידוע</option>
                {INCOTERMS.map((t) => (
                  <option key={t} value={t}>
                    {t === "OTHER" ? "אחר" : t}
                  </option>
                ))}
              </select>
            </label>
            {field("origin_port", "נמל מוצא")}
            {field("total_tons", "טונות בתיק", "number", true)}
            {field("order_date", "תאריך הזמנה", "date", true)}
            <label className="text-sm">
              מטבע הסחורה
              <select
                className={selectClass}
                value={form.currency}
                onChange={(e) => setForm({ ...form, currency: e.target.value as ImportCurrency })}
              >
                {IMPORT_CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {CURRENCY_LABELS[c]}
                  </option>
                ))}
              </select>
            </label>
            {field("fx_rate", "שער לש״ח (ברירת מחדל לשורות)", "number", true)}
            {field("fx_date", "תאריך השער", "date", true)}
            <label className="text-sm">
              מצב התיק
              <select
                className={selectClass}
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as FileForm["status"] })}
              >
                <option value="estimated">הערכה</option>
                <option value="final">סופי</option>
              </select>
            </label>
            {field("port_release_pct_override", "אחוז שחרור לתיק זה (ריק = ברירת מחדל)", "number", true)}
            {field("notes", "הערות")}
          </div>
          <p className="text-sm text-muted-foreground">
            {applied
              ? `ברירת מחדל בתוקף מ-${new Date(applied.valid_from).toLocaleDateString("he-IL")}: שחרור ${applied.port_release_pct}% מערך הסחורה, הובלה ${applied.freight_amount_ils.toLocaleString("he-IL")} ש״ח לכל ${applied.freight_basis_tons} טון (משלוח שהתחיל). שורת שחרור או הובלה בסכום בפועל מחליפה את ברירת המחדל בתיק זה בלבד.`
              : "אין ברירת מחדל בתוקף לתאריך ההזמנה."}
          </p>

          <div className="min-w-0 max-w-full overflow-auto rounded-md border">
            <table className="w-full text-right text-sm">
              <thead>
                <tr>
                  {["סוג עלות", "שלב", "סכום", "מטבע", "שער לש״ח", "פיקדון מוחזר", "הערה", ""].map((h, i) => (
                    <th key={i} className="whitespace-nowrap border-b p-2 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i} className="border-b last:border-0">
                    <td className="p-2">
                      <select
                        className={selectClass}
                        value={l.kind}
                        onChange={(e) =>
                          setLine(i, {
                            kind: e.target.value as CostKind,
                            is_refundable_deposit: e.target.value === "deposit" || l.is_refundable_deposit,
                          })
                        }
                      >
                        {COST_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {COST_KIND_LABELS[k]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="p-2">
                      <select
                        className={selectClass}
                        value={l.stage}
                        onChange={(e) => setLine(i, { stage: e.target.value as LineForm["stage"] })}
                      >
                        <option value="estimated">הערכה</option>
                        <option value="final">בפועל</option>
                      </select>
                    </td>
                    <td className="p-2">
                      <Input type="number" dir="ltr" className="min-w-28" value={l.amount} onChange={(e) => setLine(i, { amount: e.target.value })} />
                    </td>
                    <td className="p-2">
                      <select
                        className={selectClass}
                        value={l.currency}
                        onChange={(e) => setLine(i, { currency: e.target.value as ImportCurrency })}
                      >
                        {IMPORT_CURRENCIES.map((c) => (
                          <option key={c} value={c}>
                            {CURRENCY_LABELS[c]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="p-2">
                      <Input
                        type="number"
                        dir="ltr"
                        className="min-w-24"
                        disabled={l.currency === "ILS"}
                        placeholder={l.currency === "ILS" ? "1" : l.currency === form.currency ? "שער התיק" : "חובה"}
                        value={l.currency === "ILS" ? "" : l.fx_rate}
                        onChange={(e) => setLine(i, { fx_rate: e.target.value })}
                      />
                    </td>
                    <td className="p-2 text-center">
                      <input
                        type="checkbox"
                        className="size-4 accent-slate-700"
                        aria-label="פיקדון מוחזר"
                        checked={l.kind === "deposit" || l.is_refundable_deposit}
                        disabled={l.kind === "deposit"}
                        onChange={(e) => setLine(i, { is_refundable_deposit: e.target.checked })}
                      />
                    </td>
                    <td className="p-2">
                      <Input className="min-w-32" value={l.note} onChange={(e) => setLine(i, { note: e.target.value })} />
                    </td>
                    <td className="p-2">
                      <Button variant="ghost" size="sm" onClick={() => setLines(lines.filter((_, j) => j !== i))}>
                        הסרה
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="flex flex-wrap gap-2 border-t p-2">
              {(["goods", "port_release", "freight", "deposit", "other"] as CostKind[]).map((k) => (
                <Button key={k} variant="ghost" size="sm" onClick={() => setLines([...lines, emptyLine(k)])}>
                  + {COST_KIND_LABELS[k]}
                </Button>
              ))}
            </div>
          </div>

          <ResultTable estimated={preview.estimated} final={preview.final} />
          <p className="text-sm">
            פיקדון שהוחרג מהעלות:{" "}
            <Money value={preview.deposits_excluded_ils} missing="חסר שער" />
            {preview.lines_missing_fx > 0 && (
              <span className="mr-3 text-muted-foreground">
                {preview.lines_missing_fx} שורות בלי שער — הסכום הכולל לא יחושב עד שיוזן שער.
              </span>
            )}
          </p>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => void handleSave()} disabled={busy || !form.reference.trim()}>
              שמירת תיק
            </Button>
            <Button variant="outline" onClick={() => setEditing(null)} disabled={busy}>
              סגירה
            </Button>
          </div>
        </section>
      )}

      <details className="rounded-md border p-4 text-sm">
        <summary className="cursor-pointer font-medium">ברירות מחדל לשחרור והובלה</summary>
        <p className="mt-3 text-muted-foreground">
          שינוי נשמר כשורה חדשה עם תאריך תחולה. הוא חל רק על תיקים שתאריך ההזמנה שלהם מאותו יום ואילך. תיקים עם סכום
          בפועל או אחוז משלהם לא משתנים, ותיקים מוקדמים שומרים על הערך הקודם.
        </p>
        <table className="mt-3 w-full text-right">
          <thead>
            <tr>
              {["בתוקף מ", "שחרור %", "הובלה (ש״ח)", "לכל טון", "הערה"].map((h) => (
                <th key={h} className="border-b p-2 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {defaults.map((d) => (
              <tr key={d.valid_from} className="border-b last:border-0">
                <td className="p-2">
                  <bdi>{new Date(d.valid_from).toLocaleDateString("he-IL")}</bdi>
                </td>
                <td className="p-2">{d.port_release_pct}</td>
                <td className="p-2">{Number(d.freight_amount_ils).toLocaleString("he-IL")}</td>
                <td className="p-2">{d.freight_basis_tons}</td>
                <td className="p-2">{String((d as Record<string, unknown>).note ?? "")}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-4 grid gap-3 md:grid-cols-5">
          {(
            [
              ["valid_from", "בתוקף מתאריך", "date"],
              ["port_release_pct", "שחרור %", "number"],
              ["freight_amount_ils", "הובלה (ש״ח)", "number"],
              ["freight_basis_tons", "לכל טון", "number"],
              ["note", "הערה", "text"],
            ] as const
          ).map(([key, label, type]) => (
            <label key={key} className="text-sm">
              {label}
              <Input
                type={type}
                dir={type === "text" ? undefined : "ltr"}
                value={newDefault[key]}
                onChange={(e) => setNewDefault({ ...newDefault, [key]: e.target.value })}
              />
            </label>
          ))}
        </div>
        <Button variant="outline" className="mt-3" onClick={() => void handleAddDefault()} disabled={busy}>
          שמירת ברירת מחדל חדשה
        </Button>
      </details>
    </div>
  );
}

function StatusDot({ status }: { status: "estimated" | "final" }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span
        className={`inline-block size-2 rounded-full ${status === "final" ? "bg-emerald-600" : "bg-slate-400"}`}
        aria-hidden
      />
      {status === "final" ? "סופי" : "הערכה"}
    </span>
  );
}

function Money({ value, missing }: { value: number | null | undefined; missing: string }) {
  if (value == null) return <span className="text-muted-foreground">{missing}</span>;
  return <bdi>{ils(value)} ש״ח</bdi>;
}

function ResultTable({ estimated, final }: { estimated: StageResult; final: StageResult }) {
  const kinds = COST_KINDS.filter((k) => k !== "deposit") as Exclude<CostKind, "deposit">[];
  const cell = (s: StageResult, k: Exclude<CostKind, "deposit">) => {
    const c = s.components[k];
    if (c.source === "none") return <span className="text-muted-foreground">—</span>;
    return (
      <span className="inline-flex flex-wrap items-baseline gap-2">
        <Money value={c.ils} missing="חסר" />
        <span className="text-xs text-muted-foreground">{sourceLabels[c.source]}</span>
      </span>
    );
  };
  return (
    <div className="min-w-0 max-w-full overflow-auto rounded-md border">
      <table className="w-full text-right text-sm">
        <thead>
          <tr>
            {["רכיב", "הערכה", "בפועל"].map((h) => (
              <th key={h} className="border-b p-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {kinds.map((k) => (
            <tr key={k} className="border-b">
              <td className="p-2">{COST_KIND_LABELS[k]}</td>
              <td className="p-2">{cell(estimated, k)}</td>
              <td className="p-2">{cell(final, k)}</td>
            </tr>
          ))}
          <tr className="border-b font-medium">
            <td className="p-2">סה״כ עלות מועמסת</td>
            <td className="p-2">
              <Money value={estimated.total_ils} missing="חסר נתון" />
            </td>
            <td className="p-2">
              <Money value={final.total_ils} missing="חסר נתון" />
            </td>
          </tr>
          <tr className="font-semibold">
            <td className="p-2">עלות לטון</td>
            <td className="p-2">
              <Money value={estimated.per_ton_ils} missing="חסר נתון" />
            </td>
            <td className="p-2">
              <Money value={final.per_ton_ils} missing="חסר נתון" />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
