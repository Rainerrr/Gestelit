"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useAdminGuard } from "@/hooks/useAdminGuard";
import { usePortal } from "@/contexts/PortalContext";
import { canAccessHr } from "@/lib/auth/hr-access";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { PeriodChips, PORTAL_PERIODS, portalPeriodRange, type PortalPeriod } from "@/components/kit/page/period-chips";
import { ActiveFilterChips, type ActiveChip } from "@/components/kit/page/active-filter-chips";
import { DataTable, type DataColumn } from "@/components/kit/data/data-table";
import { FigureStrip, type FigureItem } from "@/components/kit/data/figure-strip";
import { Dash, IdCell } from "@/components/kit/data/cells";
import { EmptyLine, RefreshingHint, SkeletonRows } from "@/components/kit/data/states";
import { ExportButton } from "@/components/kit/data/export-button";
import { COMPLAINT_CATEGORIES, COMPLAINT_STATUSES, complaintCategoryLabels, complaintStatusLabels, isComplaintCategory, isComplaintStatus } from "@/lib/complaints/rules";
import { date, int } from "@/lib/format/display";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import { cn } from "@/lib/utils";
import { isDayKey, rangeLabel, useJson, useUrlParams } from "@/app/admin/hr/labor/_components/hr-data";
import { categoryLabel, ComplaintStatusWord, DaysOpen, daysOpen, isOpenStatus, statusLabel, toolbarSelect } from "./_components/complaint-ui";

/**
 * תלונות עובדים (admin spec §5.20): one table, exceptions first. Figures filter (new · open > 7 days · waiting on me).
 * URL: ?status= ?category= ?period= ?from= ?to= (server filters) · ?view=new|over7|mine (client filters).
 * No AI chips here on purpose (A6): the assistant does not read complaint content.
 */

type ListItem = {
  id: string;
  public_ref: string;
  category: string;
  is_anonymous: boolean;
  status: string;
  received_by: string | null;
  assigned_to: string | null;
  received_by_name: string | null;
  assigned_to_name: string | null;
  created_at: string;
  updated_at: string;
  has_attachment: boolean;
};

type View = "new" | "over7" | "mine";
const VIEWS: Record<View, string> = { new: "חדשות", over7: "פתוחות מעל 7 ימים", mine: "ממתינות לי" };
const COMPLAINT_PERIODS: readonly PortalPeriod[] = ["month", "quarter", "ytd", "12m", "custom"];
/** Presets in the period select; "טווח" keeps its calendar chip next to it. */
const PERIOD_SELECT: readonly PortalPeriod[] = ["month", "quarter", "ytd", "12m"];

/* ---------- One-line preview: read lazily from the case endpoint (GET, no side effects), open cases only ----------
 * Each case is read once per page load: results and in-flight reads are module-level, and a re-render that changes
 * the wanted set never aborts or repeats a read already running (the old effect re-fetched the batch on every tick). */
const previewCache = new Map<string, string>();
const previewInFlight = new Set<string>();
/** Reads that failed (403/404/offline) are not retried on every render; a reload tries again. */
const previewFailed = new Set<string>();
const PREVIEW_LIMIT = 40;
const PREVIEW_WORKERS = 4;

