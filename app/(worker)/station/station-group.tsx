import { useId, useState } from "react";
import { ArrowLeft, Check, ChevronDown, Layers3, LockKeyhole } from "lucide-react";
import type { StationTypeGroupProps } from "@/components/worker/station-selection/station-type-group";
import { useTranslation } from "@/hooks/useTranslation";

type GroupProps = Pick<StationTypeGroupProps, "stationType" | "stations" | "selectedStationId" | "onStationSelect"> & {
  onlyFree: boolean;
  blocked: boolean;
};

// Compact silhouettes of the actual kinds of equipment. Use a general
// workstation for unrecognized BINA categories.
function Equipment({ name }: { name: string }) {
  const shape = /אופסט|offset/i.test(name) ?
    "M2 22h36M3 20V11h5V5h6v15M16 20V5h6v15M24 20V5h6v7h7v8M3 15h5v5m0-10h6m2 0h6m2 0h6v10m3-4h4" :
    /דיגיט|digital/i.test(name) ?
    "M2 22h36M4 20V9h7V5h19v5h5v10M11 9v11m19-10v10M15 9h11m-10 5h10v6H16zM4 13h7" :
    /חיתוך|cut/i.test(name) ?
    "M3 14h34M10 14V4h20v10M10 11l20-4M8 14v8h24v-8M16 18h8M5 22h30" :
    /כריכ|bind/i.test(name) ?
    "M2 20h35M5 20V9l14 4 15-4v11M19 13v7M5 5l14 4 15-4" :
    "M3 22h34M7 22V6h26v16M7 11h26M15 22v-6h10v6M11 8.5h2";
  return <svg viewBox="0 0 40 26" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round" strokeLinecap="round"><path d={shape}/></svg>;
}

export function StationGroup({ stationType, stations, selectedStationId, onStationSelect, onlyFree, blocked }: GroupProps) {
  const { t, language } = useTranslation();
  const [expanded, setExpanded] = useState(true);
  const id = useId();
  const free = stations.filter(({ occupancy }) => !occupancy.isOccupied);
  const visible = onlyFree ? free : stations;
  const jobs = visible.reduce((sum, station) => sum + station.jobItemCount, 0);
  if (!visible.length) return null;
  return (
    <section className="machine-dept">
      <h2>
        <button type="button" aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(!expanded)}>
          <Equipment name={stationType}/>
          <bdi>{stationType}</bdi>
          <span className="dept-availability">
            {t("station.availableCount", { available: `\u2066${free.length}`, total: `${stations.length}\u2069` })}
          </span>
          <span className="dept-load">{jobs} {t("station.jobsCount")}</span>
          <ChevronDown aria-hidden size={17}/>
        </button>
      </h2>
      <div id={id} hidden={!expanded}>
        {expanded && visible.map(({ id: stationId, name, code, jobItemCount, occupancy }) => {
          const selected = selectedStationId === stationId;
          const busy = occupancy.isOccupied;
          const operator = busy && !occupancy.isGracePeriod && occupancy.occupiedBy?.workerName;
          const status = selected ? t("station.tile.selected") : !busy ? t("station.tile.free")
            : occupancy.isGracePeriod ? t("station.tile.disconnected") : t("station.tile.occupied");
          const Icon = selected ? Check : busy ? LockKeyhole : ArrowLeft;
          return (
            <button type="button" key={stationId} disabled={busy || blocked} className="machine-line"
              data-occupied={busy} aria-busy={selected && blocked} onClick={() => onStationSelect(stationId)}>
              <bdi className="machine-label">{name}</bdi>
              <bdi className="machine-code">{code !== name ? code : ""}</bdi>
              <span className="machine-condition">
                <strong>{status}</strong>
                {operator && <bdi>{operator}</bdi>}
              </span>
              <span className="machine-count">
                <Layers3 aria-hidden size={15} />
                <bdi>{jobItemCount}</bdi>
                <span>{language === "he" && jobItemCount === 1 ? "עבודה" : t("station.jobsCount")}</span>
              </span>
              <span className="machine-icon"><Icon size={busy ? 17 : 21} aria-hidden /></span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
