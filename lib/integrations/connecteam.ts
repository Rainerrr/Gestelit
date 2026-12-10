/**
 * Connecteam time-clock adapter (plan 4.2, H2/N1) — INTERFACE ONLY.
 *
 * There is no API access yet (prerequisites C1-C3: Hila's pilot must include the
 * time-clock API). The HTTP client is deliberately not written: endpoint paths,
 * auth header and response shape must come from Connecteam's official API
 * documentation for the pilot account, not from guesses.
 *
 * What exists now:
 *  - the normalised entry shape every source maps to (also used by the CSV import),
 *  - `isConnecteamEnabled` / `getConnecteamSource`: the cron route stays disabled
 *    unless CONNECTEAM_API_KEY is set,
 *  - a placeholder source that fails loudly with ConnecteamNotImplementedError,
 *  - `toAttendanceRows`: mapping entries to worker_attendance rows via
 *    workers.external_hr_id (shared with the CSV path).
 *
 * To finish once access exists: replace PendingConnecteamSource with a class
 * whose fetchClockEntries calls the documented time-clock endpoint and maps each
 * activity to ExternalClockEntry. Nothing else (cron, upsert, reconciliation)
 * needs to change.
 */

export type ExternalClockEntry = {
  /** Stable id of the punch in the external system; upsert key with source. */
  externalId: string;
  /** Employee id in the external system; matched to workers.external_hr_id. */
  externalHrId: string;
  clockInAt: string;
  clockOutAt: string | null;
  /** Presence check result from the external system (NFC / geofence), when provided. */
  locationOk?: boolean | null;
};

export type ClockRange = { from: string; to: string };

export interface ConnecteamTimeSource {
  readonly name: "connecteam";
  fetchClockEntries(range: ClockRange): Promise<ExternalClockEntry[]>;
}

export class ConnecteamNotImplementedError extends Error {
  constructor() {
    super("CONNECTEAM_ADAPTER_NOT_IMPLEMENTED");
    this.name = "ConnecteamNotImplementedError";
  }
}

type Env = Record<string, string | undefined>;

export const isConnecteamEnabled = (env: Env = process.env): boolean =>
  Boolean(env.CONNECTEAM_API_KEY && env.CONNECTEAM_API_KEY.trim().length > 0);

class PendingConnecteamSource implements ConnecteamTimeSource {
  readonly name = "connecteam" as const;
  async fetchClockEntries(range: ClockRange): Promise<ExternalClockEntry[]> {
    void range;
    throw new ConnecteamNotImplementedError();
  }
}

/** Returns null when the integration is not configured (the normal state today). */
export const getConnecteamSource = (env: Env = process.env): ConnecteamTimeSource | null =>
  isConnecteamEnabled(env) ? new PendingConnecteamSource() : null;

export type AttendanceInsertRow = {
  worker_id: string;
  work_date: string;
  clock_in_at: string;
  clock_out_at: string | null;
  source: "connecteam" | "csv";
  external_id: string;
  location_ok: boolean | null;
  import_batch: string | null;
};

const israelDate = (iso: string) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));

/** Map normalised entries to attendance rows; entries for unknown employees are returned separately. */
export const toAttendanceRows = (
  entries: ExternalClockEntry[],
  workerIdByHrId: Map<string, string>,
  source: "connecteam" | "csv",
  importBatch: string | null,
): { rows: AttendanceInsertRow[]; unmatched: ExternalClockEntry[] } => {
  const rows: AttendanceInsertRow[] = [];
  const unmatched: ExternalClockEntry[] = [];
  for (const entry of entries) {
    const workerId = workerIdByHrId.get(entry.externalHrId);
    if (!workerId) {
      unmatched.push(entry);
      continue;
    }
    rows.push({
      worker_id: workerId,
      work_date: israelDate(entry.clockInAt),
      clock_in_at: entry.clockInAt,
      clock_out_at: entry.clockOutAt,
      source,
      external_id: entry.externalId,
      location_ok: entry.locationOk ?? null,
      import_batch: importBatch,
    });
  }
  return { rows, unmatched };
};
