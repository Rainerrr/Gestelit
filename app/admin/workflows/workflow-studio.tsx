"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { fetchBinaWorkOrderDetailApi } from "@/lib/api/bina";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { PageTabs } from "@/components/kit/page/page-tabs";
import { Section } from "@/components/kit/page/section";
import { DataTable, type DataColumn } from "@/components/kit/data/data-table";
import { Num } from "@/components/kit/data/cells";
import { StatusMark } from "@/components/kit/data/status-mark";
import { EmptyLine, InlineError, SkeletonRows } from "@/components/kit/data/states";
import { ExportButton } from "@/components/kit/data/export-button";
import { useToast } from "@/components/kit/feedback/toast";
import { usePortal } from "@/contexts/PortalContext";
import { useAdminGuard } from "@/hooks/useAdminGuard";
import {
  PipelineFlowEditor,
  type PipelineStation,
} from "@/components/admin/pipeline-flow-editor";
import {
  deletePipelinePresetAdminApi,
  fetchPipelinePresetsAdminApi,
  fetchAvailableStationsForPresetAdminApi,
} from "@/lib/api/admin-management";
import type { LiveJobProgress, PipelinePresetWithSteps, Station } from "@/lib/types";
import { int } from "@/lib/format/display";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import { filterHebrew } from "@/lib/search/hebrew";
import { WorkflowAgentRuns } from "@/components/admin/workflow-agent-runs";
import { ConfirmDialog, RowMenu, useUrlParams } from "@/app/admin/stations/_components/floor-ui";
import { adminErrorText } from "@/app/admin/stations/_components/admin-errors";
import { JobCreationWizard } from "../manage/_components/job-creation-wizard";

/**
 * מסלולים `/admin/workflows` (admin spec §5.8): the one place to edit station routes (the old ניהול › תבניות
 * תהליך tab is merged in here). ≥1280: library (280) | editor side by side; below: [ספרייה] [עורך] tabs (`?pane=`).
 * URL state: ?preset=<id>|new · ?tab=library (editor is the default; old ?pane= still read) · ?q · ?binaId (coming from a PKA release).
 * "הוספת עבודה ידנית" is an admin-only ⋯ item with a confirm. Agents live in a collapsed "סוכנים (ניסיוני)" section.
 */

const serialize = (name: string, steps: PipelineStation[], flags: Record<string, boolean>) =>
  JSON.stringify([name, steps.map((s) => [s.id, !!flags[s.id], s.agent_config ?? null])]);

/** ≥1280: library and editor side by side (spec §5.8); null before hydration. */
const wideQuery = "(min-width: 1280px)";
const subscribeWide = (listener: () => void) => {
  const media = window.matchMedia(wideQuery);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
};
const useIsWide = () => useSyncExternalStore(subscribeWide, () => window.matchMedia(wideQuery).matches, () => null);

const orderedSteps = (preset: PipelinePresetWithSteps) => [...preset.steps].sort((a, b) => a.position - b.position);

/**
 * Open jobs per route (spec §5.8 "used by"): read from the floor overview (GET, the same feed as עבודות), counting
 * each open job once per route its items were built from. null = not loaded (the column shows "—").
 */
async function fetchRouteUsage(): Promise<Map<string, Set<string>> | null> {
  try {
    const response = await fetch("/api/admin/dashboard/overview", { credentials: "include", cache: "no-store" });
    if (!response.ok) return null;
    const payload = (await response.json()) as { jobs?: LiveJobProgress[] };
    const usage = new Map<string, Set<string>>();
    for (const progress of payload.jobs ?? []) {
      if (progress.job.is_test) continue;
      for (const assignment of progress.jobItems ?? []) {
        const presetId = assignment.jobItem?.pipeline_preset_id;
        if (!presetId) continue;
        const jobs = usage.get(presetId) ?? new Set<string>();
        jobs.add(progress.job.job_number ?? progress.job.id);
        usage.set(presetId, jobs);
      }
    }
    return usage;
  } catch {
    return null;
  }
}

