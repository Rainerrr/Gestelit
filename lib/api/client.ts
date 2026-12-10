import type {
  ChecklistKind,
  Job,
  Report,
  ReportReason,
  ReportType,
  Station,
  StationChecklist,
  StationSelectionJobItem,
  StatusDefinition,
  StatusEvent,
  StatusEventState,
  Session,
  SessionAbandonReason,
  Worker,
  WorkerResumeSession,
} from "@/lib/types";
import type { StationWithOccupancy } from "@/lib/data/stations";
import { getWorkerCode } from "./auth-helpers";

async function handleResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    // Include message in error for better debugging
    const errorCode = payload.error ?? "REQUEST_FAILED";
    const errorMessage = payload.message ? `${errorCode}: ${payload.message}` : errorCode;
    throw new Error(errorMessage);
  }

  // Check content type to avoid parsing HTML as JSON
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    console.error("[api] Unexpected content type:", contentType);
    throw new Error("UNEXPECTED_CONTENT_TYPE");
  }

  return response.json();
}

/**
 * Create headers with worker authentication
 */
function createWorkerHeaders(): HeadersInit {
  const headers: HeadersInit = {
    "Content-Type": "application/json",
  };
  
  const workerCode = getWorkerCode();
  if (workerCode) {
    headers["X-Worker-Code"] = workerCode;
  }
  
  return headers;
}

export async function loginWorkerApi(workerCode: string) {
  const response = await fetch("/api/workers/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workerCode }),
  });
  const data = await handleResponse<{ worker: Worker }>(response);
  return data.worker;
}

export async function fetchWorkerActiveSessionApi(workerId: string) {
  try {
    const response = await fetch(
      `/api/workers/active-session?workerId=${encodeURIComponent(workerId)}`,
    );
    const payload = await response.json().catch(() => null);

    if (!response.ok) {
      console.warn(
        "[api] Failed to fetch active session for worker",
        payload?.error ?? response.statusText,
      );
      return null;
    }

    return (payload as { session: WorkerResumeSession | null } | null)
      ?.session ?? null;
  } catch (error) {
    console.error("[api] Active session request failed", error);
    return null;
  }
}

export async function fetchStationsApi(workerId: string) {
  const response = await fetch(
    `/api/stations?workerId=${encodeURIComponent(workerId)}`,
    {
      headers: createWorkerHeaders(),
    },
  );
  const data = await handleResponse<{ stations: Station[] }>(response);
  return data.stations;
}

export async function fetchStationsWithOccupancyApi(
  workerId: string,
): Promise<StationWithOccupancy[]> {
  const response = await fetch(
    `/api/stations/with-occupancy?workerId=${encodeURIComponent(workerId)}`,
    {
      headers: createWorkerHeaders(),
    },
  );
  return handleResponse<StationWithOccupancy[]>(response);
}

/**
 * Fetch job item counts for all stations assigned to a worker.
 * Returns a map of station IDs to uncompleted job item counts.
 */
export async function fetchStationJobItemCountsApi(
  workerId: string,
): Promise<Record<string, number>> {
  const response = await fetch(
    `/api/stations/job-item-counts?workerId=${encodeURIComponent(workerId)}`,
    {
      headers: createWorkerHeaders(),
    },
  );
  const data = await handleResponse<{ counts: Record<string, number> }>(response);
  return data.counts;
}

/**
 * Job item data returned from station job items endpoint.
 */
export type JobItemAtStation = {
  id: string;
  jobId: string;
  jobNumber: string;
  customerName: string | null;
  name: string;
  plannedQuantity: number;
  completedGood: number;
  completedScrap: number;
  jobItemStepId: string;
};

/**
 * Fetch all job items available at a specific station.
 * Used for station-first selection flow.
 */
export async function fetchJobItemsAtStationApi(
  stationId: string,
): Promise<JobItemAtStation[]> {
  const response = await fetch(
    `/api/stations/${encodeURIComponent(stationId)}/job-items`,
    {
      headers: createWorkerHeaders(),
    },
  );
  const data = await handleResponse<{ jobItems: JobItemAtStation[] }>(response);
  return data.jobItems;
}

/**
 * Fetch stations that are BOTH assigned to the worker AND part of the job's job_items.
 * This implements the intersection permission model for production line jobs.
 *
 * Returns:
 * - List of allowed stations with occupancy info
 * - Throws JOB_NOT_CONFIGURED if job has no job_items (legacy job)
 */
