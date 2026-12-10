import {
  SESSION_FLAG_THRESHOLDS,
  type SessionFlags,
} from "@/lib/config/session-flags";

export type RatedSpeedOptions = {
  /** Station rated speed in good units per hour (G16). When set, it replaces the global minimum. */
  ratedUnitsPerHour?: number | null;
  /** Percentage of rated speed below which output is "low" (hr_settings.low_output_pct). */
  lowOutputPct?: number;
};

export const DEFAULT_LOW_OUTPUT_PCT = 80;

/** Minimum good units per production hour: a % of rated speed when known, else the legacy global value. */
export const minimumGoodPerHour = (options?: RatedSpeedOptions): number => {
  const rated = options?.ratedUnitsPerHour;
  if (rated && rated > 0) {
    return (rated * (options?.lowOutputPct ?? DEFAULT_LOW_OUTPUT_PCT)) / 100;
  }
  return SESSION_FLAG_THRESHOLDS.minGoodPerHour;
};

type SessionForFlags = {
  totalGood: number;
  totalScrap: number;
  durationSeconds: number;
};

/**
 * Calculate performance flags for a session based on thresholds.
 *
 * @param session - Session data with production and duration info
 * @param stoppageTimeSeconds - Total time spent in stoppage statuses (in seconds)
 * @param setupTimeSeconds - Total time spent in setup statuses (in seconds)
 * @param rated - Optional station rated speed; low production then means below a % of it
 * @returns Object with boolean flags for each performance issue
 */
export const calculateSessionFlags = (
  session: SessionForFlags,
  stoppageTimeSeconds: number,
  setupTimeSeconds: number = 0,
  rated?: RatedSpeedOptions,
): SessionFlags => {
  const { totalGood, totalScrap, durationSeconds } = session;

  // High stoppage flag: stoppage time >= threshold
  const highStoppage =
    stoppageTimeSeconds >= SESSION_FLAG_THRESHOLDS.stoppageTimeSeconds;

  // High setup flag: setup time >= threshold
  const highSetup =
    setupTimeSeconds >= SESSION_FLAG_THRESHOLDS.setupTimeSeconds;

  // High scrap flag: scrap count >= threshold
  const highScrap = totalScrap >= SESSION_FLAG_THRESHOLDS.maxScrap;

  // Low production flag: good items per active hour < threshold
  // Active time = total duration - stoppage time - setup time (only production time counts)
  const activeTimeSeconds = Math.max(0, durationSeconds - stoppageTimeSeconds - setupTimeSeconds);
  const activeTimeHours = activeTimeSeconds / 3600;

  // Only flag if production time >= minimum threshold (prevents false positives for new sessions)
  // and if there's been at least some active time to calculate a rate
  const lowProduction =
    activeTimeSeconds >= SESSION_FLAG_THRESHOLDS.minProductionTimeForLowProdFlag &&
    activeTimeHours > 0 &&
    totalGood / activeTimeHours < minimumGoodPerHour(rated);

  return {
    highStoppage,
    highSetup,
    highScrap,
    lowProduction,
  };
};

/**
 * Check if a session has any performance flags.
 */
export const hasAnyFlag = (flags: SessionFlags): boolean =>
  flags.highStoppage || flags.highSetup || flags.highScrap || flags.lowProduction;

/**
 * Count the number of active flags.
 */
export const countFlags = (flags: SessionFlags): number =>
  [flags.highStoppage, flags.highSetup, flags.highScrap, flags.lowProduction].filter(Boolean)
    .length;
