import type { PortalUser } from "./portal-session";
import type { SafeJsonResponse } from "@/lib/utils/safe-json";

/**
 * Pure state machine behind PortalContext. One failed poll must never lock a
 * signed-in person out: the last known user is kept, consecutive failures are
 * counted, and only a 200 response with `user: null` means signed out.
 */
export type PortalRefreshState = {
  user: PortalUser | null;
  /** True once the server gave a definitive answer (a user or signed out). */
  resolved: boolean;
  consecutiveFailures: number;
};

export type PortalRefreshOutcome =
  | { kind: "user"; user: PortalUser }
  | { kind: "signed-out" }
  | { kind: "failure" };

export type PortalConnection = "ok" | "reconnecting" | "blocked";

export const INITIAL_PORTAL_STATE: PortalRefreshState = {
  user: null,
  resolved: false,
  consecutiveFailures: 0,
};

/** Failures before a person with no known session sees the blocking error. */
export const BLOCKING_FAILURE_THRESHOLD = 2;

export function classifySessionResponse(
  result: Pick<SafeJsonResponse, "status" | "data">,
): PortalRefreshOutcome {
  if (result.status !== 200 || !result.data || !("user" in result.data))
    return { kind: "failure" };
  const user = result.data.user;
  if (user === null) return { kind: "signed-out" };
  if (
    user &&
    typeof user === "object" &&
    typeof (user as PortalUser).id === "string" &&
    typeof (user as PortalUser).portal_role === "string"
  )
    return { kind: "user", user: user as PortalUser };
  return { kind: "failure" };
}

export function nextPortalState(
  previous: PortalRefreshState,
  outcome: PortalRefreshOutcome,
): PortalRefreshState {
  if (outcome.kind === "user")
    return { user: outcome.user, resolved: true, consecutiveFailures: 0 };
  if (outcome.kind === "signed-out")
    return { user: null, resolved: true, consecutiveFailures: 0 };
  return { ...previous, consecutiveFailures: previous.consecutiveFailures + 1 };
}

export function portalConnection(state: PortalRefreshState): PortalConnection {
  if (state.consecutiveFailures === 0) return "ok";
  if (state.user) return "reconnecting";
  return state.consecutiveFailures >= BLOCKING_FAILURE_THRESHOLD
    ? "blocked"
    : "reconnecting";
}

/** Still waiting for the first answer (and not yet blocked). */
export function portalLoading(state: PortalRefreshState) {
  return !state.resolved && portalConnection(state) !== "blocked";
}

/**
 * Delay before the next retry after `failures` consecutive failures:
 * 2 s, 4 s, 8 s, 16 s, then every 30 s. `jitter` in [0, 1) adds up to 20 %.
 */
export function refreshRetryDelayMs(failures: number, jitter = 0) {
  if (failures <= 0) return 0;
  const base = Math.min(30_000, 2_000 * 2 ** (failures - 1));
  return Math.round(base * (1 + 0.2 * Math.min(Math.max(jitter, 0), 0.999)));
}
