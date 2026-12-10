"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { useAdminGuard } from "@/hooks/useAdminGuard";
import { usePortal } from "@/contexts/PortalContext";
import { canAccessHr } from "@/lib/auth/hr-access";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader, type OverflowItem } from "@/components/kit/page/page-header";
import { EmptyLine, InlineError, SkeletonRows } from "@/components/kit/data/states";
import { IdCell } from "@/components/kit/data/cells";
import { useToast } from "@/components/kit/feedback/toast";
import { cn } from "@/lib/utils";
import {
  COMPLAINT_TRANSITIONS,
  complaintActionErrorMessages,
  complaintTransitionNeedsNote,
  describeComplaintEvent,
  isComplaintStatus,
  type ComplaintAction,
  type ComplaintEventRecord,
  type ComplaintStatus,
} from "@/lib/complaints/rules";
import {
  categoryLabel,
  DaysOpen,
  formatComplaintDate,
  namesDiffer,
  plainWorkerName,
  nativeSelect,
  statusLabel,
  type ComplaintHandler,
} from "../_components/complaint-ui";

/**
 * Complaint case (admin spec §5.20): the complaint text FIRST and large; a side panel with the status stepper, ONE
 * next-step primary, the assignee, the summary and an internal note under ONE save. Other moves (close, reopen) sit
 * in ⋯ with a reason dialog. Flags a filer name that does not match the worker-code name. No AI here (A6).
 */

type Complaint = {
  id: string;
  public_ref: string;
  category: string;
  description: string;
  is_anonymous: boolean;
  worker_id: string | null;
  worker_name: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  worker_code_entered: string | null;
  has_attachment: boolean;
  status: string;
  received_by: string | null;
  assigned_to: string | null;
  received_at: string | null;
  resolved_at: string | null;
  resolution_note: string | null;
  created_at: string;
  updated_at: string;
};

type Detail = {
  complaint: Complaint;
  events: (ComplaintEventRecord & { id: string })[];
  users: Record<string, string>;
  handlers: ComplaintHandler[];
};

const STEPS: ComplaintStatus[] = ["new", "received", "in_progress", "resolved", "closed"];

type NextStep = { label: string; action: ComplaintAction | "close"; needs?: "resolution" };

const nextStepOf = (status: ComplaintStatus, canReceive: boolean): NextStep | null => {
  if (status === "new") return canReceive ? { label: "קבלתי את הפנייה", action: { action: "receive" } } : { label: "התחלת טיפול", action: { action: "status", toStatus: "received", note: null } };
  if (status === "received") return { label: "התחלת טיפול", action: { action: "status", toStatus: "in_progress", note: null } };
  if (status === "in_progress") return { label: "סימון כטופלה", action: { action: "status", toStatus: "resolved", note: null }, needs: "resolution" };
  if (status === "resolved") return { label: "סגירת הפנייה", action: "close" };
  return null;
};