function usePreviews(items: ListItem[]) {
  const [, setTick] = useState(0);
  // Re-render while the page is mounted, whichever effect run started the read (a later run must not mute an
  // earlier one's results: the wanted set changes as reads land).
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const wanted = items.filter((item) => isOpenStatus(item.status)).slice(0, PREVIEW_LIMIT);
  const keyOf = (item: ListItem) => `${item.id}@${item.updated_at}`;
  const missing = wanted.filter((item) => !previewCache.has(keyOf(item)) && !previewInFlight.has(keyOf(item)) && !previewFailed.has(keyOf(item)));
  const missingKey = missing.map(keyOf).join(",");
  useEffect(() => {
    // Re-checked at run time: a double-invoked effect (dev Strict Mode) must not queue the same reads twice.
    const queue = missing.filter((item) => !previewCache.has(keyOf(item)) && !previewInFlight.has(keyOf(item)));
    if (!queue.length) return;
    queue.forEach((item) => previewInFlight.add(keyOf(item)));
    const worker = async () => {
      while (queue.length) {
        const item = queue.shift()!;
        const key = keyOf(item);
        try {
          const response = await fetch(`/api/admin/hr/complaints/${item.id}`, { cache: "no-store" });
          if (!response.ok) {
            previewFailed.add(key);
            continue;
          }
          const data = (await response.json()) as { complaint?: { description?: string } };
          previewCache.set(key, (data.complaint?.description ?? "").replace(/\s+/g, " ").trim().slice(0, 160));
          if (mounted.current) setTick((n) => n + 1);
        } catch {
          previewFailed.add(key); // offline: the cell stays empty
        } finally {
          previewInFlight.delete(key);
        }
      }
    };
    void Promise.all(Array.from({ length: PREVIEW_WORKERS }, worker));
  }, [missingKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return (item: ListItem) => previewCache.get(keyOf(item)) ?? null;
}

const rank = (item: ListItem) => (item.status === "new" ? 0 : isOpenStatus(item.status) ? 1 : 2);

function ComplaintsBoard() {
  const url = useUrlParams();
  const { user } = usePortal();
  const status = isComplaintStatus(url.get("status")) ? (url.get("status") as string) : null;
  const category = isComplaintCategory(url.get("category")) ? (url.get("category") as string) : null;
  const periodParam = url.get("period");
  const period = (COMPLAINT_PERIODS as readonly string[]).includes(periodParam ?? "") ? (periodParam as PortalPeriod) : null;
  const range = period === "custom"
    ? (isDayKey(url.get("from")) ? { from: url.get("from") as string, to: isDayKey(url.get("to")) ? (url.get("to") as string) : (url.get("from") as string) } : null)
    : period ? portalPeriodRange(period) : null;
  const viewParam = url.get("view");
  const view: View | null = viewParam && viewParam in VIEWS ? (viewParam as View) : null;

  const apiQuery = new URLSearchParams();
  if (status) apiQuery.set("status", status);
  if (category) apiQuery.set("category", category);
  if (range) {
    apiQuery.set("from", range.from);
    apiQuery.set("to", range.to);
  }
  const query = apiQuery.toString();
  const list = useJson<{ complaints: ListItem[] }>(`/api/admin/hr/complaints${query ? `?${query}` : ""}`);

  const items = useMemo(
    () => [...(list.data?.complaints ?? [])].sort((a, b) => rank(a) - rank(b) || (rank(a) < 2 ? a.created_at.localeCompare(b.created_at) : b.updated_at.localeCompare(a.updated_at))),
    [list.data],
  );
  const counts = useMemo(() => ({
    open: items.filter((item) => isOpenStatus(item.status)).length,
    new: items.filter((item) => item.status === "new").length,
    over7: items.filter((item) => (daysOpen(item.created_at, item.status) ?? 0) > 7).length,
    mine: items.filter((item) => isOpenStatus(item.status) && item.assigned_to === user?.id).length,
  }), [items, user?.id]);
  const rows = useMemo(() => items.filter((item) => {
    if (view === "new") return item.status === "new";
    if (view === "over7") return (daysOpen(item.created_at, item.status) ?? 0) > 7;
    if (view === "mine") return isOpenStatus(item.status) && item.assigned_to === user?.id;
    return true;
  }), [items, view, user?.id]);
  const preview = usePreviews(rows);

  const figures: FigureItem[] = (Object.keys(VIEWS) as View[]).map((key) => ({
    key,
    label: VIEWS[key],
    value: int(counts[key]),
    tone: counts[key] && key !== "mine" ? "due" : "neutral",
    href: url.hrefWith({ view: view === key ? null : key }),
    active: view === key,
  }));

  const columns: DataColumn<ListItem>[] = [
    {
      key: "ref",
      header: "מספר פנייה",
      width: 104,
      exportType: "id",
      exportValue: (item) => item.public_ref,
      cell: (item) => (
        <span className="inline-flex items-baseline gap-1.5">
          <IdCell value={item.public_ref} className="font-medium" />
          {item.has_attachment ? <span className="text-[12px] text-muted-foreground">· תמונה</span> : null}
        </span>
      ),
    },
    { key: "received", header: "התקבלה", width: 100, exportType: "datetime", exportValue: (item) => item.created_at, cell: (item) => <span className="num whitespace-nowrap" title={item.created_at}>{date(item.created_at)}</span> },
    {
      key: "days",
      header: "פתוחה",
      width: 84,
      exportLabel: "ימים פתוחה",
      exportType: "integer",
      exportValue: (item) => daysOpen(item.created_at, item.status),
      cell: (item) => (isOpenStatus(item.status) ? <DaysOpen createdAt={item.created_at} status={item.status} /> : <Dash reason="הפנייה נסגרה" />),
    },
    { key: "topic", header: "נושא", width: 140, exportValue: (item) => categoryLabel(item.category), cell: (item) => categoryLabel(item.category) },
    { key: "preview", header: "תקציר", hideBelow: "lg", noExport: true, cell: (item) => (isOpenStatus(item.status)
      ? <span className="block truncate text-muted-foreground">{preview(item) ?? ""}</span>
      : <span className="text-muted-foreground" title="התקציר מוצג לפניות פתוחות; התוכן המלא בתיק">—</span>) },
    { key: "identity", header: "פונה", width: 76, hideBelow: "xl", exportValue: (item) => (item.is_anonymous ? "אנונימית" : "מזוהה"), cell: (item) => (item.is_anonymous ? <span className="text-muted-foreground">אנונימית</span> : "מזוהה") },
    { key: "assignee", header: "אחראי", width: 120, exportValue: (item) => item.assigned_to_name ?? "", cell: (item) => item.assigned_to_name ?? <Dash reason={isOpenStatus(item.status) ? "לא שויך אחראי" : "לא שויך אחראי לפני הסגירה"} /> },
    { key: "status", header: "מצב", width: 124, exportValue: (item) => statusLabel(item.status), cell: (item) => <ComplaintStatusWord status={item.status} createdAt={item.created_at} /> },
  ];
  const exportColumns = columns;

  const chips: ActiveChip[] = [
    ...(status ? [{ key: "status", label: `מצב: ${complaintStatusLabels[status as keyof typeof complaintStatusLabels]}`, onRemove: () => url.set({ status: null }) }] : []),
    ...(category ? [{ key: "category", label: `נושא: ${complaintCategoryLabels[category as keyof typeof complaintCategoryLabels]}`, onRemove: () => url.set({ category: null }) }] : []),
    ...(range ? [{ key: "period", label: rangeLabel(range.from, range.to), onRemove: () => url.set({ period: null, from: null, to: null }) }] : []),
    ...(view ? [{ key: "view", label: VIEWS[view], onRemove: () => url.set({ view: null }) }] : []),
  ];
  const filtered = chips.length > 0;
  const exportQuery = query ? `?${query}` : "";

  return (
    <AppPage variant="fluid" className="space-y-2 lg:pt-2">
      <PageHeader
        title="תלונות עובדים"
        showTitleOnPhone
        context={list.data ? <span className="num">{counts.open ? `${int(counts.open)} פתוחות` : "אין פניות פתוחות"} · {int(items.length)} בסך הכל</span> : "טוען…"}
        exportSlot={
          <ExportButton
            filename={xlsxFilename("תלונות עובדים", { from: range?.from, to: range?.to })}
            columns={exportColumns}
            rows={rows}
            disabled={!rows.length}
            details={{
              title: "תלונות עובדים",
              range: range ? rangeLabel(range.from, range.to) : "כל התקופה",
              filters: chips.map((chip) => ["סינון", chip.label] as [string, string]),
              source: "טופס הפניות (QR)",
              caveats: ["הקובץ לא כולל את תוכן הפניות. הקובץ המלא עם ההיסטוריה זמין ב-⋯ › ייצוא מלא (CSV)."],
            }}
          />
        }
        overflow={[
          { label: "ייצוא מלא עם היסטוריה (CSV)", href: `/api/admin/hr/complaints/export${exportQuery}` },
          { label: "פוסטר QR להדפסה", href: "/admin/hr/complaints/poster" },
        ]}
        screen={{ screen: "complaints", filters: Object.fromEntries(chips.map((chip) => [chip.key, chip.label])), counts: { open: counts.open, new: counts.new, over7: counts.over7, rows: rows.length } }}
      />

      <FigureStrip items={figures} loading={list.loading} ariaLabel="סינון פניות" />

      {/* Phone: an even 2-column grid (the selects fill their cell); desktop: one wrapping row. */}
      <div className="grid grid-cols-2 items-center gap-2 lg:flex lg:flex-wrap">
        <label className="sr-only" htmlFor="complaint-status">מצב</label>
        <select id="complaint-status" className={cn(toolbarSelect, "max-lg:h-10 max-lg:w-full max-lg:max-w-none")} value={status ?? ""} onChange={(e) => url.set({ status: e.target.value || null })}>
          <option value="">כל המצבים</option>
          {COMPLAINT_STATUSES.map((s) => <option key={s} value={s}>{complaintStatusLabels[s]}</option>)}
        </select>
        <label className="sr-only" htmlFor="complaint-category">נושא</label>
        <select id="complaint-category" className={cn(toolbarSelect, "max-lg:h-10 max-lg:w-full max-lg:max-w-none")} value={category ?? ""} onChange={(e) => url.set({ category: e.target.value || null })}>
          <option value="">כל הנושאים</option>
          {COMPLAINT_CATEGORIES.map((c) => <option key={c} value={c}>{complaintCategoryLabels[c]}</option>)}
        </select>
        {/* One period control (the default "כל הזמן" is visible as selected); a custom range keeps its calendar chip. */}
        <label className="sr-only" htmlFor="complaint-period">תקופה</label>
        <select
          id="complaint-period"
          className={cn(toolbarSelect, "max-lg:h-10 max-lg:w-full max-lg:max-w-none")}
          value={period ?? ""}
          onChange={(e) => url.set({ period: e.target.value || null, from: null, to: null })}
        >
          <option value="">כל הזמן</option>
          {PERIOD_SELECT.map((p) => <option key={p} value={p}>{PORTAL_PERIODS[p]}</option>)}
          {period === "custom" ? <option value="custom">טווח</option> : null}
        </select>
        <PeriodChips
          value={period === "custom" ? "custom" : null}
          presets={["custom"] as const}
          labels={PORTAL_PERIODS}
          from={range?.from}
          to={range?.to}
          className="mx-0 w-auto px-0 max-lg:[&_button]:h-10 max-lg:[&_button]:w-full"
          onChange={(change) => url.set({ period: change.period, from: change.period === "custom" ? change.from ?? null : null, to: change.period === "custom" ? change.to ?? null : null })}
        />
        <ActiveFilterChips className="max-lg:col-span-2" chips={chips.filter((chip) => chip.key !== "period")} onClearAll={() => url.set({ status: null, category: null, period: null, from: null, to: null, view: null })} />
        {list.refreshing ? <RefreshingHint /> : null}
      </div>

      <DataTable
        density="compact"
        caption="תלונות עובדים"
        columns={columns}
        rows={rows}
        rowKey={(item) => item.id}
        rowHref={(item) => `/admin/hr/complaints/${item.id}`}
        loading={list.loading}
        refreshing={list.refreshing}
        error={list.error}
        onRetry={list.retry}
        mobileRow={(item) => (
          <div className="min-w-0">
            <div className="flex items-baseline justify-between gap-3 text-[15px]">
              <span className="truncate"><IdCell value={item.public_ref} className="font-medium" /> · {categoryLabel(item.category)}</span>
              <span className="shrink-0"><DaysOpen createdAt={item.created_at} status={item.status} /></span>
            </div>
            {/* Two lines (§3.2 phone row): the second carries status · date · assignee, or the preview when there is one. */}
            <div className="mt-0.5 flex min-w-0 items-center gap-x-2 text-[13px] text-muted-foreground">
              {item.status === "new" ? <><ComplaintStatusWord status={item.status} createdAt={item.created_at} /><span aria-hidden>·</span></> : null}
              <span className="num shrink-0">{date(item.created_at)}</span>
              {preview(item) ? <span className="min-w-0 truncate">· {preview(item)}</span> : item.assigned_to_name ? <span className="truncate">· {item.assigned_to_name}</span> : null}
            </div>
          </div>
        )}
        empty={<EmptyLine text={filtered ? "אין פניות שמתאימות לסינון." : "עדיין לא התקבלו פניות. פניות מגיעות מטופס ה-QR שעל הפוסטר."} action={filtered ? undefined : <Link href="/admin/hr/complaints/poster" className="text-primary hover:underline">פוסטר QR</Link>} />}
      />
    </AppPage>
  );
}

export default function EmployeeComplaintsPage() {
  const { hasAccess } = useAdminGuard();
  const { user } = usePortal();
  if (!hasAccess) return null;
  if (!canAccessHr(user))
    return (
      <AppPage variant="fluid">
        <PageHeader title="תלונות עובדים" showTitleOnPhone />
        <EmptyLine text="פניות עובדים זמינות למורשי משאבי אנוש בלבד." />
      </AppPage>
    );
  return (
    <Suspense fallback={<div className="px-5 py-4"><SkeletonRows count={10} variant="row" /></div>}>
      <ComplaintsBoard />
    </Suspense>
  );
}
