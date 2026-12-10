"use client";
import { useId, useState } from "react";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  rectSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Check, GripVertical, LockKeyhole, Plus, Search, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { PipelinePresetWithSteps, Station } from "@/lib/types";
import { MAX_WORKFLOW_STEPS, type WorkflowPlan } from "@/lib/workflows/plan";
import { WorkflowAgentSetup } from "./workflow-agent-config";
import type { WorkflowAgentConfig } from "@/lib/workflows/agent";
import { WorkflowAiPanel } from "./workflow-ai-panel";
import { filterHebrew } from "@/lib/search/hebrew";
import { int } from "@/lib/format/display";
import { EmptyLine } from "@/components/kit/data/states";
import { stationTypeLabel } from "@/app/admin/stations/_components/station-labels";
import { ConfirmDialog, RowMenu } from "@/app/admin/stations/_components/floor-ui";

/**
 * Route editor (admin spec §5.8): the stations as chips in reading order (drag to reorder), each with its target
 * rate (the station's rated speed, יח׳/שעה). Move, first-product approval and removal live in the chip's ⋯; removal
 * asks first. One flat section, no nested cards; purple only on the selected chip and ✦.
 */
export type PipelineStation = {
  id: string;
  station: Station;
  position: number;
  agent_config?: WorkflowAgentConfig | null;
};
export type PipelineFlowEditorProps = {
  stations: PipelineStation[];
  onStationsChange: (stations: PipelineStation[]) => void;
  availableStations: Station[];
  presets?: PipelinePresetWithSteps[];
  selectedPresetId?: string;
  onPresetSelect?: (presetId: string) => void;
  onLoadPreset?: () => void;
  selectedStationId?: string;
  onStationSelect?: (stationId: string) => void;
  onAddStation?: () => void;
  showAgentSetup?: boolean;
  isLocked?: boolean;
  disabled?: boolean;
  variant?: "compact" | "default" | "large";
  showPresetLoader?: boolean;
  showStationAdder?: boolean;
  className?: string;
  firstProductFlags?: Record<string, boolean>;
  onToggleFirstProductQA?: (stationId: string) => void;
  aiContext?: string;
};
type NodeProps = {
  item: PipelineStation;
  index: number;
  total: number;
  selected: boolean;
  disabled: boolean;
  approval: boolean;
  canApprove: boolean;
  onSelect: () => void;
  onMove: (offset: number) => void;
  onRemove: () => void;
  onApprove: () => void;
};

const rateText = (station: Station) => {
  const rate = Number(station.rated_units_per_hour);
  return rate > 0 ? `${int(rate)} לשעה` : "—";
};

const StationChip = ({
  item,
  index,
  total,
  selected,
  disabled,
  approval,
  canApprove,
  onSelect,
  onMove,
  onRemove,
  onApprove,
}: NodeProps) => {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id, disabled });
  const rate = Number(item.station.rated_units_per_hour);
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn("flex items-center gap-1.5", isDragging && "z-20")}
    >
      <div
        className={cn(
          "inline-flex h-9 max-w-full items-center rounded-md border bg-background text-[13px]",
          selected ? "border-primary ring-1 ring-primary/30" : "border-border",
          !item.station.is_active && "border-due",
          isDragging && "opacity-80",
        )}
      >
        <button
          type="button"
          {...attributes}
          {...listeners}
          disabled={disabled}
          aria-label={`גרירת תחנה ${item.station.name}`}
          className="flex h-full w-6 touch-none items-center justify-center text-muted-foreground disabled:hidden"
        >
          <GripVertical className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onSelect}
          aria-pressed={selected}
          aria-label={`בחירת תחנה ${item.station.name}`}
          title={`${item.station.code} · ${stationTypeLabel(item.station.station_type)}${!item.station.is_active ? " · תחנה מושבתת" : ""}`}
          className={cn("flex h-full min-w-0 items-center gap-1.5 px-1.5 text-start", disabled && "pr-2.5")}
        >
          <span className="num text-[12px] text-muted-foreground">{int(index + 1)}</span>
          <span className="truncate font-medium">{item.station.name}</span>
          <span
            className="num shrink-0 text-[12px] text-muted-foreground"
            title={rate > 0 ? `קצב יעד: ${int(rate)} יח׳ לשעה (מהגדרות התחנה)` : "לא הוגדר קצב יעד לתחנה"}
          >
            {rateText(item.station)}
          </span>
          {approval ? <span className="shrink-0 text-[12px] text-muted-foreground" title="אישור מוצר ראשון">· מוצר ראשון</span> : null}
          {item.agent_config ? <span className="max-w-[10rem] truncate text-[12px] text-muted-foreground" title="סוכן AI בתחנה">· ✦ {item.agent_config.name}</span> : null}
          {!item.station.is_active ? <span className="shrink-0 text-[12px] text-due">· מושבתת</span> : null}
        </button>
        {!disabled ? (
          <RowMenu
            label={`פעולות לתחנה ${item.station.name}`}
            className="h-8 w-7 lg:h-8 lg:w-7"
            items={[
              { label: "הקדמה", onSelect: () => onMove(-1), disabled: index === 0 },
              { label: "דחייה", onSelect: () => onMove(1), disabled: index === total - 1 },
              { label: approval ? "ביטול אישור מוצר ראשון" : "אישור מוצר ראשון", onSelect: onApprove, hidden: !canApprove },
              { label: "הסרה מהמסלול…", onSelect: onRemove, danger: true },
            ]}
          />
        ) : null}
      </div>
      {index < total - 1 ? <span aria-hidden className="text-muted-foreground">←</span> : null}
    </li>
  );
};

