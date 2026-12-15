"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Plus, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { count as formatCount, normalizeQuery } from "@/lib/sales/format";
import { SalesApiError, useSalesResource } from "@/lib/sales/fetcher";
import { newClientHref, useOverlay } from "@/lib/sales/overlay-links";
import { useUrlFilters, type FilterSchema } from "@/lib/sales/url-state";
import { useSalesSession } from "@/lib/sales/use-sales-session";
import { getClientIndexCounts, listClientIndex, listDormant, type ClientIndexParams, type ClientListRow, type ClientSort } from "@/lib/sales/data/clients";
import { CLIENT_VIEWS, type ClientView } from "@/lib/sales/labels";
import { ActiveFilterChips, type ActiveChip } from "@/components/sales/ui/active-filter-chips";
import { AppPage } from "@/components/sales/ui/app-page";
import { DataTable } from "@/components/sales/ui/data-table";
import { PageHeader } from "@/components/sales/ui/page-header";
import { EmptyState, Footnote, RefreshingHint } from "@/components/sales/ui/states";
import { tokens } from "@/components/sales/ui/tokens";
import { useIsMdUp } from "@/components/sales/ui/use-breakpoint";
import { ExportButton } from "@/components/kit/data/export-button";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import { ClientViewChips, DormantBucketChips, UNASSIGNED_LABEL, type ClientsPageView, type DormantBucketChip } from "./client-view-chips";
import { clientColumns, clientHref, COLUMN_BY_SORT, SORT_BY_COLUMN } from "./clients-columns";
import { ClientsMobileRow } from "./clients-mobile-row";
import { AssignForbidden, ASSIGN_PAGE_SIZE, listAllAssignable, listAssignable, type AssignableRow } from "./assign-api";
import { AssignAction, UnassignedClientsTable, useBulkAssign } from "./unassigned-clients";
import "./unassigned-badge";

/**
 * לקוחות (spec §4.6): one list for הלקוחות שלי · לחידוש קשר · כל הלקוחות. Every filter lives in the URL
 * (view, bucket, q, owner, sort, page). Rep default "שלי", manager default "כל הלקוחות". Typing a search
 * switches to כל הלקוחות, own customers first. Read-only page: no filled button (H2).
 *
 * Owners (admin spec §5.22, replaces /admin/sales-customers): viewers whom /api/admin/sales-customers lets in
 * (admin today; sales_team_view once the route allows it) also get "ממתינים לשיוך ({n})" (?view=unassigned) and
 * checkboxes on כל הלקוחות, with "שיוך n נבחרים" in the selection bar, the page's one filled button.
 */

const SCHEMA = {
  view: { kind: "enum", values: ["mine", "dormant", "all", "unassigned"] },
  bucket: { kind: "enum", values: ["attention", "dormant", "unknown", "month"] },
  q: { kind: "string" },
  owner: { kind: "string" },
  sort: { kind: "enum", values: ["name", "last_contact", "invoiced"] },
  page: { kind: "number", default: 1 },
} as const satisfies FilterSchema;

const PAGE_SIZE = 30;
const SEARCH_DEBOUNCE_MS = 250;

const defaultSortFor = (view: ClientView): ClientSort => (view === "all" ? "name" : "last_contact");

type Extra = { key: string; rows: ClientListRow[]; loading: boolean; error: string | null };

