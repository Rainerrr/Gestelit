"use client";

import { useState } from "react";
import { notFound, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { Section } from "@/components/kit/page/section";
import { PeriodChips, PORTAL_PERIODS, PORTAL_PERIOD_PRESETS, type PortalPeriod } from "@/components/kit/page/period-chips";
import { FigureStrip } from "@/components/kit/data/figure-strip";
import { DataTable, type DataColumn } from "@/components/kit/data/data-table";
import { Dash, Delta, DueCell, Duration, IdCell, Money, Num, Pct, Qty } from "@/components/kit/data/cells";
import { StatusMark } from "@/components/kit/data/status-mark";
import { EmptyLine, InlineError, SkeletonRows } from "@/components/kit/data/states";
import { DetailDrawer } from "@/components/kit/data/detail-drawer";
import { ExportButton } from "@/components/kit/data/export-button";
import { Spark } from "@/components/kit/data/spark";
import { InCellBar } from "@/components/kit/data/in-cell-bar";
import { RouteTrack } from "@/components/kit/data/route-track";
import { CompareBar } from "@/components/kit/data/compare-bar";
import { AgingStrip } from "@/components/kit/data/aging-strip";
import { ChartFrame } from "@/components/kit/data/chart-frame";
import { GroupBySwitch } from "@/components/kit/data/group-by-switch";
import { SelectionBar } from "@/components/kit/data/selection-bar";
import { FreshnessChip } from "@/components/kit/shell/freshness-chip";
import { AskChip } from "@/components/ai/ask-chip";
import { AiTableArtifactView } from "@/components/ai/table-artifact";
import { int, money } from "@/lib/format/display";
import { xlsxFilename } from "@/lib/export/xlsx-filename";

/**
 * Dev-only kit gallery (admin spec §7 F0 acceptance). notFound() outside development; deleted by the sweep (S).
 * Check it at 1440 / 1093 / 390, light and dark.
 */

type Job = { id: string; customer: string; station: string; due: string; good: number; target: number; scrap: number; amount: number; minutes: number; trend: Array<number | null> };

const today = new Date();
const THREE_HOURS_AGO = new Date(today.getTime() - 3 * 3_600_000).toISOString();
const iso = (offsetDays: number) => new Date(today.getTime() + offsetDays * 86_400_000).toISOString().slice(0, 10);

const JOBS: Job[] = Array.from({ length: 16 }, (_, index) => ({
  id: String(91000 + index * 7),
  customer: ["ישקר בע״מ", "PIX ELINIR", "תנובה", "שטראוס", "אסם"][index % 5],
  station: ["כריכה", "אופסט", "למינציה", "חיתוך"][index % 4],
  due: iso(index - 4),
  good: 120 + index * 40,
  target: 400 + index * 20,
  scrap: index % 3 === 0 ? 6 + index : 0,
  amount: 5912.5 + index * 1250,
  minutes: 300 + index * 17,
  trend: [3, 5, null, 6, 8, 7, 9 + (index % 4)],
}));

const columns: DataColumn<Job>[] = [
  { key: "id", header: "פק״ע", cell: (row) => <IdCell value={row.id} />, width: 90, exportType: "id", exportValue: (row) => row.id },
  { key: "customer", header: "לקוח", cell: (row) => row.customer, exportValue: (row) => row.customer },
  { key: "route", header: "מסלול", cell: () => <RouteTrack steps={[{ name: "אופסט", state: "done" }, { name: "למינציה", state: "done" }, { name: "כריכה", state: "current" }, { name: "חיתוך", state: "pending" }, { name: "אריזה", state: "pending" }]} />, hideBelow: "lg", noExport: true },
  { key: "due", header: "אספקה", cell: (row) => <DueCell value={row.due} />, width: 110, exportType: "date", exportValue: (row) => row.due },
  { key: "good", header: "תקינות / יעד", cell: (row) => <CompareBar actual={row.good} target={row.target} scrap={row.scrap} showLabel={false} width={96} />, hideBelow: "xl", noExport: true },
  { key: "minutes", header: "זמן נטו (ש:ד)", numeric: true, cell: (row) => <Duration minutes={row.minutes} />, value: (row) => row.minutes, sum: true, formatTotal: (total) => `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`, exportType: "hours", exportValue: (row) => row.minutes / 60, width: 110 },
  { key: "amount", header: "סכום (₪)", numeric: true, cell: (row) => <InCellBar value={row.amount} max={25000}><Money value={row.amount} /></InCellBar>, value: (row) => row.amount, sum: true, formatTotal: (total) => money(total), exportType: "money", width: 130 },
  { key: "trend", header: "מגמה", cell: (row) => <Spark values={row.trend} />, hideBelow: "lg", noExport: true, width: 90 },
];

export default function DevKitPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  const params = useSearchParams();
  const [period, setPeriod] = useState<PortalPeriod>("month");
  const [group, setGroup] = useState<"rows" | "supplier" | "item" | "quarter">("rows");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [drawer, setDrawer] = useState<string | null>(null);
  const tab = params.get("tab") ?? "data";

  return (
    <AppPage variant="fluid">
      <PageHeader
        title="ערכת רכיבים"
        context={<>dev-kit · כל רכיבי components/kit · <FreshnessChip latest={THREE_HOURS_AGO} /></>}
        primary={<Button>פעולה ראשית</Button>}
        exportSlot={<ExportButton filename={xlsxFilename("ערכת רכיבים")} columns={columns} rows={JOBS} details={{ title: "דוגמה", source: "dev-kit" }} />}
        nudge={<AskChip variant="nudge" label="3 עבודות באיחור, 2 בלי משמרת. להציג למה? ›" prompt="למה 3 עבודות באיחור?" />}
        tabs={{ tabs: [{ id: "data", label: "נתונים", count: JOBS.length }, { id: "charts", label: "תרשימים" }, { id: "states", label: "מצבים" }] }}
        screen={{ screen: "jobs", filters: { "סטטוס": "באיחור" }, counts: { late: 3, rows: JOBS.length } }}
      />

      <FigureStrip
        items={[
          { key: "late", label: "באיחור", value: 3, tone: "late", href: "?status=late", active: true },
          { key: "today", label: "להיום", value: 2, tone: "due", href: "?status=today" },
          { key: "release", label: "לשחרור", value: 30, href: "?view=release", spark: <Spark values={[20, 24, 22, 30]} width={48} height={14} /> },
          { key: "nosetup", label: "בלי הגדרה", value: 2, delta: <Delta value={-12} good="down" /> },
          { key: "amount", label: "מכירות החודש", value: money(213192), title: money(213192) },
        ]}
        note="תשלומים לספקים: לא מסונכרן"
        updated="עודכן 20:52"
      />
      <FigureStrip variant="grid" items={[{ key: "a", label: "שורות", value: int(1248) }, { key: "b", label: "ללא יחידה", value: 4, tone: "due" }, { key: "c", label: "ספקים", value: 37 }, { key: "d", label: "סה״כ", value: money(36440) }]} />
      <FigureStrip variant="line" items={[{ key: "a", label: "שורות", value: 23, href: "?a" }, { key: "b", label: "ספקים", value: 2 }, { key: "c", label: "באיחור", value: 1, tone: "late" }]} />
      <FigureStrip
        variant="board"
        areas={[
          { key: "prod", label: "ייצור", href: "/admin/jobs", figures: [{ key: "l", label: "באיחור", value: 3, tone: "late", href: "?l" }, { key: "t", label: "להיום", value: 2, tone: "due" }, { key: "r", label: "לשחרור", value: 30 }], spark: <Spark values={[4, 6, 5, 7, 3]} />, exception: { text: "91018 תקועה בכריכה 2 ימים", href: "/admin/jobs?job=91018" } },
          { key: "sales", label: "מכירות", figures: [{ key: "m", label: "החודש", value: money(213192) }, { key: "d", label: "מול נובמבר", value: <Delta value={8} good="up" /> }], exception: { text: "4 הצעות בלי תשובה 7+ ימים" } },
          { key: "fin", label: "כספים", figures: [{ key: "debt", label: "חוב פתוח", value: <Dash reason="הערכה: לא מוצג בהיום" /> }] },
        ]}
      />

      {tab === "data" ? (
        <>
          <Section title="פירוט שורות" count={JOBS.length} action={{ label: "✦ טבלה אחרת…" }}>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <PeriodChips value={period} presets={PORTAL_PERIOD_PRESETS} labels={PORTAL_PERIODS} onChange={(change) => setPeriod(change.period)} />
              <GroupBySwitch options={[{ value: "rows", label: "שורות" }, { value: "supplier", label: "ספק" }, { value: "item", label: "פריט" }, { value: "quarter", label: "רבעון" }]} value={group} onChange={setGroup} />
            </div>
            <DataTable
              density="compact"
              columns={columns}
              rows={JOBS}
              rowKey={(row) => row.id}
              rowHref={() => null}
              expandable={undefined}
              totals
              selectedKey={drawer}
              selection={{ selected, onChange: setSelected, onExport: () => undefined, onAsk: () => undefined }}
              screenContext={{ kind: "jobs", params: { status: "late" } }}
              empty={<EmptyLine text="אין עבודות באיחור. כל העבודות בזמן." />}
              mobileRow={(row) => (
                <div>
                  <div className="flex justify-between text-[15px]"><span>{row.id} · {row.customer}</span><Money value={row.amount} /></div>
                  <div className="text-[13px] text-muted-foreground">{row.station} · <DueCell value={row.due} /></div>
                </div>
              )}
            />
            <div className="mt-2 flex gap-2">
              <Button variant="outline" size="sm" onClick={() => setDrawer(JOBS[0].id)}>פתיחת מגירה</Button>
            </div>
          </Section>
          <Section title="רגיל (comfortable)">
            <DataTable columns={columns.slice(0, 4)} rows={JOBS.slice(0, 4)} rowKey={(row) => row.id} empty={<EmptyLine text="—" />} />
          </Section>
          <Section title="תאים">
            <div className="flex flex-wrap items-center gap-4 text-[13px]">
              <Num value={1248} /> <Money value={213192} /> <Money value={5912.5} precision="line" /> <Money value={0.6425} precision="unit" />
              <Money value={213192} precision="short" /> <Qty value={2500} /> <Pct value={39} /> <Pct value={1.3} /> <Delta value={12} good="up" />
              <Delta value={-3} kind="abs" /> <Duration minutes={462} /> <IdCell value={91018} /> <Dash /> <DueCell value={iso(-5)} /> <DueCell value={iso(0)} />
              <StatusMark text="באיחור 5 ימ׳" tone="late" /> <StatusMark text="חסרה הגדרה" tone="due" /> <StatusMark text="נסגרה אוטומטית" tone="muted" /> <StatusMark text="פעיל" normal />
              <AskChip label="למה באיחור?" prompt="למה 91018 באיחור?" />
            </div>
          </Section>
          <SelectionBar count={3} onClear={() => undefined} onExport={() => undefined} onAsk={() => undefined} actions={<Button variant="outline" size="sm">שיוך ל…</Button>} />
        </>
      ) : null}

      {tab === "charts" ? (
        <>
          <Section title="מגמה">
            <ChartFrame kind="column" title="עבודות שנכנסו לפי שבוע" data={Array.from({ length: 12 }, (_, i) => ({ key: String(i), label: `${i + 1}`, value: 10 + ((i * 7) % 9), highlight: i === 11 }))} />
            <ChartFrame kind="line" title="מחיר לטון" data={Array.from({ length: 20 }, (_, i) => ({ key: String(i), label: `${i + 1}`, value: i === 7 ? null : 3000 + i * 40 }))} />
          </Section>
          <Section title="דירוג">
            <ChartFrame kind="bar" title="פסולים לפי תחנה" data={[{ key: "a", label: "למינציה", value: 42 }, { key: "b", label: "כריכה", value: 18, highlight: true }, { key: "c", label: "אופסט", value: 9 }]} />
          </Section>
          <Section title="גיל חוב">
            <AgingStrip buckets={[{ key: "0", label: "שוטף", amount: 120000 }, { key: "1", label: "1–30", amount: 64000 }, { key: "2", label: "31–60", amount: 21000 }, { key: "3", label: "61–90", amount: 8000 }, { key: "4", label: "90+", amount: 15000 }]} />
          </Section>
          <Section title="טבלה מתשובה">
            <AiTableArtifactView
              table={{
                id: "00000000-0000-4000-8000-000000000000",
                title: "רכש למינציה 1.1–9.12.2026",
                columns: [{ key: "d", label: "תאריך", type: "date" }, { key: "s", label: "ספק" }, { key: "q", label: "כמות (מ׳)", type: "number" }],
                previewRows: Array.from({ length: 12 }, (_, i) => ({ d: iso(-i * 9), s: i % 2 ? "גטר" : "אחר", q: 2500 + i * 100 })),
                totalRows: 12,
                downloadUrl: "#",
              }}
            />
          </Section>
        </>
      ) : null}

      {tab === "states" ? (
        <>
          <Section title="ריק"><div className="rounded-lg border bg-card"><EmptyLine text="אין דיווחי רצפה השבוע. לא דווחו תקלות." action={<a className="text-primary" href="#">כל הדיווחים ›</a>} /></div></Section>
          <Section title="טוען"><div className="rounded-lg border bg-card"><SkeletonRows count={8} variant="row" /></div></Section>
          <Section title="שגיאה" refreshing><InlineError onRetry={() => undefined} /></Section>
        </>
      ) : null}

      <DetailDrawer
        open={Boolean(drawer)}
        onClose={() => setDrawer(null)}
        title={`פק״ע ${drawer ?? ""}`}
        headline={<>{drawer} · באיחור 4 ימים</>}
        warning="תקלה פתוחה בכריכה 40 דק׳"
        facts={[{ label: "לקוח", value: "ישקר בע״מ" }, { label: "אספקה", value: <DueCell value={iso(-4)} /> }, { label: "כמות", value: <Qty value={2500} /> }, { label: "קשרים שנמצאו", value: 0 }]}
        actions={<><Button size="sm">שחרור לרצפה</Button><Button size="sm" variant="outline">הודעה לרצפה</Button><AskChip label="למה באיחור?" prompt="למה באיחור?" /></>}
      >
        <DataTable density="compact" columns={columns.slice(0, 2)} rows={JOBS.slice(0, 3)} rowKey={(row) => row.id} empty={<EmptyLine text="—" />} />
      </DetailDrawer>
    </AppPage>
  );
}
