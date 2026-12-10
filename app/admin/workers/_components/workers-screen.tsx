"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { ScopeSwitch } from "@/components/kit/page/scope-switch";
import { ActiveFilterChips } from "@/components/kit/page/active-filter-chips";
import { FigureStrip, type FigureItem } from "@/components/kit/data/figure-strip";
import { DataTable, type DataColumn } from "@/components/kit/data/data-table";
import { Dash, Duration, IdCell, Num } from "@/components/kit/data/cells";
import { StatusMark } from "@/components/kit/data/status-mark";
import { EmptyLine } from "@/components/kit/data/states";
import { ExportButton } from "@/components/kit/data/export-button";
import { useToast } from "@/components/kit/feedback/toast";
import { useAdminGuard } from "@/hooks/useAdminGuard";
import {
  assignWorkerStationAdminApi,
  clearDepartmentAdminApi,
  createWorkerAdminApi,
  deleteWorkerAdminApi,
  fetchActiveSessionsAdminApi,
  fetchDepartmentsAdminApi,
  fetchRecentSessionsAdminApi,
  fetchStationsAdminApi,
  fetchWorkerAssignmentsAdminApi,
  fetchWorkersAdminApi,
  removeWorkerStationAdminApi,
  updateWorkerAdminApi,
} from "@/lib/api/admin-management";
import type { WorkerWithStats } from "@/lib/data/admin-management";
import type { ActiveSession, CompletedSession } from "@/lib/data/admin-dashboard";
import type { Station, Worker } from "@/lib/types";
import { date, dateTime, int, relative, time } from "@/lib/format/display";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import { filterHebrew } from "@/lib/search/hebrew";
import { WorkerFormDialog } from "@/app/admin/manage/_components/worker-form-dialog";
import { WorkerPermissionsDialog } from "@/app/admin/manage/_components/worker-permissions-dialog";
import { DepartmentManager } from "@/app/admin/manage/_components/department-manager";
import { ConfirmDialog, RowMenu, ToolbarSelect, useUrlParams } from "@/app/admin/stations/_components/floor-ui";
import { adminErrorText } from "@/app/admin/stations/_components/admin-errors";

/**
 * עובדים `/admin/workers` (admin spec §5.10): the floor workers with the adoption columns (code, last report on the
 * floor, hours this week) and the figures that filter them. Edit, station permissions and deactivate sit in ⋯.
 * URL state: ?q · ?dept · ?filter=nocode|nodept|noreport|onshift · ?inactive=1 · ?edit=<id>|new · ?perm=<id>.
 * "Last report" and "hours this week" come from the floor sessions (closed in the last 30 days + open now).
 */

const LOOKBACK_DAYS = 30;
const SESSION_LIMIT = 1000;

type Activity = { last: string | null; lastForced?: boolean; onShift: boolean; weekMinutes: number };
type Row = WorkerWithStats & Activity;
type Filter = "nocode" | "nodept" | "noreport" | "onshift";
const FILTER_LABELS: Record<Filter, string> = {
  nocode: "בלי קוד",
  nodept: "בלי מחלקה",
  noreport: `בלי דיווח ב-${LOOKBACK_DAYS} יום`,
  onshift: "במשמרת עכשיו",
};
const isFilter = (value: string | null): value is Filter => value === "nocode" || value === "nodept" || value === "noreport" || value === "onshift";

/** Sunday 00:00 of this week (Israel weeks start on Sunday; the browser runs in Israel time). */
const weekStart = (now: Date) => {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - start.getDay());
  return start;
};

