"use client";

import { count } from "@/lib/sales/format";
import type { ActivitySummary } from "@/lib/sales/data/activity";
import type { EventTypeKey, OutcomeKey } from "@/lib/sales/labels";
import { KpiStrip, type KpiItem } from "@/components/sales/ui/kpi-strip";

/**
 * Filter-following KPI tiles (spec §4.5, graft 4). Values come from the response summary for the current filters.
 * Tiles (start → end): פעילויות (clears type/outcome) · שיחות (type=call) · מיילים (type=email) ·
 * פגישות שנקבעו (outcome=meeting_set) · הצעות שנשלחו (outcome=quote_sent) · נסגרו (outcome=won).
 * Tapping a tile adds its filter; tapping the active tile removes it. The active tile has the purple underline.
 *
 * Desktop: the kit FigureStrip with all six figures. Phone: KpiStrip `line` with the wireframe's three numbers (+ the
 * active tile if another).
 */

export type KpiFilter = { kind: "all" } | { kind: "type"; value: EventTypeKey } | { kind: "outcome"; value: OutcomeKey };

type Tile = { key: string; label: string; filter: KpiFilter; value: (summary: ActivitySummary) => number };

const TILES: Tile[] = [
  { key: "all", label: "פעילויות", filter: { kind: "all" }, value: (s) => s.total },
  { key: "call", label: "שיחות", filter: { kind: "type", value: "call" }, value: (s) => s.byType.call ?? 0 },
  { key: "email", label: "מיילים", filter: { kind: "type", value: "email" }, value: (s) => s.byType.email ?? 0 },
  { key: "meeting_set", label: "פגישות שנקבעו", filter: { kind: "outcome", value: "meeting_set" }, value: (s) => s.byOutcome.meeting_set ?? 0 },
  { key: "quote_sent", label: "הצעות שנשלחו", filter: { kind: "outcome", value: "quote_sent" }, value: (s) => s.byOutcome.quote_sent ?? 0 },
  { key: "won", label: "נסגרו", filter: { kind: "outcome", value: "won" }, value: (s) => s.byOutcome.won ?? 0 },
];

const PHONE_KEYS = ["all", "call", "won"];

export function ActivityKpis({ summary, loading, type, outcome, outcomeFilter, onSelect }: {
  summary: ActivitySummary | undefined;
  loading: boolean;
  type: string | undefined;
  outcome: string | undefined;
  /** The API filters by outcome; when false the outcome tiles are not interactive. */
  outcomeFilter: boolean;
  onSelect: (filter: KpiFilter, active: boolean) => void;
}) {
  const isActive = (tile: Tile) =>
    tile.filter.kind === "all" ? !type && !outcome : tile.filter.kind === "type" ? type === tile.filter.value : outcome === tile.filter.value;
  const interactive = (tile: Tile) => tile.filter.kind !== "outcome" || outcomeFilter;
  const valueOf = (tile: Tile) => (loading || !summary ? "—" : count(tile.value(summary)));

  const phoneItems: KpiItem[] = TILES.filter((tile) => PHONE_KEYS.includes(tile.key) || (isActive(tile) && tile.key !== "all")).map((tile) => ({
    key: tile.key,
    label: tile.label,
    value: valueOf(tile),
    active: isActive(tile) && tile.key !== "all",
    onSelect: interactive(tile) && !loading ? () => onSelect(tile.filter, isActive(tile)) : undefined,
  }));

  // Desktop: the kit FigureStrip (56px, label above value, the active figure underlined), the same strip as the
  // admin pages (§3.1, at most six figures).
  const items: KpiItem[] = TILES.map((tile) => ({
    key: tile.key,
    label: tile.label,
    value: valueOf(tile),
    active: isActive(tile),
    onSelect: interactive(tile) && !loading ? () => onSelect(tile.filter, isActive(tile)) : undefined,
  }));

  return (
    <>
      <KpiStrip items={items} loading={loading} ariaLabel="סיכום הפעילות" className="max-md:hidden" />
      <KpiStrip variant="line" items={phoneItems} loading={loading} ariaLabel="סיכום הפעילות" className="md:hidden" />
    </>
  );
}