export async function fetchAllowedStationsForJobApi(
  jobId: string,
  workerId: string,
): Promise<StationWithOccupancy[]> {
  const response = await fetch(
    `/api/jobs/${encodeURIComponent(jobId)}/allowed-stations?workerId=${encodeURIComponent(workerId)}`,
    {
      headers: createWorkerHeaders(),
    },
  );
  return handleResponse<StationWithOccupancy[]>(response);
}

/**
 * Fetch job items structured for station selection UI.
 * Returns job items with pipeline stations, worker assignment flags, and occupancy.
 */
export async function fetchStationSelectionForJobApi(
  jobId: string,
  workerId: string,
): Promise<{ jobItems: StationSelectionJobItem[] }> {
  const response = await fetch(
    `/api/jobs/${encodeURIComponent(jobId)}/station-selection?workerId=${encodeURIComponent(workerId)}`,
    {
      headers: createWorkerHeaders(),
    },
  );
  return handleResponse<{ jobItems: StationSelectionJobItem[] }>(response);
}

/**
 * Validate that a job exists in the database.
 * Returns the job if found, or exists: false if not.
 */
export async function validateJobApi(
  jobNumber: string,
): Promise<{ exists: boolean; job?: Job; reason?: "JOB_NOT_RELEASED" }> {
  const response = await fetch(
    `/api/jobs/validate?jobNumber=${encodeURIComponent(jobNumber)}`,
    {
      headers: createWorkerHeaders(),
    },
  );
  const data = await handleResponse<{ exists: boolean; job?: Job; reason?: "JOB_NOT_RELEASED" }>(response);
  return data;
}

/**
 * Create a new session with worker and station.
 * Job binding is now optional - if not provided, job will be bound when entering production.
 */
export async function createSessionApi(
  workerId: string,
  stationId: string,
  jobId: string | null,
  instanceId?: string,
): Promise<Session> {
  const response = await fetch("/api/sessions", {
    method: "POST",
    headers: createWorkerHeaders(),
    body: JSON.stringify({ workerId, stationId, jobId, instanceId }),
  });
  const data = await handleResponse<{ session: Session }>(response);
  return data.session;
}

/**
 * @deprecated Use getOrCreateJobApi + createSessionApi instead.
 * Legacy function that combines job lookup and session creation.
 */
export async function createJobSessionApi(
  workerId: string,
  stationId: string,
  jobNumber: string,
  instanceId?: string,
) {
  const response = await fetch("/api/jobs", {
    method: "POST",
    headers: createWorkerHeaders(),
    body: JSON.stringify({ workerId, stationId, jobNumber, instanceId }),
  });
  const data = await handleResponse<{ job: Job; session: Session }>(response);
  return data;
}

export async function takeoverSessionApi(
  sessionId: string,
  instanceId: string,
): Promise<{ success: boolean }> {
  const response = await fetch("/api/sessions/takeover", {
    method: "POST",
    headers: createWorkerHeaders(),
    body: JSON.stringify({ sessionId, instanceId }),
  });
  return handleResponse<{ success: boolean }>(response);
}

export async function fetchChecklistApi(
  stationId: string,
  kind: ChecklistKind,
) {
  const response = await fetch(
    `/api/checklists?stationId=${encodeURIComponent(stationId)}&kind=${kind}`,
  );
  const data = await handleResponse<{ checklist: StationChecklist | null }>(
    response,
  );
  return data.checklist;
}

type ChecklistResponseInput = {
  item_id: string;
  value_bool?: boolean;
  value_text?: string | null;
};

export async function submitChecklistResponsesApi(
  sessionId: string,
  stationId: string,
  kind: ChecklistKind,
  responses: ChecklistResponseInput[],
) {
  const response = await fetch("/api/checklists/responses", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId, stationId, kind, responses }),
  });
  const data = await handleResponse<{ ok: boolean; session?: Session }>(
    response,
  );
  return data;
}

export async function startStatusEventApi(options: {
  sessionId: string;
  statusDefinitionId: StatusEventState;
  stationReasonId?: string | null;
  note?: string | null;
  imageUrl?: string | null;
  reportId?: string | null;
}): Promise<StatusEvent> {
  const response = await fetch("/api/status-events", {
    method: "POST",
    headers: createWorkerHeaders(),
    body: JSON.stringify({
      sessionId: options.sessionId,
      statusDefinitionId: options.statusDefinitionId,
      stationReasonId: options.stationReasonId,
      note: options.note,
      imageUrl: options.imageUrl,
      reportId: options.reportId,
    }),
  });
  const data = await handleResponse<{ event: StatusEvent }>(response);
  return data.event;
}

