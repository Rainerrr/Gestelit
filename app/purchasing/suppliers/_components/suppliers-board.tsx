"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePortal } from "@/contexts/PortalContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { ActiveFilterChips, type ActiveChip } from "@/components/kit/page/active-filter-chips";
import { PORTAL_PERIODS, portalPeriodRange, type PortalPeriod } from "@/components/kit/page/period-chips";
import { DataTable, type DataColumn } from "@/components/kit/data/data-table";
import { FigureStrip, type FigureItem } from "@/components/kit/data/figure-strip";
import { ExportButton } from "@/components/kit/data/export-button";
import { DetailDrawer } from "@/components/kit/data/detail-drawer";
import { Dash, IdCell, Money, Num } from "@/components/kit/data/cells";
import { InCellBar } from "@/components/kit/data/in-cell-bar";
import { EmptyLine, Footnote, InlineError, RefreshingHint } from "@/components/kit/data/states";
import { Section } from "@/components/kit/page/section";
import { useToast } from "@/components/kit/feedback/toast";
import { AskChip } from "@/components/ai/ask-chip";
import { useUrlFilters } from "@/lib/sales/url-state";
import { date, int } from "@/lib/format/display";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import { otherCurrencyColumns, otherCurrencyValues } from "@/lib/procurement/export";
import type { XlsxSheet } from "@/lib/export/xlsx";
import { filterHebrew } from "@/lib/search/hebrew";
import { SUPPLIER_ROLES } from "@/lib/procurement/supplier-roles";
import { SUPPLIER_TYPE_LABELS, isKnownCurrency, supplierAggTotals, suppliersFromServer, type ProcurementReport, type SupplierAgg, type SupplierTypeFilter } from "@/lib/procurement/ledger";
import { useJson } from "../../_components/use-json";
import { usePurchasingTabs } from "../../_components/purchasing-tabs";
import { registerPurchasingBadges } from "../../_components/nav-badges";
import { PeriodPicker, SearchBox, Toolbar, ToolbarSelect } from "../../_components/toolbar";
import { CurrencyTotalsText } from "../../_components/ledger-tables";
import { OriginSelect, RoleSelect, useSupplierRoles } from "../../_components/supplier-role";

/**
 * ספקים (admin spec §5.15): every supplier bought from in the period with its spend, role and origin edited inline
 * (Hila can write since F0), and a drawer with the top items and the capabilities and price list (read for purchasing,
 * edited by admin; the empty form stays hidden until "הוספת יכולת").
 */

const PERIODS = ["ytd", "12m", "custom"] as const satisfies readonly PortalPeriod[];
type SupplierPeriod = (typeof PERIODS)[number];
const TYPE_VALUES = [...SUPPLIER_ROLES, "unassigned"] as const;

const SCHEMA = {
  q: { kind: "string" },
  period: { kind: "enum", values: PERIODS, default: "ytd" },
  from: { kind: "string" },
  to: { kind: "string" },
  role: { kind: "enum", values: TYPE_VALUES },
  origin: { kind: "enum", values: ["local", "import"] },
  supplier: { kind: "number" },
} as const;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

type Capability = { id: string; supplier_code: number; service_name: string; unit: string; unit_price: number | null; currency: string; valid_from: string; valid_until: string | null; notes: string; is_active: boolean; updated_at: string };
type Workspace = { capabilities: Capability[] };

