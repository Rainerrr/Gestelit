"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { SimilarActivityDialog, similarActivity } from "@/components/sales/report/similar-activity-dialog";
import type { SimilarActivity } from "@/lib/data/sales-similar";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { SalesApiError } from "@/lib/sales/fetcher";
import { eventTypeLabel, isChannelType, outcomeLabel } from "@/lib/sales/labels";
import { touchLabel as formatTouch } from "@/lib/sales/format";
import { reportHref, type ReportParams } from "@/lib/sales/overlay-links";
import { useSalesSession } from "@/lib/sales/use-sales-session";
import { useSalesResource } from "@/lib/sales/fetcher";
import { getOwnActivity, listActivities, type ActivityView } from "@/lib/sales/data/activity";
import { getClientProfile } from "@/lib/sales/data/clients";
import { findCustomerByRef, type Hit } from "@/lib/sales/data/search";
import { rememberRecentCustomer } from "@/lib/sales/data/recent-customers";
import { InlineError, SkeletonRows } from "@/components/sales/ui/states";
import { useToast } from "@/components/sales/ui/toast";
import { useOnline } from "@/components/sales/ui/use-breakpoint";
import { tokens } from "@/components/sales/ui/tokens";
import { NewClientSheet } from "./new-client-sheet";
import { ReportCustomerField } from "./report-customer-field";
import { TypeSegment } from "./type-segment";
import { OutcomeGrid } from "./outcome-grid";
import { OutcomeInlineField } from "./outcome-inline-field";
import { VoiceNote } from "./voice-note";
import { MoreDetails } from "./more-details";
import { SendButton } from "./send-button";
import { useTranscription } from "./use-transcription";
import { hintsFromText, mergeHints, summarizeNote, type ReportHints } from "./report-ai";
import { clearDraft, readDraft, useReportDraft, writeDraft } from "./use-report-draft";
import { saveReportEdit, sendErrorText, submitReport } from "./submit-report";
import {
  appendTranscript,
  applyOutcome,
  dayPhrase,
  dirtyKey,
  emptyReport,
  followUpDateFor,
  fromDraft,
  hasContent,
  LAST_TYPE_KEY,
  missingStep,
  OUTCOME_DATE_FIELDS,
  reportFromActivity,
  sendLabel,
  setFollowUp,
  setNote,
  setType,
  type FollowUpChoice,
  type ReportState,
} from "./report-model";

/**
 * The quick report (spec §4.4, §5). Rendered by QuickReportSheet (sheet) and /sales/report (page).
 *
 * Layout contract with the frame: two siblings, a scrolling body (`flex-1 min-h-0 overflow-y-auto` in the sheet) and a
 * sticky footer. Order: לקוח → סוג → מה קרה? (+ one inline field) → הערה + 🎙 → פרטים נוספים. The send button names
 * what is missing. Drafts are kept per customer; nothing is lost on an error or while offline.
 */

export type QuickReportResult = {
  activityId: string;
  clientRef: string | null;
  customerName: string;
  /** "שיחה 3" when known. */
  touchLabel: string | null;
};

export type QuickReportFormProps = {
  /** From the URL: client (client_ref), type, resolves, edit, voice. */
  params: ReportParams;
  /** "sheet" inside QuickReportSheet; "page" on /sales/report. */
  variant: "sheet" | "page";
  /** Tells the frame whether closing needs the "לצאת בלי לשמור?" confirm. */
  onDirtyChange?: (dirty: boolean) => void;
  /** After a successful send/save. The frame closes (sheet) or routes to /sales (page). */
  onSent?: (result: QuickReportResult) => void;
  /** Desktop footer "ביטול". */
  onCancel?: () => void;
};

function readLastType(fallback?: string | null) {
  if (isChannelType(fallback)) return fallback;
  try {
    const stored = window.localStorage.getItem(LAST_TYPE_KEY);
    return isChannelType(stored) ? stored : "call";
  } catch {
    return "call";
  }
}

function rememberType(type: string) {
  if (!isChannelType(type)) return;
  try {
    window.localStorage.setItem(LAST_TYPE_KEY, type);
  } catch {
    // ignore
  }
}

type TouchInfo = { rows: ActivityView[]; complete: boolean; source: "feed" | "profile" };

const sectionLabel = "text-[14px] font-medium";