export const WorkflowStudio = ({ binaId }: { binaId?: string }) => {
  const router = useRouter();
  const { hasAccess } = useAdminGuard();
  const { user } = usePortal();
  const isAdmin = user?.portal_role === "admin";
  const { toast } = useToast();
  const { get, set } = useUrlParams();
  const isWide = useIsWide();
  const presetParam = get("preset");
  // ?tab=library|editor (R13); the old ?pane= still works. Below 1280 the editor opens by default (§5.8: editor above the fold).
  const pane = (get("tab") ?? get("pane")) === "library" ? "library" : "editor";
  const q = get("q") ?? "";

  const [sourceOrder, setSourceOrder] = useState<Record<string, unknown> | null>(null);
  const [sourceError, setSourceError] = useState(false);
  const [presets, setPresets] = useState<PipelinePresetWithSteps[]>([]);
  const [catalog, setCatalog] = useState<Station[]>([]);
  const [usage, setUsage] = useState<Map<string, Set<string>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [steps, setSteps] = useState<PipelineStation[]>([]);
  const [flags, setFlags] = useState<Record<string, boolean>>({});
  const [baseline, setBaseline] = useState(serialize("", [], {}));
  const [search, setSearch] = useState(q);
  const [pendingSelection, setPendingSelection] = useState<PipelinePresetWithSteps | "new" | null>(null);
  const [jobConfirm, setJobConfirm] = useState(false);
  const [jobOpen, setJobOpen] = useState(false);
  const [deleting, setDeleting] = useState<PipelinePresetWithSteps | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = baseline !== serialize(name, steps, flags);

  // The PKA flow returns to the release screen (P2a) with the chosen route.
  const returnToOrder = (presetId?: string) =>
    router.push(`/admin/release?${new URLSearchParams({ binaId: binaId!, ...(presetId ? { preset: presetId } : {}) })}`);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const [p, s, u] = await Promise.all([fetchPipelinePresetsAdminApi(), fetchAvailableStationsForPresetAdminApi(), fetchRouteUsage()]);
      setPresets([...p.presets].sort((a, b) => a.name.localeCompare(b.name, "he")));
      setCatalog(s.stations);
      setUsage(u);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (hasAccess) void load();
  }, [hasAccess, load]);

  useEffect(() => {
    if (!hasAccess || !binaId) return;
    let cancelled = false;
    void fetchBinaWorkOrderDetailApi(binaId)
      .then((result) => {
        if (!cancelled) setSourceOrder((result as { order: Record<string, unknown> }).order);
      })
      .catch(() => {
        if (!cancelled) setSourceError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [hasAccess, binaId]);

  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  useEffect(() => {
    if (search === q) return;
    const timer = setTimeout(() => set({ q: search.trim() || null }), 250);
    return () => clearTimeout(timer);
  }, [search, q, set]);

  const applySelection = useCallback((preset: PipelinePresetWithSteps | "new") => {
    const nextSteps = preset === "new"
      ? []
      : orderedSteps(preset).filter((s) => s.station).map((s, i) => ({ id: s.station_id, station: s.station!, position: i + 1, agent_config: s.agent_config }));
    const nextFlags = preset === "new"
      ? {}
      : Object.fromEntries(preset.steps.filter((s) => s.requires_first_product_approval).map((s) => [s.station_id, true]));
    const nextName = preset === "new" ? "" : preset.name;
    setSelectedId(preset === "new" ? null : preset.id);
    setName(nextName);
    setSteps(nextSteps);
    setFlags(nextFlags);
    setBaseline(serialize(nextName, nextSteps, nextFlags));
    setPendingSelection(null);
    setError(null);
  }, []);

  // The URL is the source of the selection (?preset=): apply it once the library is loaded and when it changes.
  const appliedRef = useRef<string | null>(null);
  useEffect(() => {
    if (loading || loadError) return;
    if (!presetParam) {
      // Open the first route so the editor is never empty above the fold (§5.8 acceptance), unless the library tab is open.
      if (isWide !== null && (isWide || pane === "editor") && presets[0] && appliedRef.current === null) set({ preset: presets[0].id });
      return;
    }
    if (appliedRef.current === presetParam) return;
    const target = presetParam === "new" ? "new" : presets.find((p) => p.id === presetParam);
    if (!target) return;
    appliedRef.current = presetParam;
    applySelection(target);
  }, [loading, loadError, presetParam, presets, isWide, pane, applySelection, set]);

  const choose = (preset: PipelinePresetWithSteps | "new") => {
    if (dirty) {
      setPendingSelection(preset);
      return;
    }
    set({ preset: preset === "new" ? "new" : preset.id, tab: null, pane: null });
  };

  const handleSave = async (continueToOrder = false) => {
    if (!name.trim() || !steps.length || steps.some((s) => !s.station.is_active)) {
      setError("יש להזין שם ולבחור לפחות תחנה פעילה אחת. החליפו תחנות לא פעילות לפני שמירה.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const ids = steps.map((s) => s.id);
      const selectedFlags = Object.fromEntries(ids.filter((id) => flags[id]).map((id) => [id, true]));
      const response = await fetch("/api/admin/workflows", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: selectedId,
          name: name.trim(),
          station_ids: ids,
          flags: selectedFlags,
          agents: Object.fromEntries(steps.filter((s) => s.agent_config).map((s) => [s.id, s.agent_config])),
        }),
      });
      if (!response.ok) throw new Error("SAVE_FAILED");
      const { preset } = (await response.json()) as { preset: PipelinePresetWithSteps };
      setSelectedId(preset.id);
      setPresets((current) => [...current.filter((p) => p.id !== preset.id), preset].sort((a, b) => a.name.localeCompare(b.name, "he")));
      setName(name.trim());
      setBaseline(serialize(name.trim(), steps, flags));
      appliedRef.current = preset.id;
      set({ preset: preset.id });
      toast({ text: "המסלול נשמר. הוא זמין בבחירת מסלול לפק״ע." });
      if (continueToOrder && binaId) returnToOrder(preset.id);
    } catch {
      setError("לא ניתן לשמור את המסלול. השינויים נשארו במסך; בדקו את ההגדרות ונסו שוב.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await deletePipelinePresetAdminApi(deleting.id);
      toast({ text: `המסלול "${deleting.name}" נמחק` });
      setPresets((current) => current.filter((p) => p.id !== deleting.id));
      if (selectedId === deleting.id) {
        appliedRef.current = "new";
        applySelection("new");
        set({ preset: "new" });
      }
      setDeleting(null);
    } catch (err) {
      toast({ text: adminErrorText(err, "המחיקה נכשלה. נסו שוב."), tone: "danger" });
    } finally {
      setBusy(false);
    }
  };

  const visible = useMemo(
    () => (q.trim() ? filterHebrew(presets, q, (p) => `${p.name} ${p.steps.map((s) => s.station?.name ?? "").join(" ")}`) : presets),
    [presets, q],
  );

  const usedBy = (row: PipelinePresetWithSteps) => (usage ? usage.get(row.id) ?? new Set<string>() : null);
  const selectedUsage = selectedId && usage ? [...(usage.get(selectedId) ?? [])].sort() : null;

  const columns: DataColumn<PipelinePresetWithSteps>[] = [
    {
      key: "name",
      header: "מסלול",
      // One line, so the compact row stays 36px; the route is the tooltip (and the editor, one click away).
      cell: (row) => <span className="block truncate" title={orderedSteps(row).map((s) => s.station?.name).filter(Boolean).join(" ← ")}>{row.name}</span>,
      exportValue: (row) => row.name,
    },
    { key: "route", header: "תחנות במסלול", noExport: false, hideBelow: "xl", width: 0, cell: () => null, exportValue: (row) => orderedSteps(row).map((s) => s.station?.name).filter(Boolean).join(" ← ") },
    { key: "stations", header: "תחנות", numeric: true, width: 64, value: (row) => row.steps.length, cell: (row) => <Num value={row.steps.length} />, exportType: "integer" },
    {
      key: "jobs",
      header: <span title="עבודות פתוחות שהמסלול שלהן נבנה מהתבנית הזו">עבודות</span>,
      numeric: true,
      width: 72,
      value: (row) => usedBy(row)?.size ?? null,
      // 0 open jobs is a real answer (safe to edit), shown as "—" like every other zero in the portal.
      cell: (row) => (usedBy(row)?.size ? <Num value={usedBy(row)!.size} /> : null),
      exportLabel: "עבודות פתוחות",
      exportType: "integer",
      exportValue: (row) => (usage ? usedBy(row)?.size ?? 0 : null),
    },
    {
      key: "approvals",
      header: "אישורים",
      numeric: true,
      width: 72,
      value: (row) => row.steps.filter((s) => s.requires_first_product_approval).length,
      cell: (row) => <Num value={row.steps.filter((s) => s.requires_first_product_approval).length} />,
      exportLabel: "אישורי מוצר ראשון",
      exportType: "integer",
    },
    {
      key: "menu",
      header: <span className="sr-only">פעולות</span>,
      width: 44,
      noExport: true,
      align: "end",
      cell: (row) => <RowMenu items={[{ label: "עריכה", onSelect: () => choose(row) }, { label: "מחיקה…", danger: true, onSelect: () => setDeleting(row) }]} />,
    },
  ];
  // The 344px library shows name · stations · open jobs · ⋯; the route text and approvals stay in the Excel.
  const tableColumns = columns.filter((column) => column.key !== "route" && column.key !== "approvals");

  if (hasAccess === false) return null;

  const inactiveInRoute = steps.filter((s) => !s.station.is_active).length;
  const showLibrary = isWide !== false || pane === "library";
  const showEditor = isWide !== false || pane === "editor";

  const library = (
    <Section title="ספריית המסלולים" count={loading ? null : presets.length}>
      <Input
        type="search"
        aria-label="חיפוש מסלול"
        placeholder="שם מסלול או תחנה"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        className="h-10 lg:h-8"
      />
      <DataTable
        density="compact"
        columns={tableColumns}
        rows={visible}
        rowKey={(row) => row.id}
        rowHref={(row) => `/admin/workflows?${new URLSearchParams({ ...(binaId ? { binaId } : {}), preset: row.id, ...(q ? { q } : {}) })}`}
        selectedKey={selectedId}
        loading={loading}
        error={loadError ? "לא הצלחנו לטעון את המסלולים." : null}
        onRetry={() => void load()}
        caption="ספריית המסלולים"
        empty={<EmptyLine text={q ? "אין מסלולים שמתאימים לחיפוש." : "עדיין אין מסלולים."} action={q ? null : <button type="button" className="text-primary hover:underline" onClick={() => choose("new")}>מסלול חדש</button>} />}
        mobileRow={(row) => (
          <div className="min-w-0">
            <div className="flex items-baseline justify-between gap-3 text-[15px]">
              <span className="min-w-0 truncate">{row.name}</span>
              <span className="num shrink-0 text-[13px] text-muted-foreground">{int(row.steps.length)} תחנות{usedBy(row)?.size ? ` · ${int(usedBy(row)!.size)} עבודות` : ""}</span>
            </div>
            <div className="mt-0.5 truncate text-[13px] text-muted-foreground">{orderedSteps(row).map((s) => s.station?.name).filter(Boolean).join(" ← ")}</div>
          </div>
        )}
      />
    </Section>
  );

  const editor = (
    <section aria-label="עריכת מסלול" className="min-w-0 space-y-4">
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-3 border-b pb-2">
        {/* One hint under the editor (the editor's own drag hint); the scope note moves to the title tooltip. */}
        <h2 className="text-[15px] font-semibold" title="המסלול משמש עבודות חדשות. שינוי בו לא משנה מסלולים של עבודות שכבר שוחררו.">
          {selectedId ? "עריכת מסלול" : "מסלול חדש"} <span aria-hidden className="text-[12px] font-normal text-ink-3">ⓘ</span>
        </h2>
        <div className="flex items-center gap-3">
          <span className="text-[12px] text-muted-foreground" role="status">{saving ? "שומר…" : dirty ? "שינויים שלא נשמרו" : ""}</span>
          {/* The impact before editing: which open jobs were built from this route (their own routes stay as they are). */}
          {selectedUsage?.length ? (
            <span className="text-[12px] text-muted-foreground" title={`עבודות פתוחות מהמסלול: ${selectedUsage.join(", ")}. שינוי כאן לא משנה אותן, רק עבודות חדשות.`}>
              משמש <span className="num">{int(selectedUsage.length)}</span> עבודות פתוחות
            </span>
          ) : null}
          {selectedId ? <RowMenu items={[{ label: "מחיקת המסלול…", danger: true, onSelect: () => { const p = presets.find((x) => x.id === selectedId); if (p) setDeleting(p); } }]} /> : null}
          <Button type="button" variant={dirty ? "default" : "outline"} size="sm" onClick={() => void handleSave()} disabled={saving || loading || !dirty || !name.trim() || !steps.length}>
            שמירה
          </Button>
        </div>
      </div>
      {error ? <InlineError text={error} /> : null}
      {loading ? (
        <SkeletonRows count={4} variant="line" />
      ) : loadError ? (
        <InlineError text="לא הצלחנו לטעון את התחנות." onRetry={() => void load()} />
      ) : (
        <>
          <label className="block max-w-[520px] space-y-1 text-[12px] text-muted-foreground">
            <span>שם המסלול</span>
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={160} disabled={saving} placeholder="למשל: חוברת עם כריכה ואריזה" />
          </label>
          {inactiveInRoute ? <StatusMark text={`${int(inactiveInRoute)} תחנות מושבתות במסלול: החליפו לפני שמירה`} tone="due" /> : null}
          <PipelineFlowEditor
            key={selectedId ?? "new"}
            stations={steps}
            onStationsChange={setSteps}
            availableStations={catalog}
            firstProductFlags={flags}
            onToggleFirstProductQA={(id) => setFlags((f) => ({ ...f, [id]: !f[id] }))}
            showPresetLoader={false}
            disabled={saving}
            aiContext={name}
            // Phone: the chain stacks one station per row (numbered 1, 2, 3), so the "←" between stations would float
            // at the row end pointing at nothing; it is hidden there and the numbers carry the order.
            className="max-sm:[&_li>span[aria-hidden=true]:last-child]:hidden"
          />
        </>
      )}
    </section>
  );

  const contextLine = loading ? "טוען…" : `${int(presets.length)} מסלולים`;

  return (
    <AppPage variant="fluid">
      <PageHeader
        title="מסלולים"
        context={contextLine}
        primary={<Button type="button" variant={dirty ? "outline" : "default"} onClick={() => choose("new")} disabled={saving}>מסלול חדש</Button>}
        exportSlot={
          <ExportButton
            filename={xlsxFilename("מסלולים", { search: q })}
            columns={columns}
            rows={visible}
            disabled={loading}
            details={{ title: "מסלולים", filters: q ? { "חיפוש": q } : undefined, source: "ספריית המסלולים" }}
          />
        }
        overflow={[{ label: "הוספת עבודה ידנית…", onSelect: () => setJobConfirm(true), hidden: !isAdmin || Boolean(binaId) }]}
        screen={{ screen: "workflows", filters: q ? { "חיפוש": q } : {}, counts: { routes: presets.length, rows: visible.length } }}
      />

      {binaId ? (
        <div className="space-y-2 border-b pb-4">
          <p className="text-[13px] text-muted-foreground">
            מסלול לפק״ע <bdi dir="ltr" className="num text-foreground">{String(sourceOrder?.work_order_id ?? binaId)}</bdi>
            {sourceOrder ? ` · ${String(sourceOrder.customer_name ?? "")} · ${String(sourceOrder.title ?? "")}` : sourceError ? " · לא הצלחנו לטעון את פרטי הפק״ע." : " · טוען…"}
            {" "}· בחרו מסלול או בנו חדש; הפק״ע עצמה ב-BINA לא משתנה.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={loading || saving || !sourceOrder || !name.trim() || !steps.length}
              onClick={() => (dirty ? void handleSave(true) : selectedId && returnToOrder(selectedId))}
            >
              {dirty ? "שמירה וחזרה לפק״ע" : "שימוש במסלול וחזרה לפק״ע"}
            </Button>
            <Button type="button" variant="ghost" size="sm" disabled={dirty || saving} onClick={() => returnToOrder()}>חזרה לפק״ע</Button>
          </div>
        </div>
      ) : null}

      {isWide === false ? (
        <PageTabs
          ariaLabel="תצוגה"
          value={pane}
          onChange={(id) => set({ tab: id === "editor" ? null : id, pane: null })}
          tabs={[{ id: "library", label: "ספרייה", count: loading ? null : presets.length }, { id: "editor", label: selectedId ? name || "עורך" : "עורך" }]}
        />
      ) : null}

      <div className="grid min-w-0 gap-6 xl:grid-cols-[344px_minmax(0,1fr)]">
        {showLibrary ? <div className="min-w-0">{library}</div> : null}
        {showEditor ? editor : null}
      </div>

      {isAdmin ? (
        <Section title="סוכנים (ניסיוני)" collapsible defaultOpen={false}>
          <WorkflowAgentRuns refreshKey={jobOpen} />
        </Section>
      ) : null}

      <Dialog open={pendingSelection !== null} onOpenChange={(open) => !open && setPendingSelection(null)}>
        <DialogContent dir="rtl">
          <DialogHeader>
            <DialogTitle>לעבור בלי לשמור?</DialogTitle>
            <DialogDescription>יש שינויים במסלול הנוכחי. מעבר למסלול אחר יבטל אותם.</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setPendingSelection(null)}>חזרה לעריכה</Button>
            <Button
              type="button"
              onClick={() => {
                if (!pendingSelection) return;
                appliedRef.current = pendingSelection === "new" ? "new" : pendingSelection.id;
                applySelection(pendingSelection);
                set({ preset: pendingSelection === "new" ? "new" : pendingSelection.id, tab: null, pane: null });
              }}
            >
              מעבר ללא שמירה
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={jobConfirm}
        onOpenChange={setJobConfirm}
        title="להוסיף עבודה ידנית?"
        description="עבודות מגיעות בדרך כלל מ-BINA דרך שחרור הפק״ע. עבודה ידנית מיועדת למקרים חריגים בלבד, ולא תופיע ב-BINA."
        confirmLabel="המשך"
        onConfirm={() => {
          setJobConfirm(false);
          setJobOpen(true);
        }}
      />
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(next) => !next && setDeleting(null)}
        title={`למחוק את המסלול "${deleting?.name ?? ""}"?`}
        description="עבודות שכבר שוחררו שומרות את המסלול שלהן. מסלול שמשמש עבודות פעילות לא נמחק."
        confirmLabel="מחיקה"
        danger
        busy={busy}
        onConfirm={handleDelete}
      />
      <JobCreationWizard
        open={jobOpen}
        onOpenChange={setJobOpen}
        onComplete={async () => {
          toast({ text: "העבודה נוספה. אפשר לעקוב אחריה במסך העבודות." });
        }}
      />
    </AppPage>
  );
};