export function SuppliersBoard() {
  const { user } = usePortal();
  const isAdmin = user?.portal_role === "admin";
  const filters = useUrlFilters(SCHEMA);
  const v = filters.values;
  const q = (v.q ?? "").trim();
  const period = (v.period ?? "ytd") as SupplierPeriod;
  const role = (v.role ?? null) as SupplierTypeFilter | null;
  const origin = v.origin ?? null;
  const tabs = usePurchasingTabs("suppliers");
  const store = useSupplierRoles();
  useEffect(() => registerPurchasingBadges(), []);

  const range = useMemo(() => {
    if (period === "custom" && v.from && ISO_DAY.test(v.from)) return { from: v.from, to: v.to && ISO_DAY.test(v.to) && v.to >= v.from ? v.to : v.from };
    return portalPeriodRange(period === "custom" ? "ytd" : period);
  }, [period, v.from, v.to]);

  const report = useJson<ProcurementReport>(`/api/admin/operations?${new URLSearchParams({ view: "procurement", from: range.from, to: range.to, lines: "1" })}`, { errorText: "לא הצלחנו לטעון את רשימת הספקים." });
  const workspace = useJson<Workspace>(user ? "/api/admin/operations?view=capabilities" : null);

  const capabilityCount = useMemo(() => {
    const map = new Map<number, number>();
    for (const row of workspace.data?.capabilities ?? []) if (row.is_active) map.set(Number(row.supplier_code), (map.get(Number(row.supplier_code)) ?? 0) + 1);
    return map;
  }, [workspace.data]);

  // The saved classification wins over the one the report was computed with.
  // Complete lines count each invoice once (an ILS + USD invoice is two roll-up rows), the same as /purchasing.
  const linesComplete = Boolean(report.data?.invoiceLines) && !report.data?.invoiceLines?.truncated;
  const all = useMemo<SupplierAgg[]>(() => suppliersFromServer(report.data?.suppliers ?? [], report.data?.invoiceLines?.lines ?? [], { linesComplete }).map((row) => {
    const saved = store.get(row.supplier_code);
    return saved ? { ...row, role: saved.role, origin: saved.origin_region } : row;
  }), [report.data, store, linesComplete]);

  const rows = useMemo(() => {
    const scoped = all.filter((row) => (!role || (role === "unassigned" ? !row.role : row.role === role)) && (!origin || row.origin === origin));
    return q ? filterHebrew(scoped, q, (row) => [row.supplier_name, String(row.supplier_code ?? "")]) : scoped;
  }, [all, role, origin, q]);

  const unclassified = all.filter((row) => !row.role).length;
  const importCount = all.filter((row) => row.origin === "import").length;
  const subcontractors = all.filter((row) => row.role === "subcontractor").length;
  const figures: FigureItem[] = report.data ? [
    { key: "all", label: "ספקים", value: int(all.length), href: filters.hrefFor({ role: null, origin: null }), active: !role && !origin },
    { key: "unclassified", label: "לא מסווגים", value: int(unclassified), tone: unclassified > 0 ? "due" : "neutral", href: filters.hrefFor({ role: role === "unassigned" ? null : "unassigned" }), active: role === "unassigned" },
    { key: "import", label: "יבוא", value: int(importCount), href: filters.hrefFor({ origin: origin === "import" ? null : "import" }), active: origin === "import" },
    { key: "sub", label: "קבלני משנה", value: int(subcontractors), href: filters.hrefFor({ role: role === "subcontractor" ? null : "subcontractor" }), active: role === "subcontractor" },
  ] : [];

  const maxAmount = Math.max(0, ...rows.map((row) => row.amount ?? 0));
  const columns: DataColumn<SupplierAgg>[] = [
    { key: "supplier", header: "ספק", cell: (row) => <span className="block truncate font-medium" title={row.supplier_name}>{row.supplier_name}</span> },
    { key: "code", header: "קוד", width: 72, hideBelow: "xl", cell: (row) => <IdCell value={row.supplier_code} /> },
    { key: "role", header: "סוג", width: 148, cell: (row) => <RoleSelect code={row.supplier_code} store={store} /> },
    { key: "origin", header: "מקור", width: 92, cell: (row) => <OriginSelect code={row.supplier_code} store={store} /> },
    {
      key: "amount", header: "הוצאה בטווח (₪)", width: 136, numeric: true,
      cell: (row) => (
        <span className="inline-flex flex-col items-end">
          {/* To the agora, like the totals row: the column adds up by eye. */}
          <InCellBar value={row.amount} max={maxAmount}><Money value={row.amount} precision="line" /></InCellBar>
          {row.other.length ? <span className="text-[11px] text-muted-foreground"><CurrencyTotalsText totals={row.other} precision="line" /></span> : null}
        </span>
      ),
      // Every currency in the totals row, one per line to the agora ("68,127.50 ₪" over "2,689.50 $"), never added.
      value: (row) => row.amount, sum: true, formatTotal: () => <CurrencyTotalsText totals={supplierAggTotals(rows)} layout="stack" precision="line" />,
    },
    { key: "invoices", header: "חשבוניות", width: 80, numeric: true, cell: (row) => <Num value={row.invoices} />, value: (row) => row.invoices, sum: true },
    { key: "last", header: "חשבונית אחרונה", width: 108, hideBelow: "lg", cell: (row) => (row.lastInvoice ? <span className="num">{date(row.lastInvoice)}</span> : <Dash reason="לפני השורות שנטענו" />) },
    ...(workspace.data ? [{ key: "caps", header: "יכולות", width: 64, numeric: true, hideBelow: "xl" as const, cell: (row: SupplierAgg) => (row.supplier_code != null && capabilityCount.get(row.supplier_code) ? <Num value={capabilityCount.get(row.supplier_code)} /> : <span className="text-ink-3">—</span>) }] : []),
  ];

  const exportSheet: XlsxSheet = {
    name: "ספקים",
    columns: [
      { key: "supplier_name", label: "ספק", type: "text" },
      { key: "supplier_code", label: "קוד ספק", type: "id" },
      { key: "role", label: "סוג", type: "text", labels: SUPPLIER_TYPE_LABELS },
      { key: "origin", label: "מקור", type: "text", labels: { local: "מקומי", import: "יבוא", unknown: "לא ידוע" } },
      { key: "amount", label: "הוצאה בטווח (ש״ח)", type: "money", currency: "ILS", sum: true },
      // Each other currency in its own numeric column with its own total (§3.7), never text.
      ...otherCurrencyColumns(rows, "הוצאה בטווח"),
      { key: "invoices", label: "חשבוניות", type: "integer", sum: true },
      { key: "lines", label: "שורות", type: "integer", sum: true },
      { key: "share", label: "% מהרכש", type: "percent" },
      { key: "last", label: "חשבונית אחרונה", type: "date" },
    ],
    rows: rows.map((row) => ({
      supplier_name: row.supplier_name, supplier_code: row.supplier_code, role: row.role ?? "unassigned", origin: row.origin, amount: row.amount,
      ...otherCurrencyValues(row),
      invoices: row.invoices, lines: row.lines, share: row.share === null ? null : row.share / 100, last: row.lastInvoice,
    })),
  };

  const rangeText = `${date(range.from)}–${date(range.to)}`;
  const hebrewFilters: Record<string, string> = { ...(q ? { "חיפוש": q } : {}), ...(role ? { "סוג": SUPPLIER_TYPE_LABELS[role] } : {}), ...(origin ? { "מקור": origin === "import" ? "יבוא" : "מקומי" } : {}) };
  const chips: ActiveChip[] = [
    ...(role ? [{ key: "role", label: `סוג: ${SUPPLIER_TYPE_LABELS[role]}`, onRemove: () => filters.set({ role: null }) }] : []),
    ...(origin ? [{ key: "origin", label: `מקור: ${origin === "import" ? "יבוא" : "מקומי"}`, onRemove: () => filters.set({ origin: null }) }] : []),
  ];

  const open = v.supplier ? all.find((row) => row.supplier_code === v.supplier) ?? null : null;

  return (
    <AppPage variant="fluid" className="space-y-2 lg:pt-2">
      <PageHeader
        title="ספקים"
        context={report.data ? <span className="num">{int(all.length)} ספקים · {int(unclassified)} לא מסווגים · <bdi dir="ltr">{rangeText}</bdi></span> : undefined}
        tabs={tabs}
        actions={[<AskChip key="ask" label="הוצאה לפי ספק + אקסל" prompt={`טבלת הוצאה לפי ספק, ${rangeText}, עם סוג ומקור, ואקסל.`} requires="build_purchase_table" />]}
        exportSlot={<ExportButton filename={xlsxFilename("ספקים", { search: q || null, from: range.from, to: range.to })} sheets={[exportSheet]} details={{ title: "ספקים · הוצאה בטווח", range: rangeText, generatedBy: user?.full_name || user?.email || null, filters: hebrewFilters, source: "BINA · חשבוניות ספק; סיווג ידני", caveats: ["הוצאה בש״ח; כל מטבע אחר בעמודה משלו, עם סה״כ משלו, ואינו מתווסף לש״ח."] }} disabled={!rows.length} />}
        screen={{ screen: "suppliers", filters: { ...hebrewFilters, "טווח": rangeText }, counts: { rows: rows.length, unclassified, suppliers: all.length }, selection: open ? [{ type: "supplier", id: String(open.supplier_code), label: open.supplier_name }] : undefined }}
      />
      <FigureStrip items={figures} loading={report.loading} ariaLabel="סיכום ספקים" />
      <Toolbar>
        <SearchBox value={q} onApply={(value) => filters.set({ q: value || null })} placeholder="שם ספק או קוד" label="חיפוש ספק" className="w-full sm:w-[280px]" />
        <PeriodPicker<SupplierPeriod>
          value={period}
          labels={PORTAL_PERIODS as Record<SupplierPeriod, string>}
          presets={PERIODS}
          from={period === "custom" ? range.from : null}
          to={period === "custom" ? range.to : null}
          onChange={(change) => filters.set({ period: change.period, from: change.period === "custom" ? change.from ?? null : null, to: change.period === "custom" ? change.to ?? null : null })}
        />
        <ToolbarSelect<SupplierTypeFilter> label="סוג ספק" placeholder="כל הסוגים" value={role ?? ""} options={TYPE_VALUES.map((value) => ({ value, label: SUPPLIER_TYPE_LABELS[value] }))} onChange={(value) => filters.set({ role: (value || null) as SupplierTypeFilter | null })} className="w-[140px]" />
        {report.refreshing ? <RefreshingHint /> : null}
      </Toolbar>
      <ActiveFilterChips chips={chips} onClearAll={() => filters.clear(["role", "origin"])} />
      {store.error ? <InlineError text={store.error} onRetry={store.retry} /> : null}
      <DataTable<SupplierAgg>
        density="compact"
        caption="ספקים"
        columns={columns}
        rows={rows}
        rowKey={(row) => row.key}
        rowHref={(row) => (row.supplier_code != null ? filters.hrefFor({ supplier: row.supplier_code }) : null)}
        selectedKey={open?.key ?? null}
        loading={report.loading}
        refreshing={report.refreshing}
        error={report.error}
        onRetry={report.retry}
        totals={{ label: `סה״כ (${int(rows.length)} ספקים)` }}
        empty={<EmptyLine text={q ? `לא נמצא ספק "${q}" עם חשבוניות ב-${rangeText}.` : role === "unassigned" ? "כל הספקים בטווח מסווגים." : `אין חשבוניות ספק ב-${rangeText}.`} action={period !== "12m" ? <Link className="text-primary hover:underline" href={filters.hrefFor({ period: "12m", from: null, to: null })}>12 חודשים</Link> : undefined} />}
        mobileRow={(row) => (
          <div className="min-w-0">
            <div className="flex items-baseline justify-between gap-3 text-[15px]"><span className="truncate">{row.supplier_name}</span><span className="shrink-0"><Money value={row.amount} /></span></div>
            <div className="mt-0.5 truncate text-[13px] text-muted-foreground">{row.role ? SUPPLIER_TYPE_LABELS[row.role] : <span className="text-due">לא מסווג</span>} · {int(row.invoices)} חשבוניות{row.lastInvoice ? ` · ${date(row.lastInvoice)}` : ""}</div>
          </div>
        )}
        screenContext={{ kind: "supplier_summary", params: { from: range.from, to: range.to, q, role, origin }, rowCount: rows.length }}
      />
      <Footnote>רק ספקים עם חשבוניות בטווח. הסיווג (סוג ומקור) נשמר במערכת ומשמש את ניתוח הרכש, הנייר והעוזר.</Footnote>
      <DetailDrawer
        open={Boolean(open)}
        onClose={() => filters.set({ supplier: null })}
        title={open?.supplier_name ?? "ספק"}
        headline={open ? <span><Money value={open.amount} precision="line" /> <span className="text-[13px] font-normal text-muted-foreground">· {int(open.invoices)} חשבוניות</span></span> : null}
        warning={open && !open.role ? "הספק עדיין לא מסווג" : null}
        facts={open ? [
          { label: "קוד ספק", value: <IdCell value={open.supplier_code} /> },
          { label: "סוג", value: <RoleSelect code={open.supplier_code} store={store} /> },
          { label: "מקור", value: <OriginSelect code={open.supplier_code} store={store} /> },
          { label: "שורות", value: int(open.lines) },
          { label: "% מהרכש", value: open.share === null ? null : `${Math.round(open.share * 10) / 10}%` },
          { label: "חשבונית אחרונה", value: open.lastInvoice ? date(open.lastInvoice) : null },
        ] : []}
        actions={open ? (
          <>
            <Button asChild variant="outline" size="sm"><Link href={`/purchasing?${new URLSearchParams({ supplier: String(open.supplier_code ?? ""), ...(period === "custom" ? { period, from: range.from, to: range.to } : { period }) })}`}>שורות הרכש</Link></Button>
            <AskChip label="שאלו על הספק" prompt={`מה קנינו מ-${open.supplier_name} ב-${rangeText}, באיזה מחיר, ואיך זה השתנה?`} requires="build_purchase_table" scope={{ supplier_code: open.supplier_code }} />
          </>
        ) : null}
      >
        {open ? <SupplierItems report={report.data} code={open.supplier_code} /> : null}
        {open && open.supplier_code != null && (workspace.data || workspace.error) ? (
          workspace.error && !workspace.data
            ? <InlineError text="לא הצלחנו לטעון את היכולות והמחירון." onRetry={workspace.retry} />
            : <Capabilities code={open.supplier_code} canEdit={isAdmin} rows={(workspace.data?.capabilities ?? []).filter((row) => Number(row.supplier_code) === open.supplier_code && row.is_active)} onSaved={workspace.retry} />
        ) : null}
      </DetailDrawer>
    </AppPage>
  );
}