export async function fetchStationStatusesApi(
  stationId: string,
): Promise<StatusDefinition[]> {
  const response = await fetch(
    `/api/statuses?stationId=${encodeURIComponent(stationId)}`,
  );
  const data = await handleResponse<{ statuses: StatusDefinition[] }>(response);
  return data.statuses ?? [];
}

export async function completeSessionApi(sessionId: string) {
  const response = await fetch("/api/sessions/complete", {
    method: "POST",
    headers: createWorkerHeaders(),
    body: JSON.stringify({ sessionId }),
  });
  await handleResponse(response);
}

export async function abandonSessionApi(
  sessionId: string,
  reason: SessionAbandonReason = "worker_choice",
) {
  const response = await fetch("/api/sessions/abandon", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId, reason }),
  });
  await handleResponse(response);
}

export async function validateJobExistsApi(
  jobNumber: string,
): Promise<boolean> {
  try {
    const response = await fetch(
      `/api/jobs/validate?jobNumber=${encodeURIComponent(jobNumber)}`,
    );
    if (!response.ok) {
      return false;
    }
    const data = await response.json();
    return data.exists === true;
  } catch {
    return false;
  }
}

// Unified Reports API
export async function createReportApi(input: {
  type: ReportType;
  stationId?: string;
  sessionId?: string;
  stationReasonId?: string;
  reportReasonId?: string;
  description?: string;
  image?: File | null;
  workerId?: string;
  statusEventId?: string;
  skipStatusEventLookup?: boolean;
}): Promise<Report> {
  const formData = new FormData();
  formData.append("type", input.type);
  if (input.stationId) {
    formData.append("stationId", input.stationId);
  }
  if (input.sessionId) {
    formData.append("sessionId", input.sessionId);
  }
  if (input.stationReasonId) {
    formData.append("stationReasonId", input.stationReasonId);
  }
  if (input.reportReasonId) {
    formData.append("reportReasonId", input.reportReasonId);
  }
  if (input.description) {
    formData.append("description", input.description);
  }
  if (input.image) {
    formData.append("image", input.image);
  }
  if (input.workerId) {
    formData.append("workerId", input.workerId);
  }
  if (input.statusEventId) {
    formData.append("statusEventId", input.statusEventId);
  }
  if (input.skipStatusEventLookup) {
    formData.append("skipStatusEventLookup", "true");
  }

  const response = await fetch("/api/reports", {
    method: "POST",
    body: formData,
  });
  const data = await handleResponse<{ report: Report }>(response);
  return data.report;
}

export async function fetchReportReasonsApi(): Promise<ReportReason[]> {
  const response = await fetch("/api/reports/reasons");
  const data = await handleResponse<{ reasons: ReportReason[] }>(response);
  return data.reasons ?? [];
}

/**
 * Atomically creates a status event and report together.
 * If report creation fails, the status event is rolled back.
 */
export async function createStatusEventWithReportApi(input: {
  sessionId: string;
  statusDefinitionId: string;
  reportType: ReportType;
  stationId?: string;
  stationReasonId?: string;
  reportReasonId?: string;
  description?: string;
  image?: File | null;
  workerId?: string;
}): Promise<{ event: StatusEvent; report: Report }> {
  const formData = new FormData();
  formData.append("sessionId", input.sessionId);
  formData.append("statusDefinitionId", input.statusDefinitionId);
  formData.append("reportType", input.reportType);

  if (input.stationId) {
    formData.append("stationId", input.stationId);
  }
  if (input.stationReasonId) {
    formData.append("stationReasonId", input.stationReasonId);
  }
  if (input.reportReasonId) {
    formData.append("reportReasonId", input.reportReasonId);
  }
  if (input.description) {
    formData.append("description", input.description);
  }
  if (input.image) {
    formData.append("image", input.image);
  }
  if (input.workerId) {
    formData.append("workerId", input.workerId);
  }

  const response = await fetch("/api/status-events/with-report", {
    method: "POST",
    headers: {
      "X-Worker-Code": getWorkerCode() ?? "",
    },
    body: formData,
  });
  return handleResponse<{ event: StatusEvent; report: Report }>(response);
}