function buildActivity(closed: CompletedSession[], open: ActiveSession[], now: Date) {
  const week = weekStart(now).getTime();
  const map = new Map<string, Activity>();
  const get = (id: string) => {
    let entry = map.get(id);
    if (!entry) {
      entry = { last: null, onShift: false, weekMinutes: 0 };
      map.set(id, entry);
    }
    return entry;
  };
  for (const session of closed) {
    const entry = get(session.workerId);
    // A system force-close is not a report by the worker: their last sign of life is the last heartbeat / status
    // change, not the close time (9 of 11 showed "אתמול 21:23", the nightly force-close).
    const lastByWorker = session.forcedClosedAt ? session.lastSeenAt ?? session.lastStatusChangeAt ?? session.startedAt : session.endedAt;
    if (lastByWorker && (!entry.last || lastByWorker > entry.last)) {
      entry.last = lastByWorker;
      entry.lastForced = Boolean(session.forcedClosedAt);
    }
    if (new Date(session.endedAt).getTime() >= week) entry.weekMinutes += (session.durationSeconds ?? 0) / 60;
  }
  for (const session of open) {
    const entry = get(session.workerId);
    entry.onShift = true;
    entry.last = now.toISOString();
    const started = Math.max(new Date(session.startedAt).getTime(), week);
    entry.weekMinutes += Math.max(0, (now.getTime() - started) / 60_000);
  }
  return map;
}

