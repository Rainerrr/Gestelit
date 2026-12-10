/**
 * Chat chart palette. Built only from the app's CSS variables (app/globals.css: --chart-1…5, --primary, --chart-grid,
 * --chart-axis), so light and dark follow the theme and a later merge with components/kit/chart (built in parallel)
 * is a matter of pointing both at the same tokens. Rules (admin spec §3.6): one highlighted series (chart-2, the
 * brand purple), the rest neutral; no gradients; no #3b82f6.
 */

const v = (name: string, alpha?: number) => (alpha === undefined ? `hsl(var(${name}))` : `hsl(var(${name}) / ${alpha})`);

/** Series colours in order: the highlight first, then neutrals, then the warm accents. */
export const SERIES_COLORS = [v("--chart-2"), v("--chart-1"), v("--chart-4"), v("--chart-5"), v("--chart-3"), v("--chart-2", 0.45)] as const;

export const seriesColor = (index: number) => SERIES_COLORS[index % SERIES_COLORS.length];

/** Donut slices: the highlight, then steps of the neutral ramp, "אחר" always the lightest. */
export const sliceColor = (index: number, count: number, isOther: boolean) => {
  if (isOther) return v("--chart-grid");
  if (index === 0) return v("--chart-2");
  const ramp = [v("--chart-2", 0.7), v("--chart-2", 0.5), v("--chart-1"), v("--chart-5"), v("--chart-4")];
  return ramp[(index - 1) % ramp.length] ?? v("--chart-5");
};

export const chartTokens = {
  grid: v("--chart-grid"),
  axis: v("--chart-axis"),
  highlight: v("--chart-2"),
  muted: v("--chart-5"),
  /** Heat shading of a pivot cell: 0 → none, 1 → the strongest tint (text stays readable). */
  heat: (intensity: number) => v("--chart-2", Math.round(Math.max(0, Math.min(1, intensity)) * 34) / 100),
  up: v("--ok"),
  down: v("--late"),
} as const;