export function ClientsPage() {
  const session = useSalesSession();
  const { values, set, clear } = useUrlFilters(SCHEMA);
  const overlay = useOverlay();
  const isMdUp = useIsMdUp();
  const ready = Boolean(session.user);
  const isManager = session.isManager;

  const roleDefault: ClientView = isManager ? "all" : "mine";

  /* ---------- Assignment (owners only): one GET tells whether the viewer may assign, the reps and the count ---------- */
  const mayProbe = ready && (isManager || session.user?.portal_role === "admin");
  const probe = useSalesResource(mayProbe ? "clients:assign-probe" : null, (signal) =>
    listAssignable({ owner: "unassigned", offset: 0 }, signal).catch((error: unknown) => {
      if (error instanceof AssignForbidden) return null;
      throw error;
    }));
  const canAssign = Boolean(probe.data);
  const probePending = mayProbe && probe.data === undefined && !probe.error;
  const wantsUnassigned = values.view === "unassigned";
  // A viewer the route turns away lands on the role default (no error: the view is simply not theirs).
  const unassigned = wantsUnassigned && (canAssign || probePending);
  const pageView: ClientsPageView = unassigned ? "unassigned" : values.view && values.view !== "unassigned" ? values.view : roleDefault;
  const view: ClientView = pageView === "unassigned" ? roleDefault : pageView;
  // R13: a viewer who may not assign asked for ?view=unassigned and sees their default view instead; the URL says so.
  const unassignedDenied = wantsUnassigned && ready && !unassigned;
  useEffect(() => {
    if (unassignedDenied) set({ view: null }, { resetKeys: [] });
  }, [unassignedDenied, set]);

  const q = values.q?.trim() ?? "";
  const bucket = view === "dormant" && !unassigned ? values.bucket ?? null : null;
  const owner = isManager && view !== "mine" && !unassigned ? values.owner ?? null : null;
  // A rep may not order every customer by invoices (the order alone would reveal other reps' money).
  const requestedSort = values.sort && !(values.sort === "invoiced" && !isManager && view === "all") ? values.sort : null;
  const sort: ClientSort = requestedSort ?? defaultSortFor(view);
  // Phone (<md) uses "טען עוד"; the desktop table uses the pager.
  const pager = isMdUp !== false;
  const page = pager ? Math.max(1, values.page ?? 1) : 1;

  const params: ClientIndexParams = useMemo(() => ({
    view, bucket, owner, search: q ? normalizeQuery(q) : null, sort: requestedSort, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE, counts: false,
  }), [view, bucket, owner, q, requestedSort, page]);
  const baseKey = JSON.stringify({ ...params, offset: 0 });
  const list = useSalesResource(
    ready && !unassigned ? `client-index:${JSON.stringify(params)}` : null,
    (signal) => listClientIndex(params, signal),
    { keepPrevious: false },
  );
  const focused = Boolean(owner) || bucket === "month";
  const countsResource = useSalesResource(
    ready && list.data && !q && !focused && !unassigned ? "client-index:counts" : null,
    getClientIndexCounts,
    { freshMs: 60_000 },
  );
  const unassignedPage = Math.max(1, values.page ?? 1);
  const unassignedList = useSalesResource(
    unassigned && canAssign ? `clients:unassigned:${JSON.stringify({ q, page: unassignedPage })}` : null,
    (signal) => listAssignable({ owner: "unassigned", search: q || null, offset: (unassignedPage - 1) * ASSIGN_PAGE_SIZE }, signal),
  );
  const refetchAssignments = () => {
    probe.refetch();
    unassignedList.refetch();
    list.refetch();
    countsResource.refetch();
  };

  /* ---------- Bulk assign on כל הלקוחות (owners) ---------- */
  const [selected, setSelected] = useState<{ key: string; keys: Set<string> }>({ key: "", keys: new Set() });
  const selectionKey = `${baseKey}|${page}`;
  const selectedKeys = selected.key === selectionKey ? selected.keys : new Set<string>();
  const bulk = useBulkAssign(() => {
    setSelected({ key: "", keys: new Set() });
    refetchAssignments();
  });

  /* ---------- Phone "טען עוד" ---------- */
  const [extra, setExtra] = useState<Extra>({ key: baseKey, rows: [], loading: false, error: null });
  const extraRows = useMemo(() => (!pager && extra.key === baseKey ? extra.rows : []), [baseKey, extra.key, extra.rows, pager]);
  const handleLoadMore = useCallback(async () => {
    const key = baseKey;
    const offset = PAGE_SIZE + (extra.key === key ? extra.rows.length : 0);
    setExtra((prev) => ({ key, rows: prev.key === key ? prev.rows : [], loading: true, error: null }));
    try {
      const next = await listClientIndex({ ...params, offset, counts: false });
      setExtra((prev) => (prev.key === key ? { ...prev, rows: [...prev.rows, ...next.rows], loading: false } : prev));
    } catch (error) {
      setExtra((prev) => (prev.key === key ? { ...prev, loading: false, error: error instanceof SalesApiError ? error.message : "לא הצלחנו לטעון." } : prev));
    }
  }, [baseKey, extra.key, extra.rows.length, params]);

  /* ---------- Search field (debounced into ?q=) ---------- */
  const [text, setText] = useState(values.q ?? "");
  const lastCommitted = useRef(values.q ?? "");
  useEffect(() => {
    // Back/forward or a chip "ניקוי" changed ?q=: follow it.
    if ((values.q ?? "") !== lastCommitted.current) {
      lastCommitted.current = values.q ?? "";
      setText(values.q ?? "");
    }
  }, [values.q]);
  const commitSearch = useCallback((value: string) => {
    const trimmed = value.trim();
    lastCommitted.current = trimmed;
    // RP1: typing a search moves to every customer (own first); clearing keeps the current view. ממתינים לשיוך
    // searches within itself.
    const toAll = trimmed && !values.q && view !== "all" && !unassigned;
    set({ q: trimmed || null, ...(toAll ? { view: roleDefault === "all" ? null : "all", bucket: null } : {}) });
  }, [roleDefault, set, values.q, view, unassigned]);
  useEffect(() => {
    if (text.trim() === (values.q ?? "").trim()) return;
    const timer = setTimeout(() => commitSearch(text), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [commitSearch, text, values.q]);

  /* ---------- Owner chip name (manager links from the team page) ---------- */
  const data = list.data;
  const rowsAll = useMemo(() => {
    const rows = [...(data?.rows ?? []), ...extraRows];
    // Own customers first while searching (stable within the page).
    return q ? [...rows].sort((a, b) => Number(Boolean(b.is_mine)) - Number(Boolean(a.is_mine))) : rows;
  }, [data?.rows, extraRows, q]);
  const ownerNameFromRows = owner ? rowsAll.find((row) => row.owner_id === owner)?.owner_name ?? null : null;
  const owners = useSalesResource(owner && !ownerNameFromRows && data ? "client-index:owners" : null, (signal) => listDormant({ owner: "all", limit: 1 }, signal));
  const ownerName = ownerNameFromRows ?? owners.data?.owners?.find((item) => item.sales_user_id === owner)?.owner_name ?? null;

  /* ---------- Handlers ---------- */
  const handleViewChange = (next: ClientsPageView) => set({ view: next === roleDefault ? null : next, bucket: null, sort: null, ...(next === "unassigned" ? { owner: null } : {}) });
  const handleBucketChange = (next: DormantBucketChip | null) => set({ bucket: next });
  const handleSortChange = ({ key }: { key: string }) => {
    const next = SORT_BY_COLUMN[key];
    if (next) set({ sort: next === defaultSortFor(view) ? null : next });
  };
  const handleClearSearch = () => {
    setText("");
    commitSearch("");
  };
  const reportHrefFor = useCallback((row: ClientListRow) => overlay.href("report", { client: row.client_ref }), [overlay]);

  const columns = useMemo(() => clientColumns({
    isManager,
    canWrite: session.canWrite,
    capabilities: data?.capabilities ?? { lastContact: true, openJobs: true, invoiced12m: true },
    invoicedSortable: isManager || view !== "all",
    reportHref: reportHrefFor,
    hideOwner: view === "mine",
  }), [data?.capabilities, isManager, reportHrefFor, session.canWrite, view]);

  const chips: ActiveChip[] = [];
  if (owner) chips.push({ key: "owner", label: `מנהל לקוח: ${ownerName ?? "…"}`, onRemove: () => set({ owner: null }) });
  if (bucket === "month") chips.push({ key: "month", label: "בלי קשר החודש", onRemove: () => set({ bucket: null }) });

  const counts = countsResource.data ?? null;
  const total = data?.total ?? 0;
  // Focused list (manager drill-down owner=, or bucket=month): the view-chip counts and "N שלך" describe a
  // different set (the viewer's own customers, the >90-day buckets), so they are hidden and one muted line
  // counts exactly the rows shown, e.g. "אבי מזרחי · 3 בלי קשר החודש".
  const focusCount = data
    ? q ? `${formatCount(total)} תוצאות`
      : bucket === "month" ? `${formatCount(total)} בלי קשר החודש`
      : view === "dormant" ? `${formatCount(total)} לחידוש קשר`
      : total === 1 ? "לקוח אחד" : `${formatCount(total)} לקוחות`
    : null;
  const focusLine = focused && focusCount ? (owner ? `${ownerName ?? "…"} · ${focusCount}` : focusCount) : null;
  const unassignedCount = probe.data?.unassignedCount ?? null;
  const unassignedTotal = unassignedList.data?.total ?? null;
  const context = unassigned ? (
    <span className="tabular-nums">
      {q && unassignedTotal !== null ? `${formatCount(unassignedTotal)} תוצאות · ` : ""}
      {unassignedCount !== null ? `${formatCount(unassignedCount)} ${UNASSIGNED_LABEL}` : UNASSIGNED_LABEL} · אף נציג לא רואה אותם עד שישויכו
    </span>
  ) : focusLine ? <span className="tabular-nums">{focusLine}</span> : counts ? (
    <span className="tabular-nums">
      {formatCount(counts.mine)} שלך · {formatCount(counts.all ?? total)} בסך הכול
    </span>
  ) : null;

  const newClientLink = (name?: string) => newClientHref(name ?? null, overlay.currentPath);

  let empty = <EmptyState text="לא נמצאו לקוחות." />;
  if (q)
    empty = (
      <EmptyState
        text={`לא נמצא לקוח בשם '${q}'.`}
        action={session.canManageClients ? (
          <Button asChild variant="outline" className="h-11 lg:h-9">
            <Link href={newClientLink(q)} scroll={false}><Plus />לקוח חדש בשם &apos;{q}&apos;</Link>
          </Button>
        ) : null}
      />
    );
  else if (view === "mine")
    empty = <EmptyState text="אין לקוחות על שמך." action={<Button variant="outline" className="h-11 lg:h-9" onClick={() => handleViewChange("all")}>לכל הלקוחות</Button>} />;
  else if (bucket === "month")
    empty = <EmptyState text="כל הלקוחות בקשר החודש." />;
  else if (view === "dormant" && !owner)
    empty = <EmptyState text="כל הלקוחות שלך בקשר בשלושת החודשים האחרונים." />;

  let unassignedEmpty = <EmptyState text="כל הלקוחות משויכים לנציג." action={<Button variant="outline" className="h-11 lg:h-9" onClick={() => handleViewChange("all")}>לכל הלקוחות</Button>} />;
  if (q) unassignedEmpty = <EmptyState text={`אין לקוח ממתין לשיוך בשם '${q}'.`} />;

  const error = !ready && session.error ? session.error.message : list.error ? list.error.message : extra.key === baseKey && extra.error ? extra.error : null;
  const handleRetry = () => {
    if (!ready) session.reload();
    else if (list.error) list.refetch();
    else void handleLoadMore();
  };
  const refreshing = list.refreshing || (extra.key === baseKey && extra.loading);
  const loading = (!ready && session.loading) || list.loading;

  return (
    <AppPage className="space-y-3">
      {/* On phone the header is sr-only (0 height): no section gap above the search (lg:space-y-6 only). */}
      <div className="lg:space-y-6">
        <PageHeader
          title="לקוחות"
          context={context}
          actions={session.canManageClients ? [
            <Button key="new" asChild variant="outline" className="max-lg:hidden">
              <Link href={newClientLink(q || undefined)} scroll={false}><Plus />לקוח חדש</Link>
            </Button>,
          ] : []}
          exportSlot={unassigned && canAssign ? (
            <ExportButton<AssignableRow>
              filename={xlsxFilename("לקוחות ממתינים לשיוך", { search: q || null, to: new Date() })}
              details={{ title: "לקוחות ממתינים לשיוך", filters: q ? { "חיפוש": q } : undefined, source: "ספריית הלקוחות (BINA + האפליקציה)" }}
              total={unassignedTotal ?? undefined}
              fetchAll={(onProgress) => listAllAssignable({ owner: "unassigned", search: q || null }, onProgress)}
              columns={[
                { key: "customer", header: "לקוח", cell: (row) => row.name },
                { key: "code", header: "קוד", exportType: "id", cell: (row) => (row.code === null ? "" : String(row.code)) },
                { key: "source_rep", header: "נציג ב-BINA", cell: (row) => row.source_rep ?? "" },
                // Money in the money format (§3.7: "#,##0.00 ₪"), one SUBTOTAL row under it (R8).
                { key: "invoiced", header: "חשבוניות 12 ח׳ (₪)", exportType: "money", sum: true, value: (row) => row.invoiced_12m, cell: (row) => row.invoiced_12m ?? "" },
                { key: "last_activity", header: "פעילות אחרונה", exportType: "date", exportValue: (row) => row.last_activity_at, cell: (row) => row.last_activity_at ?? "" },
              ]}
            />
          ) : undefined}
          screen={{ screen: "salesClients", filters: { "תצוגה": pageView === "unassigned" ? UNASSIGNED_LABEL : CLIENT_VIEWS[pageView], ...(q ? { "חיפוש": q } : {}) }, counts: unassigned ? { unassigned: unassignedCount ?? 0 } : counts ? { mine: counts.mine, needsContact: counts.needs_contact } : {} }}
        />

        <div className="space-y-3">
          {/* Desktop (R11): search 280 and the view chips share one 44px toolbar row. */}
          <div className="space-y-3 lg:flex lg:items-center lg:gap-3 lg:space-y-0">
          <label className="relative block lg:w-[280px] lg:shrink-0">
            <span className="sr-only">חיפוש לפי שם, קוד או מנהל לקוח</span>
            <Search className="pointer-events-none absolute start-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <input
              type="search"
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") commitSearch(text);
                if (event.key === "Escape" && text) handleClearSearch();
              }}
              placeholder="חיפוש לפי שם, קוד או מנהל לקוח"
              enterKeyHint="search"
              autoComplete="off"
              className={cn(
                "h-12 w-full rounded-lg border border-input bg-background pe-12 ps-11 placeholder:text-muted-foreground lg:h-9 lg:text-[13px] [&::-webkit-search-cancel-button]:hidden",
                tokens.input, tokens.focusRing,
              )}
            />
            {text ? (
              <button type="button" onClick={handleClearSearch} aria-label="ניקוי החיפוש" className={cn("absolute end-1 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-accent lg:h-8 lg:w-8", tokens.focusRing)}>
                <X className="h-4 w-4" />
              </button>
            ) : null}
          </label>

          <div className="flex items-center justify-between gap-2">
            <ClientViewChips
              className="min-w-0 flex-1"
              view={pageView}
              onViewChange={handleViewChange}
              counts={focused ? null : counts}
              unassigned={canAssign ? { count: unassignedCount } : null}
            />
            {(unassigned ? unassignedList.refreshing : refreshing) ? <RefreshingHint className="shrink-0" /> : null}
          </div>
          </div>
          {/* bucket=month is its own filter (ActiveFilterChip), not one of the >90-day buckets: no sub-chips then. */}
          {view === "dormant" && !unassigned && bucket !== "month" ? (
            <DormantBucketChips
              bucket={bucket as DormantBucketChip | null}
              onBucketChange={handleBucketChange}
              counts={counts?.buckets ?? null}
            />
          ) : null}
          <ActiveFilterChips chips={chips} onClearAll={() => clear(["owner", "bucket"])} />
          {focusLine ? <p className={cn(tokens.meta, "tabular-nums lg:hidden")}>{focusLine}</p> : null}
        </div>
      </div>

      <div className="space-y-3">
        {unassigned ? (
          <UnassignedClientsTable
            page={unassignedList.data ?? undefined}
            pageNumber={unassignedPage}
            onPage={(next) => set({ page: next }, { resetKeys: [] })}
            loading={probePending || unassignedList.loading}
            refreshing={unassignedList.refreshing}
            error={unassignedList.error ? "לא הצלחנו לטעון את הלקוחות לשיוך." : probe.error ? "לא הצלחנו לבדוק את הלקוחות לשיוך." : null}
            onRetry={refetchAssignments}
            empty={unassignedEmpty}
            onAssigned={refetchAssignments}
          />
        ) : (
        <DataTable
          caption="לקוחות"
          columns={columns}
          rows={rowsAll}
          rowKey={(row) => row.client_ref}
          rowHref={clientHref}
          mobileRow={(row) => <ClientsMobileRow row={row} isManager={isManager} canWrite={session.canWrite} reportHref={reportHrefFor} />}
          sort={COLUMN_BY_SORT[data?.sort ?? sort]}
          onSortChange={handleSortChange}
          paging={pager
            ? { mode: "pager", page, pageSize: PAGE_SIZE, total, onPage: (next) => set({ page: next }, { resetKeys: [] }) }
            : { mode: "more", page: 1 + Math.ceil(extraRows.length / PAGE_SIZE), pageSize: PAGE_SIZE, total, onPage: () => void handleLoadMore() }}
          loading={loading}
          refreshing={refreshing}
          error={error}
          onRetry={handleRetry}
          empty={empty}
          selection={canAssign && view === "all" && pager ? {
            selected: selectedKeys,
            onChange: (keys) => setSelected({ key: selectionKey, keys }),
            actions: (
              <AssignAction
                count={selectedKeys.size}
                users={probe.data?.users ?? []}
                busy={bulk.busy}
                onAssign={(user) => void bulk.run(
                  rowsAll.filter((row) => selectedKeys.has(row.client_ref)).map((row) => ({ clientRef: row.client_ref, expectedOwner: row.owner_id })),
                  user,
                )}
              />
            ),
            label: (key) => {
              const row = rowsAll.find((item) => item.client_ref === key);
              return row ? { type: "customer", label: row.name } : null;
            },
          } : undefined}
        />
        )}
        {session.canManageClients && !unassigned ? (
          <Button asChild variant="outline" className="h-11 w-full lg:hidden">
            <Link href={newClientLink(q || undefined)} scroll={false}><Plus />לקוח חדש</Link>
          </Button>
        ) : null}
        {unassigned ? (
          <Footnote>השיוך נשמר בהיסטוריה. לקוח ששויך בינתיים על ידי מישהו אחר לא נדרס.</Footnote>
        ) : (
          <Footnote>&quot;קשר אחרון&quot; = הפעילות האחרונה שדווחה באפליקציה.</Footnote>
        )}
      </div>
    </AppPage>
  );
}