export function WorkersScreen() {
  const { hasAccess } = useAdminGuard();
  const { toast } = useToast();
  const { get, set } = useUrlParams();
  const q = get("q") ?? "";
  const dept = get("dept") ?? "";
  const filterParam = get("filter");
  const filter: Filter | null = isFilter(filterParam) ? filterParam : null;
  const showInactive = get("inactive") === "1";
  const editParam = get("edit");
  const permParam = get("perm");

  const [workers, setWorkers] = useState<WorkerWithStats[]>([]);
  const [departments, setDepartments] = useState<string[]>([]);
  const [stations, setStations] = useState<Station[]>([]);
  const [activity, setActivity] = useState<Map<string, Activity> | null>(null);
  const [activityError, setActivityError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const [search, setSearch] = useState(q);
  const [departmentsOpen, setDepartmentsOpen] = useState(false);
  const [deactivating, setDeactivating] = useState<Worker | null>(null);
  const [deleting, setDeleting] = useState<Worker | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (mode: "initial" | "refresh") => {
    if (mode === "initial") setLoading(true);
    else setRefreshing(true);
    setError(null);
    const now = new Date();
    try {
      const [workersResult, departmentsResult, stationsResult, sessionsResult] = await Promise.all([
        fetchWorkersAdminApi(),
        fetchDepartmentsAdminApi().catch(() => ({ departments: [] as string[] })),
        fetchStationsAdminApi().catch(() => ({ stations: [] })),
        Promise.all([
          fetchRecentSessionsAdminApi({ since: new Date(now.getTime() - LOOKBACK_DAYS * 86_400_000), limit: SESSION_LIMIT }),
          fetchActiveSessionsAdminApi(),
        ])
          .then(([closed, open]) => ({ ok: true as const, closed: closed.sessions, open: open.sessions }))
          .catch(() => ({ ok: false as const, closed: [] as CompletedSession[], open: [] as ActiveSession[] })),
      ]);
      setWorkers(workersResult.workers);
      setDepartments(departmentsResult.departments);
      setStations(stationsResult.stations.map((row) => row.station));
      setActivityError(!sessionsResult.ok);
      setActivity(sessionsResult.ok ? buildActivity(sessionsResult.closed, sessionsResult.open, now) : null);
      setLoadedAt(now);
    } catch {
      setError("לא הצלחנו לטעון את העובדים.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (hasAccess === true) void load("initial");
  }, [hasAccess, load]);

  useEffect(() => {
    if (search === q) return;
    const timer = setTimeout(() => set({ q: search.trim() || null }), 250);
    return () => clearTimeout(timer);
  }, [search, q, set]);

  const allRows = useMemo<Row[]>(
    () => workers.map((row) => ({ ...row, ...(activity?.get(row.worker.id) ?? { last: null, onShift: false, weekMinutes: 0 }) })),
    [workers, activity],
  );
  const active = useMemo(() => allRows.filter((row) => row.worker.is_active), [allRows]);
  const counts = useMemo(() => ({
    nocode: active.filter((row) => !row.worker.worker_code?.trim()).length,
    nodept: active.filter((row) => !row.worker.department?.trim()).length,
    noreport: activity ? active.filter((row) => !row.last).length : 0,
    onshift: active.filter((row) => row.onShift).length,
  }), [active, activity]);

  const rows = useMemo(() => {
    let list = showInactive ? allRows : active;
    if (dept) list = list.filter((row) => (row.worker.department ?? "") === dept);
    if (filter === "nocode") list = list.filter((row) => !row.worker.worker_code?.trim());
    if (filter === "nodept") list = list.filter((row) => !row.worker.department?.trim());
    if (filter === "noreport") list = list.filter((row) => !row.last);
    if (filter === "onshift") list = list.filter((row) => row.onShift);
    if (q.trim()) list = filterHebrew(list, q, (row) => `${row.worker.full_name} ${row.worker.worker_code}`);
    return [...list].sort((a, b) => Number(b.worker.is_active) - Number(a.worker.is_active) || a.worker.full_name.localeCompare(b.worker.full_name, "he"));
  }, [allRows, active, showInactive, dept, filter, q]);

  const editing = editParam && editParam !== "new" ? workers.find((row) => row.worker.id === editParam)?.worker ?? null : null;
  const permWorker = permParam ? workers.find((row) => row.worker.id === permParam)?.worker ?? null : null;

  /* ---------- Actions ---------- */
  const handleCreate = async (payload: Partial<Worker>) => {
    try {
      await createWorkerAdminApi({
        worker_code: payload.worker_code ?? "",
        full_name: payload.full_name ?? "",
        role: payload.role ?? "worker",
        department: payload.department ?? null,
        is_active: payload.is_active ?? true,
      });
      toast({ text: "העובד נוסף" });
    } catch (err) {
      toast({ text: adminErrorText(err), tone: "danger" });
      throw err;
    }
  };

  const handleEdit = async (payload: Partial<Worker>) => {
    if (!editing) return;
    try {
      await updateWorkerAdminApi(editing.id, {
        worker_code: payload.worker_code,
        full_name: payload.full_name,
        role: payload.role,
        department: payload.department ?? null,
        is_active: payload.is_active,
      });
    } catch (err) {
      toast({ text: adminErrorText(err), tone: "danger" });
      throw err;
    }
  };

  const setWorkerActive = async (worker: Worker, next: boolean) => {
    setBusy(true);
    try {
      await updateWorkerAdminApi(worker.id, { is_active: next });
      toast({ text: next ? `${worker.full_name} הופעל` : `${worker.full_name} הושבת. הקוד שלו לא ייכנס למשמרת.` });
      setDeactivating(null);
      await load("refresh");
    } catch (err) {
      toast({ text: adminErrorText(err), tone: "danger" });
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await deleteWorkerAdminApi(deleting.id);
      toast({ text: "העובד נמחק" });
      setDeleting(null);
      await load("refresh");
    } catch (err) {
      toast({ text: adminErrorText(err), tone: "danger" });
    } finally {
      setBusy(false);
    }
  };

  const fetchAssignments = useCallback(async (workerId: string) => (await fetchWorkerAssignmentsAdminApi(workerId)).stations, []);

  /* ---------- Columns ---------- */
  const columns: DataColumn<Row>[] = [
    {
      key: "name",
      header: "עובד",
      cell: (row) => (
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate">{row.worker.full_name}</span>
          {row.worker.is_active ? null : <StatusMark text="מושבת" tone="muted" />}
        </span>
      ),
      exportValue: (row) => row.worker.full_name,
    },
    {
      key: "code",
      header: "קוד",
      width: 88,
      cell: (row) => (row.worker.worker_code?.trim() ? <IdCell value={row.worker.worker_code} /> : <StatusMark text="חסר קוד" tone="due" />),
      exportType: "id",
      exportValue: (row) => row.worker.worker_code?.trim() || null,
    },
    { key: "dept", header: "מחלקה", width: "16%", hideBelow: "lg", cell: (row) => row.worker.department || <Dash reason="לא הוגדרה מחלקה" />, exportValue: (row) => row.worker.department || null },
    { key: "stations", header: "תחנות מורשות", numeric: true, width: 112, hideBelow: "lg", value: (row) => row.stationCount, cell: (row) => <Num value={row.stationCount} />, exportType: "integer" },
    {
      key: "last",
      header: "דיווח אחרון",
      width: 132,
      cell: (row) => {
        if (activityError) return <Dash reason="לא הצלחנו לטעון את המשמרות" />;
        if (row.onShift) return <StatusMark text="במשמרת" tone="neutral" />;
        if (!row.last) return <span className="text-[12px] text-ink-3">אין ב-{LOOKBACK_DAYS} יום</span>;
        return (
          <time dateTime={row.last} title={row.lastForced ? `${dateTime(row.last)} · המשמרת נסגרה אוטומטית; מוצג הסימן האחרון מהעובד, לא שעת הסגירה` : date(row.last)} className="num">
            {relative(row.last)}
          </time>
        );
      },
      exportType: "datetime",
      exportValue: (row) => (row.last ? new Date(row.last) : null),
    },
    {
      key: "week",
      header: "שעות השבוע (ש:ד)",
      numeric: true,
      width: 128,
      value: (row) => (activityError ? null : Math.round(row.weekMinutes)),
      sum: true,
      formatTotal: (total) => <Duration minutes={total} />,
      cell: (row) => (activityError ? <Dash reason="לא הצלחנו לטעון את המשמרות" /> : row.weekMinutes > 0 ? <Duration minutes={Math.round(row.weekMinutes)} /> : <span className="text-ink-3">—</span>),
      exportLabel: "שעות השבוע",
      exportType: "hours",
      // No shift this week reads "—" on screen, so the cell is blank in Excel too (never 0).
      exportValue: (row) => (activityError || !(row.weekMinutes > 0) ? null : Math.round((row.weekMinutes / 60) * 100) / 100),
    },
    {
      key: "menu",
      header: <span className="sr-only">פעולות</span>,
      width: 52,
      noExport: true,
      align: "end",
      cell: (row) => (
        <RowMenu
          items={[
            { label: "הרשאות לתחנות", onSelect: () => set({ perm: row.worker.id }) },
            { label: "עריכה", onSelect: () => set({ edit: row.worker.id }) },
            row.worker.is_active
              ? { label: "השבתה…", onSelect: () => setDeactivating(row.worker) }
              : { label: "הפעלה מחדש", onSelect: () => void setWorkerActive(row.worker, true) },
            { label: "מחיקה…", danger: true, onSelect: () => setDeleting(row.worker) },
          ]}
        />
      ),
    },
  ];

  if (hasAccess === false) return null;

  const filterHref = (next: Filter) => {
    const params = new URLSearchParams();
    if (filter !== next) params.set("filter", next);
    if (q) params.set("q", q);
    if (dept) params.set("dept", dept);
    const query = params.toString();
    return query ? `/admin/workers?${query}` : "/admin/workers";
  };
  const figures: FigureItem[] = [
    { key: "nocode", label: "בלי קוד", value: loading ? "—" : int(counts.nocode), tone: counts.nocode ? "due" : "neutral", href: filterHref("nocode"), active: filter === "nocode" },
    { key: "nodept", label: "בלי מחלקה", value: loading ? "—" : int(counts.nodept), href: filterHref("nodept"), active: filter === "nodept" },
    { key: "noreport", label: `בלי דיווח ב-${LOOKBACK_DAYS} יום`, value: loading || activityError ? "—" : int(counts.noreport), href: filterHref("noreport"), active: filter === "noreport", title: "עובדים פעילים שלא פתחו משמרת ברצפה" },
    { key: "onshift", label: "במשמרת עכשיו", value: loading || activityError ? "—" : int(counts.onshift), href: filterHref("onshift"), active: filter === "onshift" },
  ];

  const filterLabels: Record<string, string> = {};
  if (q) filterLabels["חיפוש"] = q;
  if (dept) filterLabels["מחלקה"] = dept;
  if (filter) filterLabels["סינון"] = FILTER_LABELS[filter];
  if (showInactive) filterLabels["תצוגה"] = "כולל מושבתים";

  const chips = [
    ...(q ? [{ key: "q", label: `חיפוש: ${q}`, onRemove: () => { setSearch(""); set({ q: null }); } }] : []),
    ...(dept ? [{ key: "dept", label: `מחלקה: ${dept}`, onRemove: () => set({ dept: null }) }] : []),
    ...(filter ? [{ key: "filter", label: FILTER_LABELS[filter], onRemove: () => set({ filter: null }) }] : []),
  ];
  const withCode = active.length - counts.nocode;
  const inactiveCount = allRows.length - active.length;

  return (
    // lg gaps of 8: with the sticky hours total, the whole crew (11 rows) fits 1093×700 (R11).
    <AppPage variant="fluid" className="space-y-3 lg:space-y-2">
      <PageHeader
        title="עובדים"
        context={loading ? "טוען…" : (
          <span>
            {int(active.length)} עובדים · {int(withCode)} עם קוד
            {rows.length !== active.length ? <> · <span className="num">מוצגים {int(rows.length)}</span></> : null}
            {loadedAt ? <> · <span className="num">עודכן {time(loadedAt)}</span></> : null}
          </span>
        )}
        primary={<Button type="button" onClick={() => set({ edit: "new" })}>עובד חדש</Button>}
        exportSlot={
          <ExportButton
            filename={xlsxFilename("עובדים", { search: q })}
            columns={columns}
            rows={rows}
            disabled={loading}
            details={{
              title: "עובדים",
              filters: filterLabels,
              source: "רשימת העובדים; דיווח אחרון ושעות מהמשמרות ברצפה",
              caveats: [`דיווח אחרון: משמרות שנסגרו ב-${LOOKBACK_DAYS} הימים האחרונים או פתוחות עכשיו.`, "שעות השבוע: זמן המשמרות מיום ראשון, לא שעות הנוכחות."],
            }}
          />
        }
        overflow={[{ label: "מחלקות", onSelect: () => setDepartmentsOpen(true) }]}
        screen={{
          screen: "workers",
          filters: filterLabels,
          counts: { workers: active.length, noCode: counts.nocode, noDepartment: counts.nodept, noReport: counts.noreport, onShift: counts.onshift, rows: rows.length },
        }}
      />

      <FigureStrip items={figures} loading={loading} ariaLabel="עובדים במספרים" />

      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          aria-label="חיפוש עובד"
          placeholder="חיפוש עובד לפי שם או קוד"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="h-10 w-full sm:w-[280px] lg:h-8"
        />
        <ToolbarSelect ariaLabel="מחלקה" allLabel="כל המחלקות" value={dept} options={departments.map((d) => ({ value: d, label: d }))} onChange={(value) => set({ dept: value || null })} />
        {inactiveCount ? (
          <ScopeSwitch
            size="sm"
            ariaLabel="עובדים מושבתים"
            options={[{ value: "active", label: "פעילים" }, { value: "all", label: "כולל מושבתים" }]}
            value={showInactive ? "all" : "active"}
            onChange={(value) => set({ inactive: value === "all" ? "1" : null })}
          />
        ) : null}
        <ActiveFilterChips chips={chips} onClearAll={() => { setSearch(""); set({ q: null, dept: null, filter: null }); }} />
      </div>

      {/* No section title: it would repeat the h1; the count sits in the context line (R12). */}
      <div className="space-y-2">
        <DataTable
          density="compact"
          columns={columns}
          rows={rows}
          rowKey={(row) => row.worker.id}
          loading={loading}
          refreshing={refreshing}
          error={error}
          onRetry={() => void load("initial")}
          totals={rows.length > 1}
          selectedKey={editParam ?? permParam}
          caption="עובדים"
          screenContext={{ kind: "workers", params: { filter, dept: dept || null, q: q || null } }}
          empty={<EmptyLine text={q || dept || filter ? "אין עובדים שמתאימים לסינון." : "עדיין לא הוגדרו עובדים."} action={q || dept || filter ? null : <button type="button" className="text-primary hover:underline" onClick={() => set({ edit: "new" })}>הוספת עובד</button>} />}
          mobileRow={(row) => (
            <div className="min-w-0">
              <div className="flex items-baseline justify-between gap-3 text-[15px]">
                <span className="min-w-0 truncate">{row.worker.full_name}{row.worker.is_active ? "" : " · מושבת"}</span>
                {row.weekMinutes > 0 ? (
                  <span className="shrink-0 whitespace-nowrap">
                    <Duration minutes={Math.round(row.weekMinutes)} /> <span className="text-[12px] text-muted-foreground">ש׳ השבוע</span>
                  </span>
                ) : null}
              </div>
              <div className="mt-0.5 truncate text-[13px] text-muted-foreground">
                {[row.worker.worker_code || "חסר קוד", row.worker.department, row.onShift ? "במשמרת" : row.last ? relative(row.last) : `אין דיווח ב-${LOOKBACK_DAYS} יום`].filter(Boolean).join(" · ")}
              </div>
            </div>
          )}
        />
        {activityError ? <p className="text-[12px] text-ink-3">לא הצלחנו לטעון את המשמרות, ולכן דיווח אחרון ושעות השבוע ריקים.</p> : null}
      </div>

      <WorkerFormDialog
        key={editParam ?? "closed"}
        mode={editParam === "new" ? "create" : "edit"}
        worker={editing}
        departments={departments}
        open={editParam === "new" || Boolean(editing)}
        onOpenChange={(next) => {
          if (!next) {
            set({ edit: null });
            void load("refresh");
          }
        }}
        onSubmit={editParam === "new" ? handleCreate : handleEdit}
      />
      {permWorker ? (
        <WorkerPermissionsDialog
          worker={permWorker}
          stations={stations}
          open
          onOpenChange={(next) => !next && set({ perm: null })}
          onFetchAssignments={fetchAssignments}
          onAssign={async (workerId, stationId) => {
            await assignWorkerStationAdminApi(workerId, stationId);
          }}
          onRemove={async (workerId, stationId) => {
            await removeWorkerStationAdminApi(workerId, stationId);
          }}
          onRefresh={() => load("refresh")}
        />
      ) : null}

      <ConfirmDialog
        open={Boolean(deactivating)}
        onOpenChange={(next) => !next && setDeactivating(null)}
        title={`להשבית את ${deactivating?.full_name ?? ""}?`}
        description="העובד לא יוכל להיכנס למשמרת עם הקוד שלו. ההיסטוריה והנוכחות נשמרות, ואפשר להפעיל אותו שוב."
        confirmLabel="השבתה"
        busy={busy}
        onConfirm={async () => { if (deactivating) await setWorkerActive(deactivating, false); }}
      />
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(next) => !next && setDeleting(null)}
        title={`למחוק את ${deleting?.full_name ?? ""}?`}
        description="המחיקה סופית. עובד עם משמרת פתוחה, נוכחות או שכר לא נמחק. אם הוא פשוט עזב, עדיף להשבית."
        confirmLabel="מחיקה סופית"
        danger
        busy={busy}
        onConfirm={handleDelete}
      />

      <Sheet open={departmentsOpen} onOpenChange={setDepartmentsOpen}>
        <SheetContent side="left" dir="rtl" className="flex w-full flex-col gap-4 overflow-y-auto sm:max-w-[420px]">
          <SheetHeader className="text-start">
            <SheetTitle>מחלקות</SheetTitle>
            <SheetDescription>הסרת מחלקה משאירה את העובדים שלה בלי מחלקה.</SheetDescription>
          </SheetHeader>
          <DepartmentManager
            departments={departments}
            onClear={async (department) => {
              try {
                await clearDepartmentAdminApi(department);
                if (dept === department) set({ dept: null });
                await load("refresh");
              } catch (err) {
                toast({ text: adminErrorText(err), tone: "danger" });
              }
            }}
          />
        </SheetContent>
      </Sheet>
    </AppPage>
  );
}