const stateKey = (
  stations: PipelineStation[],
  flags: Record<string, boolean>,
) =>
  JSON.stringify(
    stations.map((s) => [s.id, !!flags[s.id], s.agent_config ?? null]),
  );
export const PipelineFlowEditor = ({
  stations,
  onStationsChange,
  availableStations,
  presets = [],
  selectedPresetId = "",
  onPresetSelect,
  onLoadPreset,
  isLocked = false,
  disabled = false,
  showPresetLoader = true,
  showStationAdder = true,
  showAgentSetup = true,
  className,
  firstProductFlags = {},
  onToggleFirstProductQA,
  aiContext,
}: PipelineFlowEditorProps) => {
  const presetSelectId = useId();
  const [search, setSearch] = useState("");
  const [type, setType] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [undo, setUndo] = useState<{
    stations: PipelineStation[];
    flags: Record<string, boolean>;
    expected: string;
  } | null>(null);
  const [notice, setNotice] = useState("");
  const [removing, setRemoving] = useState<PipelineStation | null>(null);
  const locked = disabled || isLocked;
  const fingerprint = stateKey(stations, firstProductFlags);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  const applyFlags = (next: Record<string, boolean>) => {
    for (const id of new Set([
      ...Object.keys(firstProductFlags),
      ...Object.keys(next),
    ]))
      if (!!firstProductFlags[id] !== !!next[id]) onToggleFirstProductQA?.(id);
  };
  const handleChange = (next: PipelineStation[], flags = firstProductFlags) => {
    if (locked) return;
    const normalized = next.map((s, i) => ({ ...s, position: i + 1 }));
    setUndo({
      stations,
      flags: { ...firstProductFlags },
      expected: stateKey(normalized, flags),
    });
    applyFlags(flags);
    onStationsChange(normalized);
    setNotice("הרצף עודכן בטיוטה. יש לשמור כדי להחיל את השינויים.");
  };
  const handleAdd = (station: Station) => {
    if (
      locked ||
      !station.is_active ||
      stations.some((s) => s.id === station.id) ||
      stations.length >= MAX_WORKFLOW_STEPS
    )
      return;
    const selectedIndex = stations.findIndex((s) => s.id === selected);
    const index = selectedIndex >= 0 ? selectedIndex + 1 : stations.length;
    const next = [...stations];
    next.splice(index, 0, { id: station.id, station, position: index + 1 });
    handleChange(next);
    setSelected(station.id);
  };
  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (locked || !over || active.id === over.id) return;
    const from = stations.findIndex((s) => s.id === active.id),
      to = stations.findIndex((s) => s.id === over.id);
    if (from >= 0 && to >= 0) handleChange(arrayMove(stations, from, to));
  };
  const handleApplyPlan = (plan: WorkflowPlan) => {
    const next = plan.steps.map((s, i) => ({
      id: s.stationId,
      station: availableStations.find((a) => a.id === s.stationId)!,
      agent_config: stations.find((current) => current.id === s.stationId)
        ?.agent_config,
      position: i + 1,
    }));
    if (next.some((s) => !s.station?.is_active)) {
      setNotice("רשימת התחנות השתנתה. רעננו לפני החלת ההצעה.");
      return;
    }
    handleChange(
      next,
      Object.fromEntries(
        plan.steps
          .filter((s) => s.requiresFirstProductApproval)
          .map((s) => [s.stationId, true]),
      ),
    );
  };
  const active = availableStations.filter((s) => s.is_active);
  const filtered = filterHebrew(
    active.filter((s) => !type || s.station_type === type),
    search,
    (s) => [s.name, s.code],
  );
  const selectedNode = stations.find((s) => s.id === selected);
  const handleRemove = (item: PipelineStation) => {
    const flags = { ...firstProductFlags };
    delete flags[item.id];
    handleChange(stations.filter((s) => s.id !== item.id), flags);
    if (selected === item.id) setSelected(null);
  };
  const approvals = stations.filter((s) => firstProductFlags[s.id]).length;
  return (
    <div className={cn("min-w-0 space-y-4", className)} dir="rtl">
      {isLocked && (
        <p role="status" className="flex items-center gap-2 text-[13px] text-due">
          <LockKeyhole className="h-4 w-4" />
          התהליך נעול כי הייצור התחיל. אפשר לצפות בתחנות ובנקודות האישור.
        </p>
      )}
      {!locked && onToggleFirstProductQA && (
        <WorkflowAiPanel
          stations={stations}
          flags={firstProductFlags}
          context={aiContext}
          onApply={handleApplyPlan}
        />
      )}
      {showPresetLoader && presets.length > 0 && !locked && (
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-sm" htmlFor={presetSelectId}>
            התחלה מתבנית
          </label>
          <select
            id={presetSelectId}
            value={selectedPresetId}
            onChange={(e) => onPresetSelect?.(e.target.value)}
            className="h-10 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="">בחרו תבנית קיימת</option>
            {presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.steps.length} תחנות
              </option>
            ))}
          </select>
          <Button
            type="button"
            variant="outline"
            disabled={!selectedPresetId}
            onClick={onLoadPreset}
          >
            טעינת תבנית
          </Button>
        </div>
      )}
      <section aria-label="תחנות במסלול" className="space-y-3">
        <div className="flex min-h-8 flex-wrap items-center justify-between gap-2 border-b pb-1.5">
          <h4 className="text-[13px] font-semibold">
            תחנות במסלול <span className="num font-normal text-muted-foreground">({int(stations.length)})</span>
          </h4>
          <div className="flex items-center gap-3 text-[12px] text-muted-foreground">
            {stations.length > 0 ? (
              <span>
                נספר בתחנה האחרונה: <span className="text-foreground">{stations[stations.length - 1].station.name}</span>
                {approvals ? <> · <span className="num">{int(approvals)}</span> אישורי מוצר ראשון</> : null}
              </span>
            ) : null}
            {!locked && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2"
                disabled={!undo || undo.expected !== fingerprint}
                onClick={() => {
                  if (undo) {
                    applyFlags(undo.flags);
                    onStationsChange(undo.stations);
                    setUndo(null);
                    setNotice("השינוי האחרון בוטל.");
                  }
                }}
              >
                <Undo2 className="ml-1 h-3.5 w-3.5" />
                ביטול שינוי
              </Button>
            )}
          </div>
        </div>
        {stations.length === 0 ? (
          <EmptyLine text="עדיין אין תחנות במסלול. הוסיפו תחנה מהרשימה למטה או בקשו ✦ הצעת מסלול." />
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={stations.map((s) => s.id)} strategy={rectSortingStrategy} disabled={locked}>
              <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-2" aria-label="סדר התחנות, מימין לשמאל">
                {stations.map((item, i) => (
                  <StationChip
                    key={item.id}
                    item={item}
                    index={i}
                    total={stations.length}
                    selected={selected === item.id}
                    disabled={locked}
                    approval={!!firstProductFlags[item.id]}
                    canApprove={!!onToggleFirstProductQA}
                    onSelect={() => setSelected(selected === item.id ? null : item.id)}
                    onApprove={() => {
                      if (!locked)
                        handleChange(stations, {
                          ...firstProductFlags,
                          [item.id]: !firstProductFlags[item.id],
                        });
                    }}
                    onMove={(offset) => handleChange(arrayMove(stations, i, i + offset))}
                    onRemove={() => setRemoving(item)}
                  />
                ))}
              </ol>
            </SortableContext>
          </DndContext>
        )}
      </section>
      {showAgentSetup && selectedNode && (
        <WorkflowAgentSetup
          stationName={selectedNode.station.name}
          value={selectedNode.agent_config}
          disabled={locked}
          onChange={(value) =>
            handleChange(
              stations.map((s) =>
                s.id === selectedNode.id ? { ...s, agent_config: value } : s,
              ),
            )
          }
        />
      )}
      {showStationAdder && !locked && (
        <section className="space-y-2" aria-label="הוספת תחנה לתהליך">
          <div className="flex min-h-8 flex-wrap items-center justify-between gap-2 border-b pb-1.5">
            <h4 className="text-[13px] font-semibold">הוספת תחנה</h4>
            <p className="text-[12px] text-muted-foreground">
              {selectedNode ? `תתווסף אחרי ${selectedNode.station.name}` : "תתווסף בסוף המסלול"}
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <Search className="absolute right-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                aria-label="חיפוש תחנה"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="חיפוש לפי שם או קוד תחנה"
                className="h-9 pr-9"
              />
            </div>
            <select
              aria-label="סינון סוג תחנה"
              value={type}
              onChange={(e) => setType(e.target.value)}
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="">כל סוגי התחנות</option>
              {[...new Set(active.map((s) => s.station_type))]
                .sort((a, b) => stationTypeLabel(a).localeCompare(stationTypeLabel(b), "he"))
                .map((t) => (
                  <option key={t} value={t}>
                    {stationTypeLabel(t)}
                  </option>
                ))}
            </select>
          </div>
          <ul className="flex flex-wrap gap-1.5">
            {filtered.map((s) => {
              const added = stations.some((n) => n.id === s.id);
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    disabled={added || stations.length >= MAX_WORKFLOW_STEPS}
                    onClick={() => handleAdd(s)}
                    aria-label={`הוספת תחנה ${s.name}`}
                    title={`${s.code} · ${stationTypeLabel(s.station_type)}`}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-2.5 text-[13px] hover:bg-muted disabled:opacity-50"
                  >
                    {added ? <Check className="h-3.5 w-3.5 text-muted-foreground" /> : <Plus className="h-3.5 w-3.5 text-muted-foreground" />}
                    <span>{s.name}</span>
                    {!s.name.includes(stationTypeLabel(s.station_type)) ? (
                      <span className="text-[12px] text-muted-foreground">{stationTypeLabel(s.station_type)}</span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
          {!filtered.length && <EmptyLine text="לא נמצאו תחנות פעילות שמתאימות לחיפוש." />}
          {stations.length >= MAX_WORKFLOW_STEPS && (
            <p className="text-xs text-muted-foreground">
              ניתן להוסיף עד {MAX_WORKFLOW_STEPS} תחנות לתהליך.
            </p>
          )}
        </section>
      )}
      <p className="text-[12px] text-muted-foreground" role="status">
        {notice ||
          (locked
            ? "תצוגת הרצף השמור"
            : "גררו תחנה כדי לשנות את הסדר, או השתמשו ב-⋯. השינויים נשמרים רק בשמירה.")}
      </p>
      <ConfirmDialog
        open={Boolean(removing)}
        onOpenChange={(next) => !next && setRemoving(null)}
        title={`להסיר את "${removing?.station.name ?? ""}" מהמסלול?`}
        description="התחנה תוסר מהטיוטה. השינוי נשמר רק בשמירת המסלול, ואפשר לבטל אותו."
        confirmLabel="הסרה"
        danger
        onConfirm={() => {
          if (removing) handleRemove(removing);
          setRemoving(null);
        }}
      />
    </div>
  );
};
