"use client";

import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { AppPage } from "@/components/sales/ui/app-page";
import { PageHeader } from "@/components/sales/ui/page-header";
import { FilterBar, FilterMoreButton } from "@/components/sales/ui/filter-bar";
import { PeriodChips, type PeriodChange } from "@/components/sales/ui/period-chips";
import { ScopeSwitch } from "@/components/sales/ui/scope-switch";
import { ActiveFilterChips, type ActiveChip } from "@/components/sales/ui/active-filter-chips";
import { FilterSheet } from "@/components/sales/ui/filter-sheet";
import { DataTable, type SortState } from "@/components/sales/ui/data-table";
import { CustomerCombobox } from "@/components/sales/ui/customer-combobox";
import { EmptyState, Footnote, RefreshingHint } from "@/components/sales/ui/states";
import { useToast } from "@/components/sales/ui/toast";
import { useIsMdUp } from "@/components/sales/ui/use-breakpoint";
import { tokens } from "@/components/sales/ui/tokens";
import { SalesApiError, useSalesResource } from "@/lib/sales/fetcher";
import { useSalesSession } from "@/lib/sales/use-sales-session";
import { useOverlay } from "@/lib/sales/overlay-links";
import { useUrlFilters } from "@/lib/sales/url-state";
import { canEditActivity } from "@/lib/sales/permissions";
import { date as fullDate, dayHeader, shortDate } from "@/lib/sales/format";
import { activityScopeOptions, outcomeLabel, STATUS_KEYS, type ActivityScope, type Period, type StatusKey } from "@/lib/sales/labels";
import { periodBounds, updateActivity, type ActivityView } from "@/lib/sales/data/activity";
import { findCustomerByRef, type Hit } from "@/lib/sales/data/search";
import {
  PAGE_SIZE,
  activitySchema,
  dueOf,
  dueText,
  effectivePeriod,
  emptyReportText,
  periodLabel,
  periodPresets,
  searchText,
  statusText,
  toAdapterFilters,
  typeLabel,
} from "./activity-filters";
import { activityColumns } from "./activity-columns";
import { ActivityMobileRow } from "./activity-mobile-row";
import { ActivityExpanded } from "./activity-expanded";
import { ActivityKpis, type KpiFilter } from "./activity-kpis";
import { ActivityFilterFields, type SheetPatch } from "./activity-filter-fields";
import { AiFilterChip } from "./ai-filter-chip";
import { ActivityExportButton } from "./activity-export-button";
import { useActivityFeed, usePeople } from "./use-activity-feed";

/**
 * פעילות (/sales/activity, spec §4.5): the on-screen activity report and the landing target of KPI, team-cell and
 * AI deep links. Read-only page: no filled button (except the rep's empty-state "דיווח מהיר").
 * Order (H1): PageHeader → AI chip → period chips → scope · customer · סינון · מרענן… → active chips → KPI strip →
 * table (phone: list grouped by day) → pager / טען עוד → footnote → (phone) export.
 */

const NARROWER_THAN_MONTH: readonly Period[] = ["today", "yesterday", "week"];

/** A placeholder Hit while the customer of a ?client= link is looked up. */
function fallbackHit(clientRef: string, rows: ActivityView[]): Hit {
  const row = rows.find((item) => item.clientRef === clientRef);
  const code = clientRef.startsWith("bina:") ? Number(clientRef.slice(5)) : NaN;
  return {
    client_ref: clientRef,
    name: row?.customerName ?? "…",
    code: Number.isFinite(code) ? code : null,
    local_client_id: clientRef.startsWith("local:") ? clientRef.slice(6) : null,
    group: null,
    owner_id: row?.ownerId ?? null,
    owner_name: row?.ownerName ?? null,
    is_mine: Boolean(row?.isOwnCustomer),
  };
}

