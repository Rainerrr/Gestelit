"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { Section } from "@/components/kit/page/section";
import { ScopeSwitch } from "@/components/kit/page/scope-switch";
import { ActiveFilterChips } from "@/components/kit/page/active-filter-chips";
import { DataTable, type DataColumn } from "@/components/kit/data/data-table";
import { Dash, DueCell, Num } from "@/components/kit/data/cells";
import { StatusMark } from "@/components/kit/data/status-mark";
import { EmptyLine } from "@/components/kit/data/states";
import { ExportButton } from "@/components/kit/data/export-button";
import { useToast } from "@/components/kit/feedback/toast";
import { useAdminGuard } from "@/hooks/useAdminGuard";
import {
  checkStationActiveSessionAdminApi,
  clearStationTypeAdminApi,
  createStationAdminApi,
  deleteStationAdminApi,
  fetchStationsAdminApi,
  fetchStationTypesAdminApi,
  updateStationAdminApi,
} from "@/lib/api/admin-management";
import { completeMaintenanceApi, fetchMaintenanceStationsApi } from "@/lib/api/maintenance";
import type { StationWithStats } from "@/lib/data/admin-management";
import type { ServiceMaintenanceInfo, Station, StationChecklistItem, StationMaintenanceDetail } from "@/lib/types";
import { date, int, time } from "@/lib/format/display";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import { filterHebrew } from "@/lib/search/hebrew";
import { StationFormDialog } from "@/app/admin/manage/_components/station-form-dialog";
import { StationChecklistDialog } from "@/app/admin/manage/_components/station-checklist-dialog";
import { StationTypeManager } from "@/app/admin/manage/_components/station-type-manager";
import { GlobalStatusesManagement } from "@/app/admin/manage/_components/global-statuses-management";
import { CompleteMaintenanceDialog } from "@/app/admin/maintenance/_components/complete-maintenance-dialog";
import { ConfirmDialog, RowMenu, ToolbarSelect, useUrlParams } from "./floor-ui";
import { adminErrorText } from "./admin-errors";
import { stationTypeLabel } from "./station-labels";

/**
 * תחנות `/admin/stations` (admin spec §5.9): the station list (Hebrew types, target per hour, malfunction types,
 * next service) and the maintenance tab (`?view=maintenance`, from the old /admin/maintenance).
 * URL state: ?view · ?q · ?type · ?inactive=1 · ?edit=<id>|new · ?checklist=<id>.
 * No alphabet strip and no "פעיל" pills (kill list): only an inactive station is marked.
 */

type ServiceRow = ServiceMaintenanceInfo & { stationId: string; stationName: string; key: string };

/** The next service of a station: the earliest due date, "not done yet" services first. */
function nextService(detail: StationMaintenanceDetail | undefined): ServiceMaintenanceInfo | null {
  if (!detail || !detail.maintenance_enabled || !detail.services.length) return null;
  const neverDone = detail.services.find((service) => !service.last_serviced);
  if (neverDone) return neverDone;
  return [...detail.services].sort((a, b) => (a.next_service_date ?? "").localeCompare(b.next_service_date ?? ""))[0] ?? null;
}

function ServiceDue({ service }: { service: ServiceMaintenanceInfo | null }) {
  if (!service) return <Dash reason="אין מעקב טיפולים לתחנה" />;
  if (!service.last_serviced) return <StatusMark text="טרם בוצע" tone="due" title={`${service.name}: לא נרשם טיפול`} />;
  return <span title={service.name}><DueCell value={service.next_service_date} /></span>;
}

