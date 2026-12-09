// Station deep link for the production-floor QR posters (B8, 9 Dec 2026).
// A poster at each station opens `/login?station=<code>`. After login the
// worker lands on `/station?station=<code>` and is taken straight to that
// station when it is one of theirs and free. Unknown codes are ignored.

export const STATION_PARAM = "station";
export const WORKER_LOGIN_PATH = "/login";
export const WORKER_STATION_PATH = "/station";

const MAX_STATION_CODE_LENGTH = 64;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/** Normalise a raw `?station=` value. Returns null for missing or malformed codes. */
export const parseStationParam = (raw: string | null | undefined): string | null => {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!value || value.length > MAX_STATION_CODE_LENGTH) return null;
  if (CONTROL_CHARS.test(value)) return null;
  return value;
};

/** Read the station code from a query string such as `window.location.search`. */
export const readStationParam = (search: string | null | undefined): string | null => {
  if (!search) return null;
  try {
    return parseStationParam(new URLSearchParams(search).get(STATION_PARAM));
  } catch {
    return null;
  }
};

/**
 * Find the station whose code matches. Exact match wins; otherwise a single
 * case-insensitive match. Ambiguous or unknown codes return null.
 */
export const matchStationByCode = <T extends { code: string }>(
  code: string | null,
  stations: readonly T[],
): T | null => {
  if (!code) return null;
  const exact = stations.find((station) => station.code === code);
  if (exact) return exact;
  const lowered = code.toLocaleLowerCase();
  const loose = stations.filter((station) => station.code.trim().toLocaleLowerCase() === lowered);
  return loose.length === 1 ? loose[0] : null;
};

type DeepLinkStation = {
  id: string;
  code: string;
  name: string;
  occupancy: { isOccupied: boolean; isGracePeriod: boolean };
};

export type StationDeepLinkDecision<T extends DeepLinkStation> =
  | { kind: "ignore" }
  | { kind: "jump"; station: T }
  | { kind: "occupied"; station: T }
  | { kind: "no_jobs"; station: T };

/**
 * Decide what the station page does with a scanned code. `stations` is the
 * worker's own station list, so a code outside it (unknown, or not assigned
 * to this worker) is ignored and the normal list is shown.
 */
export const resolveStationDeepLink = <T extends DeepLinkStation>(
  code: string | null,
  stations: readonly T[],
  jobItemCounts: Readonly<Record<string, number>>,
): StationDeepLinkDecision<T> => {
  const station = matchStationByCode(code, stations);
  if (!station) return { kind: "ignore" };
  if (station.occupancy.isOccupied && !station.occupancy.isGracePeriod) {
    return { kind: "occupied", station };
  }
  if ((jobItemCounts[station.id] ?? 0) === 0) return { kind: "no_jobs", station };
  return { kind: "jump", station };
};

/** `/login?station=CODE` (path only). */
export const stationLoginPath = (code: string): string =>
  `${WORKER_LOGIN_PATH}?${STATION_PARAM}=${encodeURIComponent(code)}`;

/** Where the worker goes after login: `/station`, carrying the code when there is one. */
export const stationPagePath = (code: string | null): string =>
  code ? `${WORKER_STATION_PATH}?${STATION_PARAM}=${encodeURIComponent(code)}` : WORKER_STATION_PATH;

/** Full URL printed in a station poster QR. */
export const stationLoginUrl = (origin: string, code: string): string =>
  `${origin.replace(/\/+$/, "")}${stationLoginPath(code)}`;