// ============================================
// PRODUCTION PIPELINE API
// ============================================

export type PipelineNeighborStation = {
  id: string;
  name: string;
  code: string;
  position: number;
  isTerminal: boolean;
  goodReported: number;
  scrapReported: number;
  occupiedBy: string | null;
};

export type SessionPipelineContext = {
  isProductionLine: boolean;
  isSingleStation: boolean;
  currentPosition: number;
  totalSteps: number;
  isTerminal: boolean;
  prevStation: PipelineNeighborStation | null;
  nextStation: PipelineNeighborStation | null;
  jobItem: {
    id: string;
    name: string;
    plannedQuantity: number;
  } | null;
};

/**
 * Fetch the production pipeline context for a session.
 * Returns neighboring stations, WIP balances, and position info.
 */
export async function fetchSessionPipelineContextApi(
  sessionId: string,
): Promise<SessionPipelineContext> {
  const response = await fetch(
    `/api/sessions/pipeline?sessionId=${encodeURIComponent(sessionId)}`,
    {
      headers: createWorkerHeaders(),
    },
  );
  const data = await handleResponse<{ context: SessionPipelineContext }>(response);
  return data.context;
}

// Scrap report type for session scrap section
export type SessionScrapReport = {
  id: string;
  description: string;
  image_url?: string | null;
  created_at: string;
  status: "new" | "approved";
};

/**
 * Fetch scrap reports for a specific session.
 * Used by the ScrapSection component on the work page.
 */
export async function fetchSessionScrapReportsApi(
  sessionId: string,
): Promise<SessionScrapReport[]> {
  const response = await fetch(
    `/api/sessions/scrap-reports?sessionId=${encodeURIComponent(sessionId)}`,
    {
      headers: createWorkerHeaders(),
    },
  );
  const data = await handleResponse<{ reports: SessionScrapReport[] }>(response);
  return data.reports ?? [];
}

// ============================================
// JOB SELECTION API (Deferred Job Selection)
// ============================================

export type AvailableJob = {
  id: string;
  jobNumber: string;
  clientName: string | null;
  description: string | null;
  jobItemCount: number;
};

export type AvailableJobItem = {
  id: string;
  jobId: string;
  name: string;
  plannedQuantity: number;
  completedGood: number;
  completedScrap: number;
  remaining: number;
  jobItemStepId: string;
};

/**
 * Fetch jobs that have active job items for a specific station.
 * Used when worker enters production and needs to select a job.
 */
export async function fetchAvailableJobsForStationApi(
  stationId: string,
): Promise<AvailableJob[]> {
  const response = await fetch(
    `/api/stations/${encodeURIComponent(stationId)}/available-jobs`,
    {
      headers: createWorkerHeaders(),
    },
  );
  const data = await handleResponse<{ jobs: AvailableJob[] }>(response);
  return data.jobs;
}

/**
 * Fetch job items for a specific job at a specific station.
 * Used when worker selects a job and needs to choose a job item.
 */
export async function fetchJobItemsForStationJobApi(
  stationId: string,
  jobId: string,
): Promise<AvailableJobItem[]> {
  const response = await fetch(
    `/api/stations/${encodeURIComponent(stationId)}/jobs/${encodeURIComponent(jobId)}/job-items`,
    {
      headers: createWorkerHeaders(),
    },
  );
  const data = await handleResponse<{ jobItems: AvailableJobItem[] }>(response);
  return data.jobItems;
}

export type JobItemBindingResponse = {
  session: Session;
  /** Non-null when bind/unbind split an open status event (see bind-job-item/route.ts). */
  newStatusEventId: string | null;
};

/**
 * Bind a job item to an existing session.
 * Called when worker enters production and selects a job + job item.
 * If an open status event had a different job_item_id, the RPC splits it
 * and returns the id of the continuation event — the caller MUST update
 * its currentStatusEventId to this value.
 */
export async function bindJobItemToSessionApi(
  sessionId: string,
  jobId: string,
  jobItemId: string,
  jobItemStepId: string,
): Promise<JobItemBindingResponse> {
  const response = await fetch("/api/sessions/bind-job-item", {
    method: "POST",
    headers: createWorkerHeaders(),
    body: JSON.stringify({
      sessionId,
      jobId,
      jobItemId,
      jobItemStepId,
    }),
  });
  return handleResponse<JobItemBindingResponse>(response);
}