export function QuickReportForm({ params, variant, onDirtyChange, onSent, onCancel }: QuickReportFormProps) {
  const session = useSalesSession();
  const router = useRouter();
  const { toast } = useToast();
  const online = useOnline();
  const baseId = useId();
  const mode: "create" | "edit" = params.edit ? "edit" : "create";

  const [state, setState] = useState<ReportState>(() => emptyReport(readLastType(params.type)));
  const [baselineKey, setBaselineKey] = useState(() =>
    dirtyKey({ ...emptyReport(readLastType(params.type)), customer: params.client ? ({ client_ref: params.client } as Hit) : null }),
  );
  const [files, setFiles] = useState<File[]>([]);
  const [resolvingCustomer, setResolvingCustomer] = useState(Boolean(params.client) && mode === "create");
  const [editLoad, setEditLoad] = useState<{ status: "idle" | "loading" | "ready" | "forbidden" | "error"; row: ActivityView | null }>(
    { status: mode === "edit" ? "loading" : "idle", row: null },
  );
  const [editAttempt, setEditAttempt] = useState(0);
  const [draftRestored, setDraftRestored] = useState(false);
  const [previous, setPrevious] = useState<SimilarActivity | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null | false>(false);
  const [hints, setHints] = useState<ReportHints | null>(null);
  const [highlightKey, setHighlightKey] = useState(0);
  const [tidying, setTidying] = useState(false);
  const [newClientName, setNewClientName] = useState<string | null>(null);

  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  });
  const voiceStartedRef = useRef(false);
  const customerLabelId = `${baseId}-customer`;
  const typeLabelId = `${baseId}-type`;
  const outcomeLabelId = `${baseId}-outcome`;
  const noteLabelId = `${baseId}-note`;

  /* ---------- Voice ---------- */

  const handleTranscript = useCallback((text: string) => {
    const current = stateRef.current;
    setState((prev) => appendTranscript(prev, text));
    setHighlightKey((value) => value + 1);
    const local = hintsFromText(text);
    const keep = (value: ReportHints): ReportHints | null => {
      const outcome = value.outcome && value.outcome !== stateRef.current.outcome ? value.outcome : null;
      const callbackDate = value.callbackDate && value.callbackDate !== stateRef.current.followUpDate ? value.callbackDate : null;
      return outcome || callbackDate ? { outcome, callbackDate } : null;
    };
    if (!session.canAskAi) {
      setHints(keep(local));
      return;
    }
    summarizeNote({ rawNote: text, eventType: current.type, customerName: current.customer?.name })
      .then((ai) => setHints(keep(mergeHints(local, ai))), () => setHints(keep(local)));
  }, [session.canAskAi]);

  const voice = useTranscription({ onText: handleTranscript });

  /* ---------- Customer ---------- */

  const fixOwnership = useCallback((hit: Hit): Hit => {
    // The profile fallback of findCustomerByRef cannot tell ownership; the owner's name can.
    if (!hit.is_mine && !hit.owner_id && hit.owner_name && session.user?.full_name && hit.owner_name === session.user.full_name)
      return { ...hit, is_mine: true };
    return hit;
  }, [session.user?.full_name]);

  const selectCustomer = useCallback((hit: Hit | null, options: { startVoice?: boolean } = {}) => {
    if (!hit) {
      setState((prev) => ({ ...prev, customer: null }));
      setDraftRestored(false);
      return;
    }
    const customer = fixOwnership(hit);
    const current = stateRef.current;
    const draft = mode === "create" && !hasContent(current) ? readDraft(customer.client_ref) : null;
    if (draft) {
      setState(fromDraft(draft, customer));
      setDraftRestored(true);
    } else {
      setState((prev) => ({ ...prev, customer }));
      setDraftRestored(false);
    }
    if (options.startVoice !== false && params.voice && !voiceStartedRef.current && mode === "create") {
      voiceStartedRef.current = true;
      void voice.start();
    }
  }, [fixOwnership, mode, params.voice, voice]);

  // ?client= prefill (create mode).
  const selectRef = useRef(selectCustomer);
  useEffect(() => {
    selectRef.current = selectCustomer;
  });
  useEffect(() => {
    if (mode !== "create" || !params.client) return;
    const controller = new AbortController();
    findCustomerByRef(params.client, controller.signal).then(
      (hit) => {
        if (controller.signal.aborted) return;
        setResolvingCustomer(false);
        if (hit) selectRef.current(hit);
      },
      () => {
        if (!controller.signal.aborted) setResolvingCustomer(false);
      },
    );
    return () => controller.abort();
  }, [mode, params.client]);

  // ?edit= (only rows the viewer logged).
  useEffect(() => {
    if (mode !== "edit" || !params.edit) return;
    const controller = new AbortController();
    getOwnActivity(params.edit, controller.signal).then(
      (row) => {
        if (controller.signal.aborted) return;
        if (!row || !row.canEdit) {
          setEditLoad({ status: "forbidden", row: null });
          return;
        }
        const loaded = reportFromActivity(row);
        setState(loaded);
        setBaselineKey(dirtyKey(loaded));
        setEditLoad({ status: "ready", row });
      },
      () => {
        if (!controller.signal.aborted) setEditLoad({ status: "error", row: null });
      },
    );
    return () => controller.abort();
  }, [mode, params.edit, editAttempt]);

  /* ---------- Touch number + contact suggestions ---------- */

  const customer = state.customer;
  const touchSource: TouchInfo["source"] | null = customer ? (session.isManager || customer.is_mine ? "feed" : "profile") : null;
  const touches = useSalesResource<TouchInfo>(
    customer && touchSource && !session.loading ? `report-touch:${customer.client_ref}:${touchSource}:${session.isManager ? "m" : "r"}` : null,
    async (signal) => {
      if (!customer) return { rows: [], complete: true, source: "feed" };
      if (touchSource === "feed") {
        const list = await listActivities({ scope: session.isManager ? "team" : "my-customers", client: customer.client_ref, pageSize: 50, summary: false }, signal);
        return { rows: list.rows, complete: list.rows.length >= list.total, source: "feed" };
      }
      const profile = await getClientProfile(customer.client_ref, { limit: 50 }, signal);
      return { rows: profile.activities.rows, complete: profile.activities.rows.length >= profile.activities.count, source: "profile" };
    },
  );

  const nextTouchLabel = useMemo(() => {
    if (mode === "edit" || !touches.data || !customer) return null;
    const ofType = touches.data.rows.filter((row) => row.type === state.type);
    const max = ofType.reduce((value, row) => Math.max(value, row.touchNo ?? 0), 0);
    if (max > 0) return formatTouch(state.type, max + 1);
    if (ofType.length === 0 && touches.data.complete) return formatTouch(state.type, 1);
    return null;
  }, [mode, touches.data, customer, state.type]);

  const contactSuggestions = useMemo(() => {
    if (!touches.data || touches.data.source !== "feed") return [];
    const names = new Set<string>();
    for (const row of touches.data.rows) if (row.contactPerson?.trim()) names.add(row.contactPerson.trim());
    return [...names].slice(0, 8);
  }, [touches.data]);

  /* ---------- Dirty + draft ---------- */

  const dirty = dirtyKey(state) !== baselineKey || files.length > 0;
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useReportDraft(state, mode === "create" && dirty);

  /* ---------- Handlers ---------- */

  const update = (patch: Partial<ReportState>) => setState((prev) => ({ ...prev, ...patch }));
  const handleFollowUp = (fromOutcome: boolean) => (choice: FollowUpChoice | null, date: string | null) =>
    setState((prev) => setFollowUp(prev, choice, date, fromOutcome));

  const handleDiscardDraft = () => {
    clearDraft(state.customer?.client_ref);
    setState((prev) => ({ ...emptyReport(prev.type), customer: prev.customer }));
    setDraftRestored(false);
    setHints(null);
  };

  const handleAcceptHints = () => {
    if (!hints) return;
    setState((prev) => {
      let next = prev;
      if (hints.outcome && prev.outcome !== hints.outcome) next = applyOutcome(next, hints.outcome);
      if (hints.callbackDate) {
        const fromOutcome = Boolean(next.outcome && OUTCOME_DATE_FIELDS.includes(next.outcome));
        const choice = (["1", "2", "3", "7"] as FollowUpChoice[]).find((item) => followUpDateFor(item) === hints.callbackDate) ?? "date";
        next = setFollowUp(next, choice, hints.callbackDate, fromOutcome);
      }
      return next;
    });
    setHints(null);
  };

  const handleTidy = async () => {
    const previous = state.note;
    if (!previous.trim()) return;
    setTidying(true);
    try {
      const result = await summarizeNote({ rawNote: previous, eventType: state.type, customerName: state.customer?.name });
      if (!result.summary) throw new Error("EMPTY");
      setState((prev) => setNote(prev, result.summary as string));
      toast({ text: "הטקסט סודר", actions: [{ label: "ביטול", onClick: () => setState((prev) => ({ ...prev, note: previous, noteTouched: true })) }] });
    } catch {
      toast({ text: "לא הצלחנו לסדר את הטקסט." });
    } finally {
      setTidying(false);
    }
  };

  const focusMissing = () => {
    const missing = missingStep(state);
    if (missing === "customer") {
      document.getElementById(`${customerLabelId}-input`)?.focus();
      return;
    }
    if (missing === "what") {
      const first = document.querySelector<HTMLButtonElement>(`[aria-labelledby="${outcomeLabelId}"] button`);
      first?.scrollIntoView({ block: "center", behavior: "smooth" });
      first?.focus();
    }
  };

  const handleSend = async (confirmedId?: string) => {
    if (sending || (previous && !confirmedId)) return;
    setPrevious(null);
    if (missingStep(state)) {
      focusMissing();
      return;
    }
    const target = state.customer as Hit;
    if (!online) {
      if (mode === "create") writeDraft(state);
      setSendError(null);
      return;
    }
    setSending(true);
    setSendError(false);
    const label = nextTouchLabel ?? eventTypeLabel(state.type);
    try {
      if (mode === "edit") {
        if (!params.edit || !editLoad.row) return;
        const row = await saveReportEdit(params.edit, state, editLoad.row);
        toast({
          text: `נשמר · ${row.touchLabel ?? eventTypeLabel(row.type)} עם ${row.customerName !== "—" ? row.customerName : target.name}`,
          actions: [{ label: "פתיחת הלקוח", onClick: () => router.push(`/sales/clients/${encodeURIComponent(target.client_ref)}`) }],
        });
        onSent?.({ activityId: row.id, clientRef: target.client_ref, customerName: target.name, touchLabel: row.touchLabel });
        return;
      }
      const result = await submitReport(state, { resolves: params.resolves, attachments: files, confirmedId });
      clearDraft(target.client_ref);
      rememberType(state.type);
      rememberRecentCustomer(target);
      const id = result.activity.id;
      const missing = result.failedAttachments ?? [];
      toast({
        text: [
          missing.length ? "הדיווח נשמר. אין לשלוח אותו שוב." : `נשמר · ${label} עם ${target.name}`,
          missing.length ? `לא צורפו הקבצים ${missing.join(", ")}.` : "",
          result.quote === "failed" ? "ההצעה לא נרשמה." : "",
        ].filter(Boolean).join(" "),
        tone: missing.length ? "danger" : undefined,
        duration: missing.length ? 15000 : 8000,
        actions: [
          { label: "עריכה", onClick: () => router.push(reportHref(`${window.location.pathname}${window.location.search}`, { edit: id }), { scroll: false }) },
          { label: "פתיחת הלקוח", onClick: () => router.push(`/sales/clients/${encodeURIComponent(target.client_ref)}`) },
        ],
      });
      onSent?.({ activityId: id, clientRef: target.client_ref, customerName: target.name, touchLabel: nextTouchLabel });
    } catch (error) {
      if (mode === "create") writeDraft(state);
      const duplicate = similarActivity(error);
      if (duplicate) { setPrevious(duplicate); return; }
      setSendError(error instanceof SalesApiError ? error.code : null);
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void handleSend();
    }
  };

  /* ---------- Render ---------- */

  const bodyClass = variant === "sheet"
    ? "min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 lg:px-5"
    : "pb-4";

  if (!session.loading && session.user && !session.canWrite) {
    return (
      <div className={bodyClass}>
        <p className="text-[15px] text-muted-foreground">אין הרשאה לפעולה הזו.</p>
      </div>
    );
  }

  if (mode === "edit" && editLoad.status !== "ready") {
    return (
      <div className={bodyClass}>
        {editLoad.status === "loading" ? <SkeletonRows count={5} variant="item" /> : null}
        {editLoad.status === "forbidden" ? <p className="text-[15px] text-muted-foreground">אפשר לערוך רק דיווחים שרשמת</p> : null}
        {editLoad.status === "error" ? (
          <InlineError
            onRetry={() => {
              setEditLoad({ status: "loading", row: null });
              setEditAttempt((value) => value + 1);
            }}
          />
        ) : null}
      </div>
    );
  }

  const locked = sending;
  const ready = missingStep(state) === null;
  const hintParts = hints
    ? [hints.outcome ? outcomeLabel(hints.outcome, state.type) : null, hints.callbackDate ? `חזרה ${dayPhrase(hints.callbackDate)}` : null].filter(Boolean)
    : [];

  return (
    <>
      <div className={bodyClass} onKeyDown={handleKeyDown}>
        <fieldset disabled={locked} className="min-w-0 space-y-6">
          {draftRestored ? (
            <p className={cn(tokens.meta, "flex items-center gap-1.5")}>
              <span>שחזרנו טיוטה</span>
              <span aria-hidden>·</span>
              <button type="button" onClick={handleDiscardDraft} className={cn("min-h-11 rounded px-1 text-primary hover:underline lg:min-h-8", tokens.focusRing)}>
                מחיקה
              </button>
            </p>
          ) : null}

          <div className="space-y-2">
            <p id={customerLabelId} className={sectionLabel}>לקוח</p>
            <ReportCustomerField
              value={state.customer}
              onChange={(hit) => selectCustomer(hit)}
              touchLabel={nextTouchLabel}
              loading={resolvingCustomer}
              allowCreate
              onCreate={(name) => setNewClientName(name)}
              autoFocus={!params.client && mode === "create"}
              disabled={locked}
              labelId={customerLabelId}
            />
          </div>

          <div className="space-y-2">
            <p id={typeLabelId} className={sectionLabel}>סוג</p>
            <TypeSegment value={state.type} onChange={(type) => setState((prev) => setType(prev, type))} disabled={locked} labelId={typeLabelId} />
          </div>

          <div className="space-y-3">
            <p id={outcomeLabelId} className={sectionLabel}>מה קרה?</p>
            <OutcomeGrid
              value={state.outcome}
              type={state.type}
              onSelect={(outcome) => setState((prev) => applyOutcome(prev, outcome))}
              suggested={hints?.outcome ?? null}
              disabled={locked}
              labelId={outcomeLabelId}
            />
            <OutcomeInlineField
              state={state}
              onFollowUp={handleFollowUp(true)}
              onChange={update}
              suggestedDate={hints?.callbackDate ?? null}
              disabled={locked}
            />
          </div>

          <div className="space-y-2">
            <label id={noteLabelId} htmlFor={`${baseId}-note-input`} className={cn(sectionLabel, "block")}>הערה</label>
            <VoiceNote
              id={`${baseId}-note-input`}
              labelId={noteLabelId}
              value={state.note}
              onChange={(note) => setState((prev) => setNote(prev, note))}
              voice={voice}
              highlightKey={highlightKey}
              disabled={locked}
            />
            {voice.phase === "recording" && voice.browserMode ? <p className="text-[12px] text-muted-foreground">תמלול בדפדפן</p> : null}
            {voice.error ? <p role="alert" className="text-[13px] text-muted-foreground">{voice.error}</p> : null}
            {hintParts.length ? (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[14px]">
                <span>זיהינו: {hintParts.join(" · ")}.</span>
                <Button type="button" variant="link" className="h-auto min-h-11 p-0 text-[14px] lg:min-h-8" onClick={handleAcceptHints}>אישור</Button>
                <Button type="button" variant="link" className="h-auto min-h-11 p-0 text-[14px] text-muted-foreground lg:min-h-8" onClick={() => setHints(null)}>התעלם</Button>
              </div>
            ) : null}
          </div>

          <MoreDetails
            state={state}
            mode={mode}
            defaultOpen={mode === "edit"}
            onChange={update}
            onFollowUp={handleFollowUp(false)}
            contactSuggestions={contactSuggestions}
            files={files}
            onFiles={setFiles}
            canAskAi={session.canAskAi}
            onTidy={() => void handleTidy()}
            tidying={tidying}
            salesperson={session.user?.full_name ?? null}
            disabled={locked}
          />
        </fieldset>
      </div>

      <div
        className={cn(
          "sticky bottom-0 z-10 shrink-0 space-y-2 border-t bg-background px-4 py-3 pb-[max(env(safe-area-inset-bottom),0.75rem)] lg:px-5",
          variant === "page" && "-mx-4 md:-mx-6",
        )}
      >
        {sendError !== false && online ? (
          <InlineError text={sendErrorText(sendError)} onRetry={() => void handleSend()} className="py-0" />
        ) : null}
        {!online ? <p className="text-[13px] text-muted-foreground">אין חיבור. הדיווח לא נשלח; הטיוטה נשמרה.</p> : null}
        <div className="flex items-center gap-2">
          <SendButton
            label={sendLabel(state, mode)}
            ready={ready}
            sending={sending}
            onSend={() => void handleSend()}
            onMissing={focusMissing}
            className="flex-1 lg:min-w-40 lg:flex-none"
          />
          {variant === "sheet" ? (
            <Button type="button" variant="ghost" className="ms-auto hidden h-10 lg:inline-flex" onClick={onCancel} disabled={sending}>ביטול</Button>
          ) : null}
        </div>
      </div>

      {previous && (
        <SimilarActivityDialog previous={previous} onBack={() => setPrevious(null)}
          onSeparate={() => void handleSend(previous.id)} />
      )}
      {newClientName !== null ? (
        <NewClientSheet
          open
          name={newClientName}
          back="report"
          onClose={() => setNewClientName(null)}
          onPicked={(hit) => {
            setNewClientName(null);
            selectCustomer(hit);
          }}
        />
      ) : null}
    </>
  );
}