function Stepper({ status }: { status: ComplaintStatus }) {
  const current = STEPS.indexOf(status);
  return (
    <ol aria-label="שלבי הטיפול" className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px]">
      {STEPS.map((step, index) => (
        <li key={step} className="inline-flex items-center gap-1.5">
          {index ? <span aria-hidden className="text-ink-3">›</span> : null}
          <span aria-current={index === current ? "step" : undefined} className={cn(index === current ? "font-semibold text-foreground" : index < current ? "text-muted-foreground" : "text-ink-3")}>
            {index < current ? "✓ " : ""}{statusLabel(step)}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[12px] text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-[13px]">{children}</dd>
    </div>
  );
}

function CaseView({ id }: { id: string }) {
  const { user } = usePortal();
  const { toast } = useToast();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [assignee, setAssignee] = useState("");
  const [resolution, setResolution] = useState("");
  const [note, setNote] = useState("");
  const [dialog, setDialog] = useState<{ to: ComplaintStatus; title: string } | null>(null);
  const [dialogNote, setDialogNote] = useState("");

  const applyDetail = useCallback((data: Detail) => {
    setDetail(data);
    setAssignee(data.complaint.assigned_to ?? "");
    setResolution(data.complaint.resolution_note ?? "");
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const response = await fetch(`/api/admin/hr/complaints/${id}`, { cache: "no-store" });
      if (response.status === 404) {
        setNotFound(true);
        return;
      }
      if (!response.ok) throw new Error();
      applyDetail(await response.json());
    } catch {
      setLoadError("לא הצלחנו לטעון את הפנייה.");
    } finally {
      setLoading(false);
    }
  }, [id, applyDetail]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Runs actions in order; stops at the first failure. Returns true when all succeeded. */
  const run = async (actions: ComplaintAction[]) => {
    setBusy(true);
    setActionError(null);
    try {
      for (const action of actions) {
        const response = await fetch(`/api/admin/hr/complaints/${id}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(action),
        });
        const data = await response.json().catch(() => null);
        if (!response.ok) {
          setActionError(complaintActionErrorMessages[data?.error as string] ?? "הפעולה לא נשמרה. נסו שוב.");
          return false;
        }
        applyDetail(data);
      }
      return true;
    } catch {
      setActionError("הפעולה לא נשמרה. בדקו את החיבור ונסו שוב.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const header = (title: string, extra?: Partial<Parameters<typeof PageHeader>[0]>) => (
    // Phone: the top bar shows the back link ("תלונות עובדים"), so the case's own name is repeated here (the h1 is
    // visually hidden on phone by the kit).
    <PageHeader title={title} showTitleOnPhone back={{ href: "/admin/hr/complaints", label: "תלונות עובדים" }} titleAddon={<span className="truncate text-[17px] font-semibold lg:hidden">{title}</span>} {...extra} />
  );

  if (loading && !detail)
    return (
      <AppPage variant="reading">
        {header("פנייה")}
        <div className="rounded-lg border bg-card"><SkeletonRows count={6} variant="line" className="p-4" /></div>
      </AppPage>
    );
  if (notFound) return <AppPage variant="reading">{header("פנייה")}<EmptyLine text="הפנייה לא נמצאה. ייתכן שהקישור שגוי." /></AppPage>;
  if (!detail) return <AppPage variant="reading">{header("פנייה")}<InlineError text={loadError ?? "לא הצלחנו לטעון."} onRetry={() => void load()} /></AppPage>;

  const { complaint, events, handlers, users } = detail;
  const userName = (userId: string | null | undefined) => (userId ? users[userId] ?? "משתמש לא ידוע" : "");
  const status: ComplaintStatus = isComplaintStatus(complaint.status) ? complaint.status : "new";
  const transitions = COMPLAINT_TRANSITIONS[status];
  const canReceive = complaint.received_by !== user?.id && ["new", "received", "in_progress"].includes(status);
  const next = nextStepOf(status, canReceive);
  const resolutionChanged = resolution.trim() !== (complaint.resolution_note ?? "");
  const assigneeChanged = assignee !== (complaint.assigned_to ?? "");
  const pendingSaves = Number(assigneeChanged) + Number(resolutionChanged) + Number(Boolean(note.trim()));
  const needsResolution = next?.needs === "resolution" && !resolution.trim() && !complaint.resolution_note;
  const mismatch = !complaint.is_anonymous && namesDiffer(complaint.contact_name, complaint.worker_name);
  const unknownCode = !complaint.is_anonymous && complaint.worker_code_entered && !complaint.worker_name;

  const handleNext = async () => {
    if (!next) return;
    if (next.action === "close") {
      setDialogNote("");
      setDialog({ to: "closed", title: "סגירת הפנייה" });
      return;
    }
    const action = next.action.action === "status" && next.action.toStatus === "resolved"
      ? { ...next.action, note: resolution.trim() || null }
      : next.action;
    // Unsaved assignee goes first so the step and the owner land together.
    const ok = await run([...(assigneeChanged ? [{ action: "assign", assignedTo: assignee || null } as ComplaintAction] : []), action]);
    if (ok) toast({ text: `הפנייה עודכנה: ${next.label}` });
  };

  const handleSave = async () => {
    const actions: ComplaintAction[] = [];
    if (assigneeChanged) actions.push({ action: "assign", assignedTo: assignee || null });
    if (resolutionChanged) actions.push({ action: "resolution", note: resolution.trim() || null });
    if (note.trim()) actions.push({ action: "note", note: note.trim() });
    if (!actions.length) return;
    if (await run(actions)) {
      setNote("");
      toast({ text: "השינויים נשמרו" });
    }
  };

  const handleDialog = async () => {
    if (!dialog) return;
    const needsNote = complaintTransitionNeedsNote(dialog.to, complaint.resolution_note);
    if (needsNote && !dialogNote.trim()) return;
    if (await run([{ action: "status", toStatus: dialog.to, note: dialogNote.trim() || null }])) {
      setDialog(null);
      toast({ text: `הפנייה עודכנה: ${statusLabel(dialog.to)}` });
    }
  };

  const overflow: OverflowItem[] = [
    { label: "סגירת הפנייה…", hidden: !transitions.includes("closed") || next?.action === "close", onSelect: () => { setDialogNote(""); setDialog({ to: "closed", title: "סגירת הפנייה" }); } },
    { label: "החזרה לטיפול…", hidden: !(status === "resolved" && transitions.includes("in_progress")), onSelect: () => { setDialogNote(""); setDialog({ to: "in_progress", title: "החזרה לטיפול" }); } },
    { label: "סימון כטופלה", hidden: !(status === "received" && transitions.includes("resolved")), onSelect: () => { setDialogNote(resolution); setDialog({ to: "resolved", title: "סימון כטופלה" }); } },
    { label: "קבלתי את הפנייה", hidden: !canReceive || status === "new", onSelect: () => void run([{ action: "receive" }]) },
  ];

  const dialogNeedsNote = dialog ? complaintTransitionNeedsNote(dialog.to, complaint.resolution_note) : false;

  return (
    <AppPage variant="fluid" className="max-w-[1440px]">
      {header(`פנייה ${complaint.public_ref}`, {
        context: (
          <span className="inline-flex flex-wrap items-center gap-x-1.5">
            <span>{categoryLabel(complaint.category)}</span>
            <span className="num">· התקבלה {formatComplaintDate(complaint.created_at)}</span>
            <DaysOpen createdAt={complaint.created_at} status={complaint.status} className="before:me-1.5 before:content-['·']" />
          </span>
        ),
        overflow,
        screen: { screen: "complaints", filters: {}, counts: {} },
      })}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-6">
          <section aria-label="תוכן הפנייה" className="rounded-lg border bg-card p-5">
            <p className="whitespace-pre-wrap break-words text-[16px] leading-7">{complaint.description}</p>
            {complaint.has_attachment ? (
              <Button asChild variant="outline" size="sm" className="mt-4">
                <a href={`/api/admin/hr/complaints/${complaint.id}/attachment`} target="_blank" rel="noreferrer">צפייה בתמונה</a>
              </Button>
            ) : null}
          </section>

          <section aria-labelledby="filer-title" className="space-y-3">
            <h2 id="filer-title" className="border-b pb-2 text-[15px] font-semibold">הפונה</h2>
            {complaint.is_anonymous ? (
              <p className="text-[13px] text-muted-foreground">פנייה אנונימית. לא נשמרו שם, טלפון או מספר עובד.</p>
            ) : (
              <>
                {mismatch ? (
                  <p role="note" className="text-[13px] text-due">
                    השם שנמסר ({complaint.contact_name}) שונה מהשם של עובד {complaint.worker_code_entered} ({plainWorkerName(complaint.worker_name)}). כדאי לוודא מול הפונה.
                  </p>
                ) : unknownCode ? (
                  <p role="note" className="text-[13px] text-due">לא נמצא עובד עם המספר {complaint.worker_code_entered}.</p>
                ) : null}
                <dl className="grid grid-cols-2 gap-x-4 gap-y-3 md:grid-cols-4">
                  <Fact label="שם שנמסר">{complaint.contact_name ?? "—"}</Fact>
                  <Fact label="טלפון">
                    {complaint.contact_phone ? <a dir="ltr" className="num hover:underline" href={`tel:${complaint.contact_phone}`}>{complaint.contact_phone}</a> : "—"}
                  </Fact>
                  <Fact label="מספר עובד שהוזן">{complaint.worker_code_entered ? <IdCell value={complaint.worker_code_entered} /> : "—"}</Fact>
                  <Fact label="עובד במערכת">{complaint.worker_name ?? "—"}</Fact>
                </dl>
                <p className="text-[12px] text-muted-foreground">הפרטים נמסרו על ידי הפונה ולא אומתו.</p>
              </>
            )}
          </section>

          <section aria-labelledby="history-title" className="space-y-3">
            <h2 id="history-title" className="border-b pb-2 text-[15px] font-semibold">
              היסטוריה <span className="text-[13px] font-normal text-muted-foreground">({events.length})</span>
            </h2>
            <ol className="divide-y">
              {events.map((event) => (
                <li key={event.id} className="grid grid-cols-[120px_minmax(0,1fr)] gap-3 py-2 text-[13px]">
                  <span className="num text-muted-foreground">{formatComplaintDate(event.at)}</span>
                  <span className="min-w-0">
                    <span className="font-medium">{describeComplaintEvent(event, userName)}</span>
                    <span className="text-muted-foreground">{event.actor_id ? ` · ${userName(event.actor_id)}` : event.event_type === "created" ? " · טופס QR" : ""}</span>
                    {event.note ? <span className="mt-0.5 block whitespace-pre-wrap break-words text-muted-foreground">{event.note}</span> : null}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        </div>

        <aside aria-label="טיפול" className="h-fit space-y-5 rounded-lg border bg-card p-4 xl:sticky xl:top-[72px]">
          <Stepper status={status} />
          {next ? (
            <div className="space-y-1.5">
              <Button className="w-full" disabled={busy || needsResolution} onClick={() => void handleNext()}>
                {next.label}
              </Button>
              {needsResolution ? <p className="text-[12px] text-muted-foreground">כדי לסמן כטופלה, כתבו סיכום טיפול למטה.</p> : null}
            </div>
          ) : (
            <p className="text-[13px] text-muted-foreground">הפנייה נסגרה{complaint.resolved_at ? ` · טופלה ${formatComplaintDate(complaint.resolved_at, false)}` : ""}.</p>
          )}
          {actionError ? <p role="alert" className="text-[13px] text-late">{actionError}</p> : null}

          <div className="space-y-1.5 border-t pt-4">
            <label htmlFor="assignee" className="text-[13px] font-medium">אחראי טיפול</label>
            <select id="assignee" className={nativeSelect} value={assignee} disabled={status === "closed"} onChange={(e) => setAssignee(e.target.value)}>
              <option value="">ללא שיוך</option>
              {handlers.map((h) => <option key={h.id} value={h.id}>{h.full_name}</option>)}
            </select>
            {complaint.received_by ? <p className="text-[12px] text-muted-foreground">התקבלה על ידי {userName(complaint.received_by)} · {formatComplaintDate(complaint.received_at)}</p> : null}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="resolution" className="text-[13px] font-medium">סיכום הטיפול</label>
            <Textarea id="resolution" className="min-h-[88px] text-[16px] lg:text-sm" maxLength={4000} value={resolution} disabled={status === "closed"} onChange={(e) => setResolution(e.target.value)} placeholder="מה נעשה ומה הוחלט" />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="note" className="text-[13px] font-medium">הערה פנימית</label>
            <Textarea id="note" className="min-h-[64px] text-[16px] lg:text-sm" maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="למשל: שוחחתי עם מנהל המשמרת" />
          </div>

          <Button variant="outline" className="w-full" disabled={busy || pendingSaves === 0} onClick={() => void handleSave()}>
            {busy ? "שומר…" : pendingSaves > 1 ? `שמירה (${pendingSaves})` : "שמירה"}
          </Button>
        </aside>
      </div>

      <Dialog open={Boolean(dialog)} onOpenChange={(open) => !open && setDialog(null)}>
        <DialogContent dir="rtl" className="max-w-md">
          <DialogTitle>{dialog?.title}</DialogTitle>
          <DialogDescription className="text-[13px]">
            {dialog?.to === "closed" ? "סגירה היא סופית: לא ניתן לשנות פנייה סגורה." : dialog?.to === "resolved" ? "סיכום הטיפול נשמר בפנייה ובהיסטוריה." : "הסיבה נשמרת בהיסטוריה."}
          </DialogDescription>
          <label htmlFor="dialog-note" className="text-[13px] font-medium">
            {dialog?.to === "closed" ? "סיבת הסגירה" : dialog?.to === "resolved" ? "סיכום הטיפול" : "הערה"}{dialogNeedsNote ? " (חובה)" : " (לא חובה)"}
          </label>
          <Textarea id="dialog-note" className="min-h-[96px] text-[16px] lg:text-sm" maxLength={4000} value={dialogNote} onChange={(e) => setDialogNote(e.target.value)} />
          {actionError ? <p role="alert" className="text-[13px] text-late">{actionError}</p> : null}
          <DialogFooter className="gap-2">
            <Button variant={dialog?.to === "closed" ? "destructive" : "default"} disabled={busy || (dialogNeedsNote && !dialogNote.trim())} onClick={() => void handleDialog()}>
              {dialog?.title}
            </Button>
            <Button variant="outline" onClick={() => setDialog(null)}>ביטול</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppPage>
  );
}

export default function EmployeeComplaintDetailPage() {
  const params = useParams<{ id: string }>();
  const { hasAccess } = useAdminGuard();
  const { user } = usePortal();
  if (!hasAccess || !params?.id) return null;
  if (!canAccessHr(user))
    return (
      <AppPage variant="reading">
        <PageHeader title="פנייה" showTitleOnPhone back={{ href: "/admin/hr/complaints", label: "תלונות עובדים" }} />
        <EmptyLine text="פניות עובדים זמינות למורשי משאבי אנוש בלבד." />
      </AppPage>
    );
  return <CaseView id={params.id} />;
}