export function ActivityPage() {
  const session = useSalesSession();
  const { toast } = useToast();
  const overlay = useOverlay();
  const isMdUp = useIsMdUp();
  const phoneList = isMdUp === false;
  const ready = Boolean(session.user);
  const isManager = session.isManager;

  const schema = activitySchema(isManager);
  const url = useUrlFilters(schema);
  const values = url.values;
  const scope: ActivityScope = values.scope ?? schema.scope.default;
  // A Today/Team "באיחור" link carries due=overdue and no period: no date window until a period chip is picked.
  const rawQuery = useSearchParams()?.toString() ?? "";
  const periodInUrl = useMemo(() => new URLSearchParams(rawQuery).has("period"), [rawQuery]);
  const period = effectivePeriod(values, periodInUrl);
  const filters = useMemo(() => (ready ? toAdapterFilters(values, scope, periodInUrl) : null), [ready, values, scope, periodInUrl]);
  const showLogger = scope !== "mine";
  const showOwner = isManager && scope === "team";

  const [sheetOpen, setSheetOpen] = useState(false);
  const feed = useActivityFeed(filters, { page: values.page ?? 1, append: phoneList });
  const people = usePeople({
    filters,
    sheetOpen,
    isManager,
    list: feed.list,
    needOwnerNames: showOwner && Boolean(values.owner),
    needLoggerNames: showLogger && values.logger.length > 0,
  });

  /* ---------- Customer filter ---------- */
  const [picked, setPicked] = useState<Hit | null>(null);
  const clientRef = values.client ?? null;
  const needLookup = Boolean(clientRef) && picked?.client_ref !== clientRef;
  const lookup = useSalesResource(needLookup && clientRef ? `activity-customer:${clientRef}` : null, (signal) => findCustomerByRef(clientRef ?? "", signal));
  const customerHit: Hit | null = !clientRef
    ? null
    : picked?.client_ref === clientRef ? picked : lookup.data ?? fallbackHit(clientRef, feed.rows);

  const handleCustomer = (hit: Hit | null) => {
    setPicked(hit);
    url.set({ client: hit?.client_ref ?? null });
  };

  /* ---------- Filter handlers ---------- */
  const handlePeriod = (change: PeriodChange) => {
    // "שבוע" is the default and is not written to the URL; with a due filter, a missing period means "no window",
    // so the week is written as its explicit range instead.
    if (change.period === "week" && values.due) {
      const bounds = periodBounds("week");
      if (bounds) return url.set({ period: "custom", from: bounds.from, to: bounds.to });
    }
    url.set({ period: change.period, from: change.from ?? null, to: change.to ?? null });
  };

  const handleScope = (next: ActivityScope) => {
    // "רשמתי אני" ignores the logger filter; only team scope takes an owner. Drop what no longer applies.
    if (next === "mine") url.set({ scope: next, logger: null, owner: null });
    else if (next !== "team") url.set({ scope: next, owner: null });
    else url.set({ scope: next });
  };

  const handleKpi = (filter: KpiFilter, active: boolean) => {
    if (filter.kind === "all") url.set({ type: null, outcome: null });
    else if (filter.kind === "type") url.set({ type: active ? null : filter.value });
    else url.set({ outcome: active ? null : filter.value });
  };

  const handleSheet = (patch: SheetPatch) => url.set(patch);
  const clearSheet = () => url.clear(["type", "status", "outcome", "due", "logger", "owner"]);
  const clearNarrowing = () => url.clear(["client", "type", "status", "outcome", "due", "logger", "owner", "q", "from_ai"]);
  const widenToMonth = () => url.set({ period: "month", from: null, to: null });

  const loggerFilter = showLogger ? values.logger : [];
  const ownerFilter = showOwner ? values.owner : undefined;
  const search = searchText(values);
  const due = dueOf(values.due);

  const chips: ActiveChip[] = [];
  if (values.type) chips.push({ key: "type", label: `סוג: ${typeLabel(values.type)}`, onRemove: () => url.set({ type: null }) });
  if (values.status) chips.push({ key: "status", label: `מצב: ${statusText(values.status)}`, onRemove: () => url.set({ status: null }) });
  if (values.outcome) chips.push({ key: "outcome", label: `תוצאה: ${outcomeLabel(values.outcome, values.type)}`, onRemove: () => url.set({ outcome: null }) });
  if (due) chips.push({ key: "due", label: `חזרה: ${dueText(due)}`, onRemove: () => url.set({ due: null }) });
  for (const id of loggerFilter)
    chips.push({
      key: `logger-${id}`,
      label: `רושם: ${people.names.get(id) ?? "…"}`,
      onRemove: () => url.set({ logger: values.logger.filter((item) => item !== id) }),
    });
  if (ownerFilter) chips.push({ key: "owner", label: `מנהל לקוח: ${people.names.get(ownerFilter) ?? "…"}`, onRemove: () => url.set({ owner: null }) });
  if (search) chips.push({ key: "q", label: `חיפוש: ${search}`, onRemove: () => url.set({ q: null }) });

  const moreCount = [values.type, values.status, values.outcome, due, loggerFilter.length > 0, ownerFilter].filter(Boolean).length;
  const hasFilters = Boolean(clientRef || chips.length);

  /* ---------- Row actions ---------- */
  const handleStatus = async (row: ActivityView, status: StatusKey) => {
    const previous = row.status as StatusKey;
    try {
      await updateActivity(row.id, { status });
      toast({
        text: `המצב עודכן: ${statusText(status)}`,
        actions: STATUS_KEYS.includes(previous)
          ? [{
            label: "ביטול",
            onClick: () => {
              updateActivity(row.id, { status: previous }).catch(() => toast({ text: "הביטול נכשל", tone: "danger" }));
            },
          }]
          : undefined,
      });
    } catch (error) {
      const forbidden = error instanceof SalesApiError && (error.status === 403 || error.status === 404);
      toast({ text: forbidden ? "אין הרשאה לעדכן" : error instanceof SalesApiError ? error.message : "העדכון נכשל. נסו שוב.", tone: "danger" });
    }
  };
  const handleEdit = (row: ActivityView) => overlay.open("report", { edit: row.id });

  /* ---------- Table ---------- */
  const columns = useMemo(() => activityColumns({ showLogger }), [showLogger]);
  const sort: SortState = { key: "at", dir: values.sort === "oldest" ? "asc" : "desc" };
  const handleSort = (next: SortState) => {
    if (next.key === "at") url.set({ sort: next.dir === "asc" ? "oldest" : null });
  };
  const page = values.page ?? 1;
  const paging = phoneList
    ? { mode: "more" as const, page: feed.loadedPages, pageSize: PAGE_SIZE, total: feed.total, onPage: () => feed.loadMore() }
    : { mode: "pager" as const, page, pageSize: PAGE_SIZE, total: feed.total, onPage: (next: number) => url.set({ page: next }, { resetKeys: [] }) };

  const sessionFailed = !ready && !session.loading && Boolean(session.error);
  const error = sessionFailed || feed.error ? "לא הצלחנו לטעון את הפעילות." : null;
  const handleRetry = () => (sessionFailed ? session.reload() : feed.retry());
  const narrower = period !== null && NARROWER_THAN_MONTH.includes(period);

  let empty;
  if (hasFilters)
    empty = (
      <EmptyState
        text="אין פעילות שמתאימה לסינון."
        action={(
          <>
            <Button variant="outline" className="h-11 md:h-9" onClick={clearNarrowing}>נקה סינון</Button>
            {narrower ? (
              <span className={tokens.meta}>
                או נסו טווח רחב יותר:{" "}
                <Button variant="link" className="h-11 p-0 text-[13px] md:h-auto" onClick={widenToMonth}>חודש</Button>
              </span>
            ) : null}
          </>
        )}
      />
    );
  else if (scope === "team")
    empty = (
      <EmptyState
        text="אין פעילות בצוות בטווח הזה."
        action={narrower ? <Button variant="outline" className="h-11 md:h-9" onClick={widenToMonth}>חודש</Button> : undefined}
      />
    );
  else
    empty = (
      <EmptyState
        text={emptyReportText(period, scope)}
        action={session.canWrite ? <Button className="h-11 md:h-9" onClick={() => overlay.open("report")}>דיווח מהיר</Button> : undefined}
      />
    );

  /* ---------- Pieces ---------- */
  const combobox = (
    <CustomerCombobox mode="filter" size="compact" value={customerHit} onChange={handleCustomer} placeholder="לקוח: הכל" />
  );

  const sheet = (
    <FilterSheet
      open={sheetOpen}
      onOpenChange={setSheetOpen}
      title="סינון"
      resultCount={feed.list ? feed.total : undefined}
      onClear={clearSheet}
      trigger={<FilterMoreButton count={moreCount} className="lg:h-8" />}
    >
      <ActivityFilterFields
        values={{ type: values.type, status: values.status, outcome: values.outcome, logger: values.logger, owner: values.owner }}
        onChange={handleSheet}
        showLogger={showLogger}
        showOwner={showOwner}
        loggers={people.loggers}
        owners={people.owners}
        loggersLoading={people.loggersLoading}
        ownersLoading={people.ownersLoading}
        names={people.names}
      />
    </FilterSheet>
  );

  // Header context (R1): the date window of the list, "4.12–10.12.2026"; a due link with no period has no window.
  const bounds = periodBounds(period, values.from, values.to);
  const rangeContext = bounds ? <span className="num">{bounds.from === bounds.to ? fullDate(bounds.to) : `${shortDate(bounds.from)}–${fullDate(bounds.to)}`}</span> : "כל התאריכים";

  const aiLabel = [customerHit?.name && customerHit.name !== "…" ? customerHit.name : null, periodLabel(period, values.from, values.to)]
    .filter(Boolean)
    .join(" · ");

  return (
    // List screen (R11): at the 1093×700 floor the first row sits ≤270px from the top: 8px top padding and 8px
    // between header, toolbar, figures and table on desktop (the admin list screens' rhythm).
    <AppPage className="space-y-4 lg:space-y-2 lg:pt-2">
      <PageHeader
        title="פעילות"
        context={rangeContext}
        actions={[
          // Desktop: the scope switch is the view of the page, so it sits in the header row (like a tab set) and
          // the toolbar below keeps customer · period · סינון on one 44px row at 1093.
          ...(!phoneList && ready ? [<ScopeSwitch key="scope" ariaLabel="היקף" options={activityScopeOptions(isManager)} value={scope} onChange={handleScope} />] : []),
          ...(session.canExport && filters ? [<ActivityExportButton key="export" filters={filters} className="hidden lg:inline-flex" />] : []),
        ]}
      />

      {values.from_ai ? <AiFilterChip label={aiLabel} question={values.q} onDismiss={() => url.clear()} /> : null}

      {phoneList ? (
        <div className="space-y-3">
          <FilterBar
            period={<PeriodChips value={period} presets={periodPresets(period)} from={values.from} to={values.to} onChange={handlePeriod} />}
            scope={ready ? <ScopeSwitch ariaLabel="היקף" options={activityScopeOptions(isManager)} value={scope} onChange={handleScope} /> : null}
            moreSlot={sheet}
            refreshing={feed.refreshing || feed.loadingMore}
          />
          {combobox}
          <ActiveFilterChips chips={chips} onClearAll={clearNarrowing} />
        </div>
      ) : (
        // Desktop toolbar (§3.5, R11): one 44px row, start → end: customer · period · סינון (the scope switch is in
        // the header row). It wraps only when the ✦ dock narrows the page.
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
            <div className="w-[220px] min-w-0">{combobox}</div>
            <PeriodChips size="compact" value={period} presets={periodPresets(period)} from={values.from} to={values.to} onChange={handlePeriod} />
            {sheet}
            {feed.refreshing || feed.loadingMore ? <RefreshingHint /> : null}
          </div>
          <ActiveFilterChips chips={chips} onClearAll={clearNarrowing} />
        </div>
      )}

      <ActivityKpis
        summary={feed.list?.summary}
        loading={!feed.list}
        type={values.type}
        outcome={values.outcome}
        outcomeFilter={feed.list?.capabilities.outcomeFilter ?? true}
        onSelect={handleKpi}
      />

      <DataTable<ActivityView>
        caption="פעילות"
        // Compact 36px rows: ≥12 rows at the 1093×700 floor (R11); the row's actions live in its expansion.
        density="compact"
        columns={columns}
        rows={feed.rows}
        rowKey={(row) => row.id}
        expandable={(row) => (
          <ActivityExpanded
            row={row}
            canEdit={canEditActivity(session.user, row)}
            canWrite={session.canWrite}
            onStatus={handleStatus}
            onEdit={handleEdit}
          />
        )}
        mobileRow={(row) => <ActivityMobileRow row={row} showLogger={showLogger} />}
        groupBy={(row) => dayHeader(row.at)}
        sort={sort}
        onSortChange={handleSort}
        paging={paging}
        loading={!ready || feed.loading}
        refreshing={feed.refreshing || feed.loadingMore}
        error={error}
        onRetry={handleRetry}
        empty={empty}
      />

      <Footnote>מוצגת רק פעילות שדווחה באפליקציה. היסטוריית &quot;קשרי לקוחות&quot; מ-BINA עדיין לא מסונכרנת.</Footnote>

      {session.canExport && filters ? (
        <div className="lg:hidden">
          <ActivityExportButton filters={filters} className="w-full justify-center" />
        </div>
      ) : null}
    </AppPage>
  );
}