/**
 * Unbind the current job item from a session.
 * Clears all job item context and stops the timer. May split an open event.
 */
export async function unbindJobItemFromSessionApi(
  sessionId: string,
): Promise<JobItemBindingResponse> {
  const response = await fetch("/api/sessions/unbind-job-item", {
    method: "POST",
    headers: createWorkerHeaders(),
    body: JSON.stringify({ sessionId }),
  });
  return handleResponse<JobItemBindingResponse>(response);
}

/**
 * Fetch accumulated time for a job item within a session.
 * Returns accumulated seconds from completed status events
 * plus the current segment start for live timer calculation.
 */
export async function fetchJobItemTimerApi(
  sessionId: string,
  jobItemId: string,
): Promise<{ accumulatedSeconds: number; segmentStart: string | null }> {
  const params = new URLSearchParams({ sessionId, jobItemId });
  const response = await fetch(`/api/sessions/job-item-timer?${params}`, {
    headers: createWorkerHeaders(),
  });
  return handleResponse<{ accumulatedSeconds: number; segmentStart: string | null }>(response);
}

// ============================================
// QUANTITY REPORTING API (End of Production)
// ============================================

export type EndProductionResult = {
  success: boolean;
  newStatusEvent: StatusEvent;
};

/**
 * End a production status event with quantity reporting.
 * Atomically records quantities, ends the current status event,
 * and transitions to the next status.
 */
export async function endProductionStatusApi(options: {
  sessionId: string;
  statusEventId: string;
  quantityGood: number;
  quantityScrap: number;
  nextStatusId: string;
}): Promise<EndProductionResult> {
  const response = await fetch("/api/status-events/end-production", {
    method: "POST",
    headers: createWorkerHeaders(),
    body: JSON.stringify({
      sessionId: options.sessionId,
      statusEventId: options.statusEventId,
      quantityGood: options.quantityGood,
      quantityScrap: options.quantityScrap,
      nextStatusId: options.nextStatusId,
    }),
  });
  return handleResponse<EndProductionResult>(response);
}

// ============================================
// FIRST PRODUCT APPROVAL API (Per-step, per-session)
// ============================================

export type FirstProductApprovalStatus = {
  /** Whether approval is required for this session's job item step */
  required: boolean;
  /** Current status of the approval */
  status: "not_required" | "needs_submission" | "pending" | "approved";
  /** If there's a pending (not yet approved) report */
  pendingReport: Report | null;
  /** If approved, the approved report */
  approvedReport: Report | null;
};

/**
 * Check first product approval status for a session.
 * Returns whether approval is required and current status.
 */
export async function checkFirstProductApprovalApi(
  sessionId: string,
): Promise<FirstProductApprovalStatus> {
  const response = await fetch(
    `/api/sessions/${encodeURIComponent(sessionId)}/first-product-approval`,
    {
      headers: createWorkerHeaders(),
    },
  );
  return handleResponse<FirstProductApprovalStatus>(response);
}

/**
 * Submit a first product approval request for a session.
 */
export async function submitFirstProductApprovalApi(input: {
  sessionId: string;
  description?: string;
  image?: File | null;
}): Promise<{ success: boolean; report: Report; status: "pending" }> {
  const formData = new FormData();

  if (input.description) {
    formData.append("description", input.description);
  }
  if (input.image) {
    formData.append("image", input.image);
  }

  const response = await fetch(
    `/api/sessions/${encodeURIComponent(input.sessionId)}/first-product-approval`,
    {
      method: "POST",
      headers: {
        "X-Worker-Code": getWorkerCode() ?? "",
      },
      body: formData,
    },
  );
  return handleResponse<{ success: boolean; report: Report; status: "pending" }>(response);
}

// ============================================
// SESSION TOTALS API
// ============================================

export type SessionTotals = {
  good: number;
  scrap: number;
  jobItemId: string | null;
};

/**
 * Fetch current job item totals for a session.
 * Totals are derived from status_events (single source of truth).
 *
 * Used to sync work page context with database state on resume.
 */
export async function fetchSessionTotalsApi(
  sessionId: string,
): Promise<SessionTotals> {
  const response = await fetch(
    `/api/sessions/${encodeURIComponent(sessionId)}/totals`,
    {
      headers: createWorkerHeaders(),
    },
  );
  return handleResponse<SessionTotals>(response);
}

