import * as display from "@/lib/format/display";
import type { AiChartUnit } from "@/lib/ai/charts/types";

/**
 * Chart values through lib/format/display.ts (admin spec §1.8): "12,400 ₪", "213 אלף ₪" on axes, "39%", "5:25"
 * hours. Unknown is "—", never 0.
 */
export function formatChartValue(value: number | null | undefined, unit: AiChartUnit, currency = "ILS", options: { compact?: boolean } = {}): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return display.DASH;
  if (unit === "money") return options.compact && Math.abs(value) >= 10_000 ? display.moneyShort(value, currency) : display.money(value, currency);
  if (unit === "percent") return display.pct(value);
  if (unit === "hours") return display.hm(value * 60);
  if (unit === "count") return options.compact && Math.abs(value) >= 100_000 ? `${display.int(value / 1000)} אלף` : display.int(value);
  const abs = Math.abs(value);
  if (options.compact && abs >= 100_000) return `${display.int(value / 1000)} אלף`;
  return new Intl.NumberFormat("he-IL", { maximumFractionDigits: abs >= 100 ? 0 : 2 }).format(value);
}

/** A short axis tick for a time label: "מרץ 2026" → "מרץ 26", "3.12.2026" → "3.12", "רבעון 2 2026" → "ר2 26". */
export function shortTimeLabel(label: string): string {
  const quarter = /^רבעון (\d) (\d{4})$/.exec(label);
  if (quarter) return `ר${quarter[1]} ${quarter[2].slice(2)}`;
  const month = /^(\S+) (\d{4})$/.exec(label);
  if (month) return `${month[1].length > 4 ? `${month[1].slice(0, 3)}׳` : month[1]} ${month[2].slice(2)}`;
  const day = /^(?:שבוע )?(\d{1,2}\.\d{1,2})\.\d{4}$/.exec(label);
  if (day) return day[1];
  return label.length > 12 ? `${label.slice(0, 11)}…` : label;
}

/** Signed change: "+12.5%" / "−3%" (a real minus sign). */
export const formatDelta = (pct: number) => `${pct > 0 ? "+" : pct < 0 ? "−" : ""}${display.pct(Math.abs(pct))}`;