export function StationsScreen() {
  const { hasAccess } = useAdminGuard();
  const { toast } = useToast();
  const { get, set } = useUrlParams();
  const view = get("view") === "maintenance" ? "maintenance" : "stations";
  const q = get("q") ?? "";
  const typeFilter = get("type") ?? "";
  const showInactive = get("inactive") === "1";
  const editParam = get("edit");
  const checklistParam = get("checklist");

  const [stations, setStations] = useState<StationWithStats[]>([]);
  const [stationTypes, setStationTypes] = useState<string[]>([]);
  const [maintenance, setMaintenance] = useState<StationMaintenanceDetail[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [maintenanceError, setMaintenanceError] = useState(false);
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const [search, setSearch] = useState(q);
  const [typesOpen, setTypesOpen] = useState(false);
  const [statusesOpen, setStatusesOpen] = useState(false);
  const [deleting, setDeleting] = useState<{ station: Station; activeSession: boolean | null } | null>(null);
  const [deactivating, setDeactivating] = useState<Station | null>(null);
  const [busy, setBusy] = useState(false);
  const [completing, setCompleting] = useState<ServiceRow | null>(null);

  const load = useCallback(async (mode: "initial" | "refresh") => {
    if (mode === "initial") setLoading(true);
    else setRefreshing(true);
    setError(null);
    try {
      const [stationsResult, typesResult, maintenanceResult] = await Promise.all([
        fetchStationsAdminApi(),
        fetchStationTypesAdminApi().catch(() => ({ stationTypes: [] as string[] })),
        fetchMaintenanceStationsApi().then((r) => ({ ok: true as const, stations: r.stations })).catch(() => ({ ok: false as const, stations: [] as StationMaintenanceDetail[] })),
      ]);
      setStations(stationsResult.stations);
      setStationTypes(typesResult.stationTypes);
      setMaintenance(maintenanceResult.stations);
      setMaintenanceError(!maintenanceResult.ok);
      setLoadedAt(new Date());
    } catch {
      setError("לא הצלחנו לטעון את התחנות.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (hasAccess === true) void load("initial");
  }, [hasAccess, load]);

  // The search box writes ?q= after a short pause (R13).
  useEffect(() => {
    if (search === q) return;
    const timer = setTimeout(() => set({ q: search.trim() || null }), 250);
    return () => clearTimeout(timer);
  }, [search, q, set]);

  const maintenanceById = useMemo(() => new Map(maintenance.map((m) => [m.id, m])), [maintenance]);

  const rows = useMemo(() => {
    let list = stations.filter((row) => showInactive || row.station.is_active);
    if (typeFilter) list = list.filter((row) => (row.station.station_type || "other") === typeFilter);
    if (q.trim()) list = filterHebrew(list, q, (row) => `${row.station.name} ${row.station.code}`);
    return [...list].sort((a, b) => Number(b.station.is_active) - Number(a.station.is_active) || a.station.name.localeCompare(b.station.name, "he"));
  }, [stations, showInactive, typeFilter, q]);

  const serviceRows = useMemo<ServiceRow[]>(() => {
    const list: ServiceRow[] = [];
    for (const detail of maintenance) {
      if (!detail.maintenance_enabled) continue;
      for (const service of detail.services) list.push({ ...service, stationId: detail.id, stationName: detail.name, key: `${detail.id}:${service.id}` });
    }
    const rank = (row: ServiceRow) => (row.maintenance_status === "overdue" ? 0 : !row.last_serviced ? 1 : row.maintenance_status === "due_soon" ? 2 : 3);
    return list.sort((a, b) => rank(a) - rank(b) || (a.next_service_date ?? "").localeCompare(b.next_service_date ?? ""));
  }, [maintenance]);

  const overdue = serviceRows.filter((row) => row.maintenance_status === "overdue").length;
  const activeCount = stations.filter((row) => row.station.is_active).length;
  const inactiveCount = stations.length - activeCount;
  const typeOptions = useMemo(() => {
    const values = new Set(stations.map((row) => row.station.station_type || "other"));
    return Array.from(values).map((value) => ({ value, label: stationTypeLabel(value) })).sort((a, b) => a.label.localeCompare(b.label, "he"));
  }, [stations]);

  const editing = editParam && editParam !== "new" ? stations.find((row) => row.station.id === editParam)?.station ?? null : null;
  const checklistStation = checklistParam ? stations.find((row) => row.station.id === checklistParam)?.station ?? null : null;

  /* ---------- Actions ---------- */
  const handleCreate = async (payload: Partial<Station>) => {
    try {
      await createStationAdminApi({
        name: payload.name ?? "",
        code: payload.code ?? "",
        station_type: payload.station_type ?? "other",
        is_active: payload.is_active ?? true,
        station_reasons: payload.station_reasons,
        maintenance_enabled: payload.maintenance_enabled,
        maintenance_services: payload.maintenance_services,
        rated_units_per_hour: payload.rated_units_per_hour,
      });
      toast({ text: "התחנה נוספה" });
    } catch (err) {
      toast({ text: adminErrorText(err), tone: "danger" });
      throw err;
    }
  };

  const handleEdit = async (payload: Partial<Station>) => {
    if (!editing) return;
    try {
      await updateStationAdminApi(editing.id, {
        name: payload.name,
        code: payload.code,
        station_type: payload.station_type ?? "other",
        is_active: payload.is_active,
        station_reasons: payload.station_reasons,
        maintenance_enabled: payload.maintenance_enabled,
        maintenance_services: payload.maintenance_services,
        rated_units_per_hour: payload.rated_units_per_hour,
      });
    } catch (err) {
      toast({ text: adminErrorText(err), tone: "danger" });
      throw err;
    }
  };

  const handleChecklists = async (stationId: string, payload: { start_checklist: StationChecklistItem[]; end_checklist: StationChecklistItem[] }) => {
    try {
      await updateStationAdminApi(stationId, { start_checklist: payload.start_checklist ?? [], end_checklist: payload.end_checklist ?? [] });
    } catch (err) {
      toast({ text: adminErrorText(err), tone: "danger" });
      throw err;
    }
  };

  const setActive = async (station: Station, active: boolean) => {
    setBusy(true);
    try {
      await updateStationAdminApi(station.id, { is_active: active, station_type: station.station_type || "other" });
      toast({ text: active ? `${station.name} הופעלה` : `${station.name} הושבתה. העובדים לא יראו אותה.` });
      setDeactivating(null);
      await load("refresh");
    } catch (err) {
      toast({ text: adminErrorText(err), tone: "danger" });
    } finally {
      setBusy(false);
    }
  };

  const askDelete = async (station: Station) => {
    setDeleting({ station, activeSession: null });
    try {
      const { hasActiveSession } = await checkStationActiveSessionAdminApi(station.id);
      setDeleting((current) => (current?.station.id === station.id ? { station, activeSession: hasActiveSession } : current));
    } catch {
      setDeleting((current) => (current?.station.id === station.id ? { station, activeSession: false } : current));
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await deleteStationAdminApi(deleting.station.id);
      toast({ text: "התחנה נמחקה" });
      setDeleting(null);
      await load("refresh");
    } catch (err) {
      toast({ text: adminErrorText(err), tone: "danger" });
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteService = async (serviceId: string, completionDate: string, workerId?: string | null) => {
    if (!completing) return;
    try {
      await completeMaintenanceApi(completing.stationId, serviceId, completionDate, workerId);
      toast({ text: `${completing.name} סומן כבוצע` });
      setCompleting(null);
      await load("refresh");
    } catch (err) {
      toast({ text: adminErrorText(err, "השמירה נכשלה. נסו שוב."), tone: "danger" });
    }
  };

  /* ---------- Columns ---------- */
  const columns: DataColumn<StationWithStats>[] = [
    {
      key: "name",
      header: "תחנה",
      cell: (row) => (
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate">{row.station.name}</span>
          <bdi dir="ltr" className="num shrink-0 text-[12px] text-ink-3">{row.station.code}</bdi>
          {row.station.is_active ? null : <StatusMark text="מושבתת" tone="muted" />}
        </span>
      ),
      exportLabel: "תחנה",
      exportValue: (row) => row.station.name,
    },
    { key: "code", header: "קוד", noExport: false, hideBelow: "xl", width: 0, cell: () => null, exportType: "id", exportValue: (row) => row.station.code },
    { key: "type", header: "סוג", width: 112, cell: (row) => <span title={row.station.station_type}>{stationTypeLabel(row.station.station_type)}</span>, exportValue: (row) => stationTypeLabel(row.station.station_type) },
    {
      key: "rated",
      header: "יעד לשעה (יח׳)",
      numeric: true,
      width: 120,
      value: (row) => row.station.rated_units_per_hour ?? null,
      cell: (row) => <Num value={row.station.rated_units_per_hour} reason="לא הוגדר קצב לתחנה" />,
      exportType: "integer",
    },
    {
      key: "reasons",
      header: "סוגי תקלות",
      numeric: true,
      width: 96,
      hideBelow: "lg",
      value: (row) => (row.station.station_reasons ?? []).length,
      cell: (row) => <Num value={(row.station.station_reasons ?? []).length} />,
      exportType: "integer",
    },
    {
      key: "service",
      header: "טיפול הבא",
      width: 128,
      cell: (row) => <ServiceDue service={nextService(maintenanceById.get(row.station.id))} />,
      exportType: "date",
      exportValue: (row) => nextService(maintenanceById.get(row.station.id))?.next_service_date ?? null,
    },
    { key: "workers", header: "עובדים מורשים", numeric: true, width: 112, hideBelow: "xl", value: (row) => row.workerCount, cell: (row) => <Num value={row.workerCount} />, exportType: "integer" },
    {
      key: "menu",
      header: <span className="sr-only">פעולות</span>,
      width: 52,
      noExport: true,
      align: "end",
      cell: (row) => (
        <RowMenu
          items={[
            { label: "עריכה", onSelect: () => set({ edit: row.station.id }) },
            { label: "רשימות בדיקה", onSelect: () => set({ checklist: row.station.id }) },
            { label: "הדפסת פוסטר", href: `/admin/stations/posters?station=${encodeURIComponent(row.station.code)}` },
            row.station.is_active
              ? { label: "השבתה…", onSelect: () => setDeactivating(row.station) }
              : { label: "הפעלה מחדש", onSelect: () => void setActive(row.station, true) },
            { label: "מחיקה…", danger: true, onSelect: () => void askDelete(row.station) },
          ]}
        />
      ),
    },
  ];
  const tableColumns = columns.filter((column) => column.key !== "code");

  const serviceColumns: DataColumn<ServiceRow>[] = [
    { key: "station", header: "תחנה", width: "22%", cell: (row) => row.stationName },
    { key: "service", header: "טיפול", cell: (row) => row.name },
    { key: "last", header: "בוצע לאחרונה", width: 120, cell: (row) => (row.last_serviced ? <span className="num">{date(row.last_serviced)}</span> : <Dash reason="לא נרשם טיפול" />), exportType: "date", exportValue: (row) => row.last_serviced ?? null },
    { key: "interval", header: "כל (ימים)", numeric: true, width: 88, value: (row) => row.interval_days, cell: (row) => <Num value={row.interval_days} />, exportType: "integer" },
    { key: "next", header: "טיפול הבא", width: 128, cell: (row) => <ServiceDue service={row} />, exportType: "date", exportValue: (row) => row.next_service_date ?? null },
    {
      key: "action",
      header: <span className="sr-only">פעולה</span>,
      width: 120,
      noExport: true,
      align: "end",
      cell: (row) => (
        <Button type="button" size="sm" variant="outline" className="h-7 px-2.5 text-[12px]" data-row-stop onClick={() => setCompleting(row)}>סימון בוצע</Button>
      ),
    },
  ];

  if (hasAccess === false) return null;

  const firstActive = stations.find((row) => row.station.is_active)?.station;
  const filterLabels: Record<string, string> = {};
  if (q) filterLabels["חיפוש"] = q;
  if (typeFilter) filterLabels["סוג"] = stationTypeLabel(typeFilter);
  if (showInactive) filterLabels["תצוגה"] = "כולל מושבתות";

  const exportSlot = view === "stations" ? (
    <ExportButton
      filename={xlsxFilename("תחנות", { search: q })}
      columns={columns}
      rows={rows}
      disabled={loading}
      details={{ title: "תחנות", filters: filterLabels, source: "הגדרות התחנות במערכת", caveats: ["טיפול הבא: מוקדם מבין הטיפולים המוגדרים לתחנה."] }}
    />
  ) : (
    <ExportButton
      filename={xlsxFilename("טיפולי תחנות")}
      columns={serviceColumns}
      rows={serviceRows}
      disabled={loading}
      details={{ title: "טיפולי תחנות", source: "מעקב טיפולים בהגדרות התחנות" }}
    />
  );

  const chips = [
    ...(q ? [{ key: "q", label: `חיפוש: ${q}`, onRemove: () => { setSearch(""); set({ q: null }); } }] : []),
    ...(typeFilter ? [{ key: "type", label: `סוג: ${stationTypeLabel(typeFilter)}`, onRemove: () => set({ type: null }) }] : []),
  ];

  return (
    <AppPage variant="fluid" className="space-y-3 lg:space-y-2.5">
      <PageHeader
        title="תחנות"
        context={loading ? "טוען…" : (
          <span>
            {int(activeCount)} תחנות פעילות{inactiveCount ? ` · ${int(inactiveCount)} מושבתות` : ""}
            {view === "stations" && rows.length !== activeCount ? <> · <span className="num">מוצגות {int(rows.length)}</span></> : null}
            {loadedAt ? <> · <span className="num">עודכן {time(loadedAt)}</span></> : null}
          </span>
        )}
        primary={<Button type="button" onClick={() => set({ edit: "new" })}>תחנה חדשה</Button>}
        exportSlot={exportSlot}
        overflow={[
          { label: "הדפסת פוסטרים", href: "/admin/stations/posters" },
          { label: "סוגי תחנות", onSelect: () => setTypesOpen(true) },
          { label: "סטטוסים כלליים", onSelect: () => setStatusesOpen(true) },
        ]}
        tabs={{
          param: "view",
          ariaLabel: "תצוגה",
          tabs: [
            { id: "stations", label: "תחנות", count: loading ? null : activeCount },
            { id: "maintenance", label: overdue ? `טיפולים · ${int(overdue)} באיחור` : "טיפולים", count: null },
          ],
        }}
        screen={{
          screen: "stations",
          tab: view,
          filters: filterLabels,
          counts: { stations: activeCount, serviceOverdue: overdue, rows: view === "stations" ? rows.length : serviceRows.length },
        }}
      />

      {view === "stations" ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="search"
              aria-label="חיפוש תחנה"
              placeholder="חיפוש תחנה לפי שם או קוד"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="h-10 w-full sm:w-[280px] lg:h-8"
            />
            <ToolbarSelect ariaLabel="סוג תחנה" allLabel="כל הסוגים" value={typeFilter} options={typeOptions} onChange={(value) => set({ type: value || null })} />
            {inactiveCount ? (
              <ScopeSwitch
                size="sm"
                ariaLabel="תחנות מושבתות"
                options={[{ value: "active", label: "פעילות" }, { value: "all", label: "כולל מושבתות" }]}
                value={showInactive ? "all" : "active"}
                onChange={(value) => set({ inactive: value === "all" ? "1" : null })}
              />
            ) : null}
            <ActiveFilterChips chips={chips} onClearAll={() => { setSearch(""); set({ q: null, type: null }); }} />
          </div>
          {/* No section title: "תחנות" is already the h1 and the tab; the count is in the tab (R12). */}
          <div className="space-y-2">
            <DataTable
              density="compact"
              columns={tableColumns}
              rows={rows}
              rowKey={(row) => row.station.id}
              loading={loading}
              refreshing={refreshing}
              error={error}
              onRetry={() => void load("initial")}
              selectedKey={editParam ?? checklistParam}
              caption="תחנות"
              empty={<EmptyLine text={q || typeFilter ? "אין תחנות שמתאימות לסינון." : "עדיין לא הוגדרו תחנות."} action={q || typeFilter ? null : <button type="button" className="text-primary hover:underline" onClick={() => set({ edit: "new" })}>הוספת תחנה</button>} />}
              mobileRow={(row) => (
                <div className="min-w-0">
                  <div className="flex items-baseline justify-between gap-3 text-[15px]">
                    <span className="min-w-0 truncate">{row.station.name}{row.station.is_active ? "" : " · מושבתת"}</span>
                    <ServiceDue service={nextService(maintenanceById.get(row.station.id))} />
                  </div>
                  <div className="mt-0.5 truncate text-[13px] text-muted-foreground">
                    {[stationTypeLabel(row.station.station_type), row.station.code, row.station.rated_units_per_hour ? `${int(row.station.rated_units_per_hour)} לשעה` : null].filter(Boolean).join(" · ")}
                  </div>
                </div>
              )}
            />
          {maintenanceError ? <p className="text-[12px] text-ink-3">לא הצלחנו לטעון את מעקב הטיפולים, ולכן עמודת טיפול הבא ריקה.</p> : null}
          </div>
        </>
      ) : (
        <Section title="טיפולים" count={loading ? null : serviceRows.length} refreshing={refreshing} error={maintenanceError ? "לא הצלחנו לטעון את מעקב הטיפולים." : null} onRetry={() => void load("refresh")}>
          <DataTable
            density="compact"
            columns={serviceColumns}
            rows={serviceRows}
            rowKey={(row) => row.key}
            loading={loading}
            error={error}
            onRetry={() => void load("initial")}
            caption="טיפולי תחנות"
            empty={
              <EmptyLine
                text="אין עדיין מעקב טיפולים לאף תחנה."
                action={firstActive ? <Link href={`/admin/stations?edit=${firstActive.id}`} className="text-primary hover:underline">הגדרת טיפול לתחנה</Link> : null}
              />
            }
            mobileRow={(row) => (
              <div className="min-w-0">
                <div className="flex items-baseline justify-between gap-3 text-[15px]">
                  <span className="min-w-0 truncate">{row.stationName} · {row.name}</span>
                  <ServiceDue service={row} />
                </div>
                <div className="mt-0.5 flex items-center justify-between gap-3 text-[13px] text-muted-foreground">
                  <span className="truncate">{row.last_serviced ? `בוצע ${date(row.last_serviced)}` : "לא נרשם טיפול"} · כל {int(row.interval_days)} ימים</span>
                  <Button type="button" size="sm" variant="outline" className="h-9" onClick={() => setCompleting(row)}>סימון בוצע</Button>
                </div>
              </div>
            )}
          />
        </Section>
      )}

      <StationFormDialog
        key={editParam ?? "closed"}
        mode={editParam === "new" ? "create" : "edit"}
        station={editing}
        stationTypes={stationTypes}
        open={editParam === "new" || Boolean(editing)}
        onOpenChange={(next) => {
          if (!next) {
            set({ edit: null });
            void load("refresh");
          }
        }}
        onSubmit={editParam === "new" ? handleCreate : handleEdit}
      />
      {checklistStation ? (
        <StationChecklistDialog
          station={checklistStation}
          open
          onOpenChange={(next) => {
            if (!next) {
              set({ checklist: null });
              void load("refresh");
            }
          }}
          onSubmit={handleChecklists}
        />
      ) : null}

      <CompleteMaintenanceDialog
        open={Boolean(completing)}
        onOpenChange={(next) => !next && setCompleting(null)}
        service={completing}
        stationId={completing?.stationId ?? null}
        stationName={completing?.stationName ?? null}
        onConfirm={handleCompleteService}
      />

      <ConfirmDialog
        open={Boolean(deactivating)}
        onOpenChange={(next) => !next && setDeactivating(null)}
        title={`להשבית את ${deactivating?.name ?? ""}?`}
        description="העובדים לא יראו את התחנה בכניסה למשמרת. ההיסטוריה נשמרת, ואפשר להפעיל אותה שוב בכל רגע."
        confirmLabel="השבתה"
        busy={busy}
        onConfirm={async () => { if (deactivating) await setActive(deactivating, false); }}
      />
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(next) => !next && setDeleting(null)}
        title={`למחוק את ${deleting?.station.name ?? ""}?`}
        description={
          deleting?.activeSession === null
            ? "בודק אם יש משמרת פתוחה בתחנה…"
            : deleting?.activeSession
              ? "בתחנה יש משמרת פתוחה. אפשר למחוק אחרי שהיא נסגרת. בינתיים אפשר להשבית את התחנה."
              : "המחיקה סופית. משמרות קודמות שומרות את שם התחנה. אם רק לא משתמשים בה יותר, עדיף להשבית."
        }
        confirmLabel="מחיקה סופית"
        danger
        busy={busy || deleting?.activeSession !== false}
        onConfirm={handleDelete}
      />

      <Sheet open={typesOpen} onOpenChange={setTypesOpen}>
        <SheetContent side="left" dir="rtl" className="flex w-full flex-col gap-4 overflow-y-auto sm:max-w-[420px]">
          <SheetHeader className="text-start">
            <SheetTitle>סוגי תחנות</SheetTitle>
            <SheetDescription>סוג התחנה קובע איך היא מופיעה במסלולים ובסינון.</SheetDescription>
          </SheetHeader>
          <StationTypeManager
            stationTypes={stationTypes}
            onClear={async (type) => {
              try {
                await clearStationTypeAdminApi(type);
                if (typeFilter === type) set({ type: null });
                await load("refresh");
              } catch (err) {
                toast({ text: adminErrorText(err), tone: "danger" });
              }
            }}
          />
        </SheetContent>
      </Sheet>
      <Sheet open={statusesOpen} onOpenChange={setStatusesOpen}>
        <SheetContent side="left" dir="rtl" className="flex w-full flex-col gap-4 overflow-y-auto sm:max-w-[640px]">
          <SheetHeader className="text-start">
            <SheetTitle>סטטוסים כלליים</SheetTitle>
            <SheetDescription>הסטטוסים שהעובדים בוחרים בכל התחנות. סטטוס של תחנה אחת נערך בעריכת התחנה.</SheetDescription>
          </SheetHeader>
          {statusesOpen ? <GlobalStatusesManagement /> : null}
        </SheetContent>
      </Sheet>
    </AppPage>
  );
}
