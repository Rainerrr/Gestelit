"use client";

import { cn } from "@/lib/utils";
import { hm, time } from "@/lib/format/display";
import type { StripPart } from "./session-events";

/**
 * The shift along the clock (admin spec §5.5, an AgingStrip-like single bar): production · setup · stoppage · idle,
 * left → right in time (dir=ltr), the start and end times under its two ends, and a legend with each total.
 * Colour carries a word (the legend); red only for stoppage.
 */

const PART_CLASS: Record<StripPart["kind"], string> = {
  production: "bg-muted-foreground",
  setup: "bg-muted-foreground/40",
  stoppage: "bg-late",
  idle: "bg-sunken",
};

const PART_LABEL: Record<StripPart["kind"], string> = {
  production: "ייצור",
  setup: "הכנה",
  stoppage: "השבתה",
  idle: "ללא סטטוס",
};

export function SessionTimeStrip({ parts, startTs, endTs, live }: { parts: StripPart[]; startTs: number; endTs: number; live?: boolean }) {
  const span = endTs - startTs;
  if (!(span > 0) || parts.length === 0) return null;
  const totals = parts.reduce<Record<StripPart["kind"], number>>((acc, part) => {
    acc[part.kind] += part.end - part.start;
    return acc;
  }, { production: 0, setup: 0, stoppage: 0, idle: 0 });

  return (
    <div className="space-y-1.5" role="group" aria-label="ציר המשמרת">
      <div dir="ltr" className="flex h-3 w-full overflow-hidden rounded-[2px] border bg-sunken">
        {parts.map((part, index) => (
          <span
            key={`${part.start}-${index}`}
            title={`${PART_LABEL[part.kind]}${part.label && part.label !== PART_LABEL[part.kind] ? ` · ${part.label}` : ""} · ${time(new Date(part.start))}–${time(new Date(part.end))}`}
            className={cn("h-full", PART_CLASS[part.kind])}
            style={{ width: `${((part.end - part.start) / span) * 100}%` }}
          />
        ))}
      </div>
      <div dir="ltr" className="flex justify-between text-[12px] text-muted-foreground num">
        <span>{time(new Date(startTs))}</span>
        <span>{live ? `עכשיו ${time(new Date(endTs))}` : time(new Date(endTs))}</span>
      </div>
      <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-muted-foreground">
        {(["production", "setup", "stoppage", "idle"] as const).filter((kind) => totals[kind] > 0).map((kind) => (
          <li key={kind} className="inline-flex items-center gap-1.5">
            <span aria-hidden className={cn("h-2 w-3 rounded-[1px] border", PART_CLASS[kind])} />
            {PART_LABEL[kind]} <bdi dir="ltr" className="num">{hm(totals[kind] / 60_000)}</bdi>
          </li>
        ))}
      </ul>
    </div>
  );
}
