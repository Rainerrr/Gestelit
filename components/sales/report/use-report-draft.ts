"use client";

import { useEffect } from "react";
import { hasContent, toDraft, type ReportDraft, type ReportState } from "./report-model";

/**
 * Report drafts (spec §4.4 States): one per customer in localStorage, so a failed or interrupted report is never
 * lost. Restored on reopen with "שחזרנו טיוטה · [מחיקה]". Every storage access is wrapped: private mode, blocked
 * storage or a thumbnail capture simply has no drafts.
 */

const PREFIX = "gestelit:sales:report-draft:";
/** Older drafts are stale (the call they describe is long over). */
const MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;

export function readDraft(clientRef: string | null | undefined): ReportDraft | null {
  if (!clientRef || typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(PREFIX + clientRef);
    if (!raw) return null;
    const draft = JSON.parse(raw) as ReportDraft;
    if (!draft || typeof draft !== "object" || typeof draft.savedAt !== "number" || Date.now() - draft.savedAt > MAX_AGE_MS) {
      window.localStorage.removeItem(PREFIX + clientRef);
      return null;
    }
    return hasContent(draft) ? draft : null;
  } catch {
    return null;
  }
}

export function writeDraft(state: ReportState) {
  if (!state.customer || typeof window === "undefined") return;
  try {
    if (hasContent(state)) window.localStorage.setItem(PREFIX + state.customer.client_ref, JSON.stringify(toDraft(state)));
    else window.localStorage.removeItem(PREFIX + state.customer.client_ref);
  } catch {
    // Storage blocked: the report still works, only without a draft.
  }
}

export function clearDraft(clientRef: string | null | undefined) {
  if (!clientRef || typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(PREFIX + clientRef);
  } catch {
    // ignore
  }
}

/** Saves the draft 400ms after the last change while the form is dirty (create mode only). */
export function useReportDraft(state: ReportState, enabled: boolean) {
  useEffect(() => {
    if (!enabled || !state.customer) return;
    const timer = setTimeout(() => writeDraft(state), 400);
    return () => clearTimeout(timer);
  }, [state, enabled]);
}
