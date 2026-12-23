import { useState } from "react";
import { ArrowLeft, Check, ChevronDown, Layers3, LockKeyhole } from "lucide-react";
import type { StationTypeGroupProps } from "@/components/worker/station-selection/station-type-group";
import { useTranslation } from "@/hooks/useTranslation";
import { cn } from "@/lib/utils";

type GroupProps = Pick<StationTypeGroupProps, "stationType" | "stations" | "selectedStationId" | "onStationSelect">;

export function StationGroup({ stationType, stations, selectedStationId, onStationSelect }: GroupProps) {
  const { t, language } = useTranslation();
  const [expanded, setExpanded] = useState(true);
  const available = stations.filter(({ occupancy }) => !occupancy.isOccupied).length;
  const jobs = stations.reduce((sum, station) => sum + station.jobItemCount, 0);

  return (
    <section>
      <h2>
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="flex min-h-12 w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-md py-2 text-start focus-visible:outline-primary"
        >
          <ChevronDown aria-hidden className={cn("size-5 text-muted-foreground", !expanded && "rotate-90")} />
          <span className="text-lg font-semibold [overflow-wrap:anywhere]">{stationType}</span>
          <span dir={language === "he" ? "rtl" : "ltr"} className="text-sm tabular-nums text-muted-foreground">
            {/* Isolate the fraction so Hebrew reads the available count before the total. */}
            {t("station.availableCount", { available: `\u2066${available}`, total: `${stations.length}\u2069` })}
          </span>
          <span className="ms-auto flex items-center gap-1.5 text-sm font-medium tabular-nums text-muted-foreground">
            <Layers3 aria-hidden size={16} />
            {jobs} <span className="sr-only sm:not-sr-only">{t("station.jobsCount")}</span>
          </span>
        </button>
      </h2>
      {expanded && (
        <div className="grid gap-2 sm:grid-cols-2 sm:gap-3 lg:grid-cols-3">
          {stations.map(({ id, name, code, jobItemCount, occupancy }) => {
            const selected = selectedStationId === id;
            const busy = occupancy.isOccupied;
            const operator = busy && !occupancy.isGracePeriod && occupancy.occupiedBy?.workerName;
            const status = selected ? t("station.tile.selected")
              : !busy ? t("station.tile.free")
              : occupancy.isGracePeriod ? t("station.tile.disconnected")
              : t("station.tile.occupied");
            const Icon = selected ? Check : busy ? LockKeyhole : ArrowLeft;
            return (
              <button
                key={id}
                type="button"
                disabled={busy}
                onClick={() => onStationSelect(id)}
                className={cn(
                  "group flex min-h-20 touch-manipulation items-center gap-3 rounded-lg border p-3 text-start focus-visible:outline-primary sm:min-h-28 sm:p-4",
                  busy ? "cursor-not-allowed border-border bg-sunken" :
                  "border-rule-strong bg-card shadow-sm active:bg-primary-tint can-hover:hover:border-primary",
                  selected && "border-primary ring-2 ring-primary"
                )}
              >
                <span className="flex min-w-0 flex-1 flex-col gap-2 sm:gap-4">
                  <span className="flex flex-wrap items-baseline justify-between gap-x-2 [overflow-wrap:anywhere]">
                    <bdi className="text-lg font-semibold leading-tight">{name}</bdi>
                    {code && code !== name && (
                      <bdi className="font-mono text-sm font-medium text-muted-foreground">{code}</bdi>
                    )}
                  </span>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                    <span className={cn("inline-flex items-center gap-1.5 font-medium", busy ? "text-due" : "text-ok")}>
                      <span aria-hidden className="size-2 rounded-full bg-current" />
                      {status}
                    </span>
                    {operator && <bdi className="truncate text-muted-foreground">{operator}</bdi>}
                    <span className="ms-auto inline-flex items-center gap-1.5 font-medium tabular-nums text-muted-foreground">
                      <Layers3 aria-hidden size={15} />
                      <span className="sr-only">{t("station.jobsCount")}</span>
                      {jobItemCount}
                    </span>
                  </span>
                </span>
                <span className={cn(
                  "grid size-9 shrink-0 place-items-center rounded-md",
                  busy ? "text-muted-foreground" : "bg-primary-tint text-primary group-hover:bg-primary-fill group-hover:text-primary-fill-foreground"
                )}>
                  <Icon size={busy ? 18 : 22} aria-hidden />
                </span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