function SupplierItems({ report, code }: { report: ProcurementReport | null; code: number | null }) {
  const items = (report?.itemSuppliers ?? []).filter((row) => row.supplier_code === code).sort((a, b) => (b.line_amount ?? 0) - (a.line_amount ?? 0)).slice(0, 10);
  return (
    <Section title="פריטים מובילים" count={items.length}>
      {items.length ? (
        // Fixed layout: the item name takes the free width; quantity and amount stay narrow.
        <table className="w-full table-fixed text-[13px]">
          <colgroup>
            <col />
            <col className="w-[96px]" />
            <col className="w-[92px]" />
          </colgroup>
          <tbody className="divide-y divide-border">
            {items.map((item) => (
              <tr key={`${item.item_code}|${item.item_name}|${item.unit}|${item.currency}`} className="h-9">
                <td className="truncate pe-3" title={item.item_name ?? undefined}>{item.item_name ?? "—"}</td>
                <td className="num truncate whitespace-nowrap pe-3 text-end text-muted-foreground">{item.quantity != null && item.unit ? `${int(item.quantity)} ${item.unit}` : "—"}</td>
                <td className="whitespace-nowrap text-end">{isKnownCurrency(item.currency) ? <Money value={item.line_amount} currency={item.currency} /> : <Num value={item.line_amount} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <EmptyLine text="אין פריטים בטווח." />}
    </Section>
  );
}

/**
 * Capabilities and agreed prices (GET ?view=capabilities). Admin edits them (POST kind=capability, archive-first);
 * purchasing reads them. The form opens on demand.
 */
function Capabilities({ code, rows, canEdit, onSaved }: { code: number; rows: Capability[]; canEdit: boolean; onSaved: () => void }) {
  const { toast } = useToast();
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const blank = useCallback(() => ({ service_name: "", unit: "", unit_price: "", currency: "ILS", valid_from: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date()), valid_until: "", notes: "" }), []);
  const [draft, setDraft] = useState(blank);

  const post = async (body: Record<string, unknown>, done: string) => {
    setBusy(true);
    try {
      const response = await fetch("/api/admin/operations", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok) throw Error(response.status === 409 ? "הרשומה השתנתה. רעננו לפני שמירה." : "השמירה נכשלה. בדקו את שדות החובה.");
      toast({ text: done, tone: "success" });
      onSaved();
      return true;
    } catch (error) {
      toast({ text: error instanceof Error ? error.message : "השמירה נכשלה.", tone: "danger" });
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="יכולות ומחירון" count={rows.length} action={adding || !canEdit ? undefined : { label: "הוספת יכולת", onClick: () => setAdding(true) }}>
      {rows.length ? (
        <ul className="divide-y divide-border text-[13px]">
          {rows.map((row) => {
            const expired = row.valid_until && row.valid_until < new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date());
            return (
              <li key={row.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="truncate">{row.service_name}</p>
                  <p className="num text-[12px] text-muted-foreground">
                    {row.unit_price != null ? <>{isKnownCurrency(row.currency) ? <Money value={row.unit_price} currency={row.currency} precision="unit" /> : row.unit_price} ל{row.unit}</> : `מחיר לא הוזן · ${row.unit}`}
                    {" · "}{row.valid_until ? <bdi dir="ltr">{date(row.valid_from)}–{date(row.valid_until)}</bdi> : <>מ-{date(row.valid_from)}, ללא סיום</>}
                    {expired ? <span className="text-due"> · פג תוקף</span> : null}
                  </p>
                </div>
                {canEdit ? <Button variant="ghost" size="sm" disabled={busy} onClick={() => void post({ ...row, kind: "capability", is_active: false }, "היכולת הועברה לארכיון")}>ארכיון</Button> : null}
              </li>
            );
          })}
        </ul>
      ) : !adding ? <EmptyLine text={canEdit ? "לא הוזנו יכולות או מחירים מוסכמים לספק." : "לא הוזנו יכולות או מחירים מוסכמים לספק. ההזנה אצל מנהל המערכת."} /> : null}
      {adding ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 sm:col-span-2"><span className="block text-[12px] text-muted-foreground">יכולת / שירות</span><Input value={draft.service_name} onChange={(event) => setDraft({ ...draft, service_name: event.target.value })} /></label>
          <label className="space-y-1"><span className="block text-[12px] text-muted-foreground">יחידת תמחור</span><Input value={draft.unit} onChange={(event) => setDraft({ ...draft, unit: event.target.value })} /></label>
          <label className="space-y-1"><span className="block text-[12px] text-muted-foreground">מחיר ליחידה</span><Input inputMode="decimal" dir="ltr" className="num text-end" value={draft.unit_price} onChange={(event) => setDraft({ ...draft, unit_price: event.target.value })} /></label>
          <label className="space-y-1"><span className="block text-[12px] text-muted-foreground">מטבע</span>
            <select className="h-9 w-full rounded-md border border-input bg-card px-2 text-[16px] lg:text-[13px]" value={draft.currency} onChange={(event) => setDraft({ ...draft, currency: event.target.value })}>
              {[["ILS", "ש״ח"], ["USD", "דולר"], ["EUR", "אירו"], ["GBP", "ליש״ט"]].map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className="space-y-1"><span className="block text-[12px] text-muted-foreground">הערות ותנאים</span><Input value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} /></label>
          <div className="flex items-center gap-2 sm:col-span-2">
            <Button size="sm" variant="outline" disabled={busy || draft.service_name.trim().length < 2 || !draft.unit.trim()} onClick={async () => { if (await post({ ...draft, kind: "capability", supplier_code: code, valid_until: draft.valid_until || null }, "היכולת נשמרה")) { setDraft(blank()); setAdding(false); } }}>שמירת יכולת</Button>
            <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>ביטול</Button>
          </div>
        </div>
      ) : null}
    </Section>
  );
}
