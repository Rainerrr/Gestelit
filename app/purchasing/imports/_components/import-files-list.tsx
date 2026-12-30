"use client";

import { ImportWorkspace, PaperNavigation, usePaperSection } from "../../_components/paper-import-tracker";
import { useEffect, useMemo } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { ActiveFilterChips } from "@/components/kit/page/active-filter-chips";
import { DataTable, type DataColumn } from "@/components/kit/data/data-table";
import { FigureStrip, type FigureItem } from "@/components/kit/data/figure-strip";
import { ExportButton } from "@/components/kit/data/export-button";
import { Dash, Delta, Money, Qty } from "@/components/kit/data/cells";
import { StatusMark } from "@/components/kit/data/status-mark";
import { EmptyLine, Footnote, RefreshingHint } from "@/components/kit/data/states";
import { AskChip } from "@/components/ai/ask-chip";
import { useUrlFilters } from "@/lib/sales/url-state";
import { usePortal } from "@/contexts/PortalContext";
import { date, int, money, pct, qty } from "@/lib/format/display";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import type { XlsxSheet } from "@/lib/export/xlsx";
import { defaultPaperRange, type PaperAnalysis } from "@/lib/paper/summary";
import { originResolver } from "@/lib/paper/board";
import type { SupplierRoleRow } from "@/lib/procurement/supplier-roles";
import { useJson } from "../../_components/use-json";
import { usePurchasingTabs } from "../../_components/purchasing-tabs";
import { registerPurchasingBadges } from "../../_components/nav-badges";
import { SearchBox, Toolbar } from "../../_components/toolbar";
import { idColumnWidth } from "../../_components/ledger-tables";
import { STATE_LABELS, currentStage, localPriceFor, localPriceIndex, upliftPct, type ImportFileRow, type ImportsPayload } from "./import-data";

/**
 * תיקי יבוא (admin spec §5.14, §6.5, R7): one row per import file with the estimated and actual landed cost per ton,
 * the uplift over the goods value and the gap to buying the same family locally that year.
 */

const SCHEMA = {
  q: { kind: "string" },
  state: { kind: "enum", values: ["estimated", "final"] },
} as const;

type Row = ImportFileRow & { perTon: number | null; uplift: number | null; local: number | null; localYear: number | null; vsLocal: number | null; total: number | null };

export function ImportFilesList() {
  const tabs = usePurchasingTabs("paper");
  const view = usePaperSection();
  useEffect(() => registerPurchasingBadges(), []);
  return <AppPage variant="fluid" className="space-y-2 lg:pt-3">
    {view!=="costs" && <PageHeader title="נייר" tabs={tabs}/>}
    {view!=="costs" && <PaperNavigation/>}
    <ImportWorkspace><ManualCosts/></ImportWorkspace>
  </AppPage>
}

function ManualCosts() {
  const tabs = usePurchasingTabs("paper");
  const { user } = usePortal();
  const filters = useUrlFilters(SCHEMA);
  const q = (filters.values.q ?? "").trim();
  const state = filters.values.state ?? null;
  const imports = useJson<ImportsPayload>(`/api/admin/imports?${new URLSearchParams({ search: q })}`, { errorText: "לא הצלחנו לטעון את תיקי היבוא." });
  const paperRange = useMemo(() => defaultPaperRange(), []);
  const paper = useJson<PaperAnalysis>(`/api/admin/paper?${new URLSearchParams(paperRange)}`);
  const roles = useJson<{ roles: SupplierRoleRow[] }>("/api/admin/supplier-roles");

  const index = useMemo(() => localPriceIndex(paper.data?.rows ?? [], originResolver(roles.data?.roles ?? [])), [paper.data, roles.data]);
  const allRows = useMemo<Row[]>(() => (imports.data?.files ?? []).map((file) => {
    const stage = currentStage(file);
    const local = localPriceFor(file, index);
    const perTon = stage.per_ton_ils;
    return {
      ...file,
      perTon,
      uplift: upliftPct(stage),
      local: local?.value ?? null,
      localYear: local?.year ?? null,
      vsLocal: perTon != null && local ? perTon - local.value : null,
      total: stage.total_ils,
    };
  }), [imports.data, index]);
  const rows = useMemo(() => (state ? allRows.filter((row) => row.status === state) : allRows), [allRows, state]);

  /* ---------- Figures (weighted by tons) ---------- */
  const weighted = rows.filter((row) => row.perTon != null && row.total_tons);
  const importTons = weighted.reduce((sum, row) => sum + (row.total_tons ?? 0), 0);
  const importPerTon = importTons > 0 ? weighted.reduce((sum, row) => sum + (row.total ?? 0), 0) / importTons : null;
  const compared = weighted.filter((row) => row.local != null);
  const comparedTons = compared.reduce((sum, row) => sum + (row.total_tons ?? 0), 0);
  const localPerTon = comparedTons > 0 ? compared.reduce((sum, row) => sum + (row.local ?? 0) * (row.total_tons ?? 0), 0) / comparedTons : null;
  const comparedImport = comparedTons > 0 ? compared.reduce((sum, row) => sum + (row.total ?? 0), 0) / comparedTons : null;
  const gap = comparedImport != null && localPerTon ? ((comparedImport - localPerTon) / localPerTon) * 100 : null;
  const open = allRows.filter((row) => row.status === "estimated").length;

  const figures: FigureItem[] = imports.data ? [
    { key: "import", label: "₪ לטון יבוא", value: importPerTon == null ? "—" : <Money value={importPerTon} />, title: "ממוצע משוקלל לפי טון; תיק סופי לפי בפועל, תיק פתוח לפי הערכה" },
    { key: "local", label: "₪ לטון מקומי", value: localPerTon == null ? "—" : <Money value={localPerTon} />, title: "אותן משפחות ושנים, רכש בש״ח מספקים שסווגו כמקומיים" },
    { key: "gap", label: "פער יבוא מול מקומי", value: gap == null ? "—" : <Delta value={gap} good="down" className="text-[18px] xl:text-[20px]" /> },
    { key: "open", label: "תיקים פתוחים", value: int(open), href: filters.hrefFor({ state: state === "estimated" ? null : "estimated" }), active: state === "estimated" },
  ] : [];

  // Fits the 836px surface at 1093 without a sideways scroll (8 columns, ≤ 830px): the estimate and the uplift join
  // from xl, where "₪ לטון" then reads as the actual next to its estimate. IDs never truncate.
  const refWidth = idColumnWidth(rows.map((row) => row.reference), 100);
  const columns: DataColumn<Row>[] = [
    { key: "ref", header: "אסמכתא", width: refWidth, truncate: false, cell: (row) => <bdi dir="ltr" className="num font-medium">{row.reference}</bdi> },
    { key: "supplier", header: "ספק", width: 124, cell: (row) => <span className="block truncate" title={row.supplier_name}>{row.supplier_name || <Dash />}</span> },
    { key: "family", header: "משפחה", width: 112, hideBelow: "xl", cell: (row) => row.paper_type ?? <Dash /> },
    { key: "date", header: "תאריך", width: 88, cell: (row) => (row.order_date ? <span className="num">{date(row.order_date)}</span> : <Dash />) },
    { key: "tons", header: "טון", width: 64, numeric: true, cell: (row) => <Qty value={row.total_tons} reason="חסרה כמות בטון" />, value: (row) => row.total_tons, sum: true },
    { key: "est", header: "₪ לטון הערכה", width: 104, numeric: true, hideBelow: "xl", cell: (row) => <Money value={row.estimated.per_ton_ils} reason={row.lines_missing_fx ? "חסר שער" : "חסר נתון"} />, value: (row) => row.estimated.per_ton_ils },
    {
      key: "perTon", header: <span title="תיק סופי: עלות בפועל. תיק בהערכה: ההערכה (ראו עמודת מצב).">₪ לטון</span>, width: 104, numeric: true,
      cell: (row) => <Money value={row.perTon} reason={row.lines_missing_fx ? "חסר שער" : "חסר נתון"} title={row.status === "final" ? "בפועל" : "הערכה: התיק עדיין פתוח"} />,
      value: (row) => row.perTon, exportLabel: "₪ לטון (בפועל או הערכה)",
    },
    { key: "uplift", header: <span title="עלות מועמסת מעל ערך הסחורה">על הסחורה</span>, width: 84, numeric: true, hideBelow: "xl", cell: (row) => <SignedPct value={row.uplift} />, value: (row) => row.uplift },
    {
      key: "vslocal", header: <span title="₪ לטון של התיק פחות ₪ לטון של אותה משפחה ברכש מקומי באותה שנה">מול מקומי</span>, width: 96, numeric: true,
      cell: (row) => (row.vsLocal == null ? <Dash reason={row.paper_type ? "אין רכש מקומי של המשפחה בשנה זו" : "חסרה משפחת נייר בתיק"} /> : <span title={row.local != null ? `מקומי ${money(row.local)} לטון (${row.localYear})` : undefined}><Delta value={row.vsLocal} kind="abs" good="down" /></span>),
      value: (row) => row.vsLocal,
    },
    { key: "total", header: "סה״כ (₪)", width: 112, numeric: true, cell: (row) => <Money value={row.total} />, value: (row) => row.total, sum: true, formatTotal: (total) => <Money value={total} /> },
    { key: "state", header: "מצב", width: 72, cell: (row) => (row.status === "estimated" ? <StatusMark text="הערכה" tone="muted" /> : <span className="text-[12px] text-muted-foreground">סופי</span>) },
  ];

  const exportSheet: XlsxSheet = {
    name: "תיקי יבוא",
    columns: [
      { key: "reference", label: "אסמכתא", type: "id" },
      { key: "supplier_name", label: "ספק", type: "text" },
      { key: "paper_type", label: "משפחה", type: "text" },
      { key: "order_date", label: "תאריך הזמנה", type: "date" },
      { key: "incoterm", label: "תנאי מסירה", type: "text" },
      { key: "total_tons", label: "טון", type: "decimal", sum: true },
      { key: "est", label: "₪ לטון הערכה", type: "money", currency: "ILS" },
      { key: "actual", label: "₪ לטון בפועל", type: "money", currency: "ILS" },
      { key: "uplift", label: "עלות מעל הסחורה", type: "percent" },
      { key: "local", label: "₪ לטון מקומי (אותה משפחה ושנה)", type: "money", currency: "ILS" },
      { key: "vsLocal", label: "מול מקומי (₪ לטון)", type: "money", currency: "ILS" },
      { key: "total", label: "סה״כ עלות מועמסת", type: "money", currency: "ILS", sum: true },
      { key: "deposits", label: "פיקדון שהוחרג", type: "money", currency: "ILS", sum: true },
      { key: "status", label: "מצב", type: "text", labels: STATE_LABELS },
      { key: "note", label: "הערה", type: "text" },
    ],
    rows: rows.map((row) => ({
      reference: row.reference, supplier_name: row.supplier_name, paper_type: row.paper_type, order_date: row.order_date, incoterm: row.incoterm,
      total_tons: row.total_tons, est: row.estimated.per_ton_ils, actual: row.status === "final" ? row.final.per_ton_ils : null,
      uplift: row.uplift == null ? null : row.uplift / 100, local: row.local, vsLocal: row.vsLocal, total: row.total,
      deposits: row.deposits_excluded_ils, status: row.status, note: row.lines_missing_fx ? `${row.lines_missing_fx} שורות בלי שער` : null,
    })),
  };

  const newButton = (
    <Button asChild size="sm" className="h-9">
      <Link href="/purchasing/imports/new">תיק חדש</Link>
    </Button>
  );

  return (
    <div className="space-y-3 pt-2">
      <PageHeader
        title="נייר"
        tabs={tabs}
        context={imports.data ? <span className="num">{int(allRows.length)} תיקים{open ? ` · ${int(open)} פתוחים` : ""}</span> : undefined}
        primary={newButton}
        actions={[<AskChip key="ask" label="השוואת עלות לטון בין תיקים" prompt="השוואת עלות מועמסת לטון בין תיקי היבוא, ומול רכש מקומי של אותה משפחה." requires="get_landed_costs" />]}
        exportSlot={<ExportButton filename={xlsxFilename("תיקי יבוא", { search: q || null, to: new Date() })} sheets={[exportSheet]} details={{ title: "תיקי יבוא · עלות מועמסת", range: "כל התיקים", generatedBy: user?.full_name || user?.email || null, filters: { ...(q ? { "חיפוש": q } : {}), ...(state ? { "מצב": STATE_LABELS[state] } : {}) }, source: "תיקי יבוא שהוזנו במערכת; רכש מקומי מ-BINA", caveats: ["תיק סופי לפי סכומים בפועל, תיק פתוח לפי הערכה. פיקדון מוחזר אינו עלות.", "מקומי = רכש בש״ח של אותה משפחת נייר באותה שנה מספקים שסווגו כמקומיים."] }} disabled={!rows.length} />}
        screen={{ screen: "imports", filters: { ...(q ? { "חיפוש": q } : {}), ...(state ? { "מצב": STATE_LABELS[state] } : {}) }, counts: { rows: rows.length, open } }}
      />
      <PaperNavigation/>
      <FigureStrip items={figures} loading={imports.loading} ariaLabel="סיכום תיקי יבוא" note={paper.error ? "מחירי מקומי לא נטענו" : undefined} />
      <Toolbar>
        <SearchBox value={q} onApply={(value) => filters.set({ q: value || null })} placeholder="אסמכתא, ספק, נמל או משפחה" label="חיפוש תיק" className="w-full sm:w-[300px]" />
        {imports.refreshing || paper.refreshing ? <RefreshingHint /> : null}
      </Toolbar>
      <ActiveFilterChips chips={state ? [{ key: "state", label: `מצב: ${STATE_LABELS[state]}`, onRemove: () => filters.set({ state: null }) }] : []} onClearAll={() => filters.clear(["state"])} />
      <DataTable<Row>
        density="compact"
        caption="תיקי יבוא"
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        rowHref={(row) => `/purchasing/imports/${row.id}`}
        loading={imports.loading}
        refreshing={imports.refreshing}
        error={imports.error}
        onRetry={imports.retry}
        totals={{ label: `סה״כ (${int(rows.length)} תיקים)` }}
        empty={<EmptyLine text={q ? `לא נמצא תיק יבוא עבור "${q}".` : state ? "אין תיקים במצב הזה." : "טרם הוזנו תיקי עלות ידניים."} action={!q && !state ? <Link className="text-primary hover:underline" href="/purchasing/imports/new">פתיחת תיק</Link> : undefined} />}
        mobileRow={(row) => (
          <div className="min-w-0">
            <div className="flex items-baseline justify-between gap-3 text-[15px]"><span className="truncate"><bdi dir="ltr">{row.reference}</bdi> · {row.supplier_name}</span><span className="num shrink-0">{row.perTon == null ? "—" : <><Money value={row.perTon} /> לטון</>}</span></div>
            <div className="mt-0.5 truncate text-[13px] text-muted-foreground">{row.total_tons != null ? `${qty(row.total_tons)} טון` : "—"} · {STATE_LABELS[row.status]}{row.vsLocal != null ? <> · {row.vsLocal > 0 ? "יקר" : "זול"} ממקומי ב-<Money value={Math.abs(row.vsLocal)} /></> : ""}</div>
          </div>
        )}
        screenContext={{ kind: "landed_costs", params: { q, state }, rowCount: rows.length }}
      />
      <Footnote>
        עלות מועמסת: סחורה + שחרור מהנמל + הובלה + מכס ועלויות נוספות, בש״ח לפי שער כל שורה. פיקדון מוחזר אינו עלות.
        {imports.data?.truncated ? " מוצגים 500 התיקים האחרונים." : ""}
      </Footnote>
    </div>
  );
}

/** "+11%" / "-3%" as one left-to-right run (a bare "+" before a bidi-isolated number renders "11%+"). */
function SignedPct({ value }: { value: number | null }) {
  if (value == null) return <Dash />;
  return <bdi dir="ltr" className="num whitespace-nowrap">{value > 0 ? "+" : ""}{pct(value)}</bdi>;
}
