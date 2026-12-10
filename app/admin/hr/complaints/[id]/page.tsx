"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowRight, Image as ImageIcon, Inbox } from "lucide-react";
import { AdminLayout } from "@/app/admin/_components/admin-layout";
import { AdminPageHeader } from "@/app/admin/_components/admin-page-header";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { usePortal } from "@/contexts/PortalContext";
import {
  COMPLAINT_TRANSITIONS,
  complaintActionErrorMessages,
  complaintStatusLabels,
  complaintTransitionNeedsNote,
  describeComplaintEvent,
  isComplaintStatus,
  type ComplaintAction,
  type ComplaintEventRecord,
  type ComplaintStatus,
} from "@/lib/complaints/rules";
import { cn } from "@/lib/utils";
import {
  categoryLabel,
  ComplaintStatusBadge,
  fieldFocus,
  formatComplaintDate,
  nativeSelect,
  neutralButton,
  type ComplaintHandler,
} from "../_components/complaint-ui";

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

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="min-w-0">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="mt-0.5 text-sm">{children}</dd>
  </div>
);

const noteLabel = (to: ComplaintStatus | "", needsNote: boolean) => {
  if (to === "resolved") return needsNote ? "סיכום הטיפול (חובה)" : "סיכום הטיפול (לא חובה, יחליף את הקיים)";
  if (to === "closed") return "סיבת הסגירה (חובה)";
  return "הערה (לא חובה)";
};

export default function EmployeeComplaintDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id;
  const { user } = usePortal();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const [assignee, setAssignee] = useState("");
  const [nextStatus, setNextStatus] = useState<ComplaintStatus | "">("");
  const [statusNote, setStatusNote] = useState("");
  const [resolution, setResolution] = useState("");
  const [note, setNote] = useState("");

  const applyDetail = useCallback((data: Detail) => {
    setDetail(data);
    setAssignee(data.complaint.assigned_to ?? "");
    setResolution(data.complaint.resolution_note ?? "");
    setNextStatus("");
    setStatusNote("");
  }, []);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setLoadError("");
    try {
      const response = await fetch(`/api/admin/hr/complaints/${id}`, { cache: "no-store" });
      if (response.status === 404) {
        setLoadError("הפנייה לא נמצאה.");
        return;
      }
      if (!response.ok) throw new Error();
      applyDetail(await response.json());
    } catch {
      setLoadError("לא ניתן לטעון את הפנייה. נסו לרענן.");
    } finally {
      setLoading(false);
    }
  }, [id, applyDetail]);

  useEffect(() => {
    void load();
  }, [load]);

  const runAction = async (action: ComplaintAction) => {
    if (!id) return false;
    setBusy(true);
    setActionError("");
    try {
      const response = await fetch(`/api/admin/hr/complaints/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        setActionError(
          complaintActionErrorMessages[data?.error as string] ?? "הפעולה לא נשמרה. נסו שוב.",
        );
        return false;
      }
      applyDetail(data);
      return true;
    } catch {
      setActionError("הפעולה לא נשמרה. בדקו את החיבור ונסו שוב.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const userName = (userId: string | null | undefined) =>
    userId ? (detail?.users[userId] ?? "משתמש לא ידוע") : "";

  const header = (
    <AdminPageHeader
      icon={Inbox}
      title={detail ? `פנייה ${detail.complaint.public_ref}` : "פנייה"}
      actions={
        <Button asChild variant="outline" size="sm">
          <Link href="/admin/hr/complaints">
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
            לכל הפניות
          </Link>
        </Button>
      }
    />
  );

  if (loading && !detail)
    return (
      <AdminLayout header={header}>
        <p role="status" className="p-4 text-sm text-muted-foreground">
          טוענים…
        </p>
      </AdminLayout>
    );

  if (!detail)
    return (
      <AdminLayout header={header}>
        <p role="alert" className="p-4 text-sm text-red-700">
          {loadError || "הפנייה לא נמצאה."}
        </p>
      </AdminLayout>
    );

  const { complaint, events, handlers } = detail;
  const status = isComplaintStatus(complaint.status) ? complaint.status : "new";
  const nextOptions = COMPLAINT_TRANSITIONS[status];
  const needsNote = nextStatus ? complaintTransitionNeedsNote(nextStatus, complaint.resolution_note) : false;
  const canReceive =
    complaint.received_by !== user?.id && ["new", "received", "in_progress"].includes(status);

  return (
    <AdminLayout header={header}>
      <div dir="rtl" className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-4">
          <section className="rounded-lg border bg-card p-4">
            <h2 className="mb-3 font-semibold">פרטי הפנייה</h2>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 md:grid-cols-3">
              <Field label="סטטוס">
                <ComplaintStatusBadge status={complaint.status} />
              </Field>
              <Field label="נושא">{categoryLabel(complaint.category)}</Field>
              <Field label="נפתחה">{formatComplaintDate(complaint.created_at)}</Field>
              <Field label="התקבלה על ידי">
                {complaint.received_by
                  ? `${userName(complaint.received_by)} · ${formatComplaintDate(complaint.received_at)}`
                  : "—"}
              </Field>
              <Field label="אחראי טיפול">{complaint.assigned_to ? userName(complaint.assigned_to) : "—"}</Field>
              <Field label="טופלה">{formatComplaintDate(complaint.resolved_at)}</Field>
            </dl>
            <div className="mt-4 border-t pt-4">
              <h3 className="text-xs text-muted-foreground">תיאור</h3>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6">{complaint.description}</p>
              {complaint.has_attachment && (
                <Button asChild variant="outline" size="sm" className="mt-3">
                  <a href={`/api/admin/hr/complaints/${complaint.id}/attachment`} target="_blank" rel="noreferrer">
                    <ImageIcon className="h-4 w-4" aria-hidden="true" />
                    צפייה בתמונה
                  </a>
                </Button>
              )}
            </div>
            {complaint.resolution_note && (
              <div className="mt-4 border-t pt-4">
                <h3 className="text-xs text-muted-foreground">סיכום הטיפול</h3>
                <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6">{complaint.resolution_note}</p>
              </div>
            )}
          </section>

          <section className="rounded-lg border bg-card p-4">
            <h2 className="mb-3 font-semibold">פרטי הפונה</h2>
            {complaint.is_anonymous ? (
              <p className="text-sm text-muted-foreground">
                פנייה אנונימית. לא נשמרו שם, טלפון או מספר עובד, ואין דרך לזהות את הפונה.
              </p>
            ) : (
              <>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-3 md:grid-cols-4">
                  <Field label="שם">{complaint.contact_name ?? "—"}</Field>
                  <Field label="טלפון">
                    {complaint.contact_phone ? (
                      <a dir="ltr" className="underline-offset-4 hover:underline" href={`tel:${complaint.contact_phone}`}>
                        {complaint.contact_phone}
                      </a>
                    ) : (
                      "—"
                    )}
                  </Field>
                  <Field label="מספר עובד שהוזן">
                    <span dir="ltr">{complaint.worker_code_entered ?? "—"}</span>
                  </Field>
                  <Field label="עובד במערכת">
                    {complaint.worker_name ??
                      (complaint.worker_code_entered ? "לא נמצא עובד עם המספר הזה" : "—")}
                  </Field>
                </dl>
                <p className="mt-3 text-xs text-muted-foreground">הפרטים נמסרו על ידי הפונה ולא אומתו.</p>
              </>
            )}
          </section>

          <section className="rounded-lg border bg-card p-4">
            <h2 className="mb-3 font-semibold">היסטוריה</h2>
            <ol className="space-y-0">
              {events.map((event, index) => (
                <li key={event.id} className="relative flex gap-3 pb-4 last:pb-0">
                  {index < events.length - 1 && (
                    <span className="absolute right-[3px] top-3 h-full w-px bg-border" aria-hidden="true" />
                  )}
                  <span className="relative mt-1.5 h-2 w-2 shrink-0 rounded-full bg-muted-foreground/60" aria-hidden="true" />
                  <div className="min-w-0 text-sm">
                    <p>
                      <span className="font-medium">{describeComplaintEvent(event, userName)}</span>
                      <span className="text-muted-foreground">
                        {" · "}
                        {formatComplaintDate(event.at)}
                        {event.actor_id ? ` · ${userName(event.actor_id)}` : event.event_type === "created" ? " · טופס QR" : ""}
                      </span>
                    </p>
                    {event.note && (
                      <p className="mt-1 whitespace-pre-wrap break-words text-muted-foreground">{event.note}</p>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </section>
        </div>

        <aside className="space-y-4">
          <section className="space-y-4 rounded-lg border bg-card p-4">
            <h2 className="font-semibold">טיפול</h2>
            {actionError && (
              <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                {actionError}
              </p>
            )}
            {canReceive && (
              <Button className={cn("w-full", neutralButton)} disabled={busy} onClick={() => void runAction({ action: "receive" })}>
                קבלתי
              </Button>
            )}

            <div className="space-y-2 border-t pt-4">
              <label htmlFor="assignee" className="text-sm font-medium">
                אחראי טיפול
              </label>
              <div className="flex gap-2">
                <select id="assignee" className={nativeSelect} value={assignee} onChange={(e) => setAssignee(e.target.value)}>
                  <option value="">ללא שיוך</option>
                  {handlers.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.full_name}
                    </option>
                  ))}
                </select>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-9"
                  disabled={busy || assignee === (complaint.assigned_to ?? "")}
                  onClick={() => void runAction({ action: "assign", assignedTo: assignee || null })}
                >
                  שמירה
                </Button>
              </div>
            </div>

            <div className="space-y-2 border-t pt-4">
              <label htmlFor="next-status" className="text-sm font-medium">
                שינוי סטטוס
              </label>
              {nextOptions.length === 0 ? (
                <p className="text-sm text-muted-foreground">הפנייה סגורה. לא ניתן לשנות את הסטטוס.</p>
              ) : (
                <>
                  <select
                    id="next-status"
                    className={nativeSelect}
                    value={nextStatus}
                    onChange={(e) => setNextStatus(e.target.value as ComplaintStatus | "")}
                  >
                    <option value="">בחירת סטטוס</option>
                    {nextOptions.map((s) => (
                      <option key={s} value={s}>
                        {complaintStatusLabels[s]}
                      </option>
                    ))}
                  </select>
                  {nextStatus && (
                    <>
                      <label htmlFor="status-note" className="block text-xs text-muted-foreground">
                        {noteLabel(nextStatus, needsNote)}
                      </label>
                      <Textarea
                        id="status-note"
                        className={cn("min-h-[80px]", fieldFocus)}
                        maxLength={4000}
                        value={statusNote}
                        onChange={(e) => setStatusNote(e.target.value)}
                      />
                    </>
                  )}
                  <Button
                    className={cn("w-full", neutralButton)}
                    disabled={busy || !nextStatus || (needsNote && !statusNote.trim())}
                    onClick={() =>
                      nextStatus &&
                      void runAction({ action: "status", toStatus: nextStatus, note: statusNote.trim() || null })
                    }
                  >
                    עדכון סטטוס
                  </Button>
                </>
              )}
            </div>

            <div className="space-y-2 border-t pt-4">
              <label htmlFor="resolution" className="text-sm font-medium">
                סיכום הטיפול
              </label>
              <Textarea
                id="resolution"
                className={cn("min-h-[80px]", fieldFocus)}
                maxLength={4000}
                value={resolution}
                onChange={(e) => setResolution(e.target.value)}
              />
              <Button
                variant="outline"
                size="sm"
                disabled={busy || resolution.trim() === (complaint.resolution_note ?? "")}
                onClick={() => void runAction({ action: "resolution", note: resolution.trim() || null })}
              >
                שמירת סיכום
              </Button>
            </div>

            <div className="space-y-2 border-t pt-4">
              <label htmlFor="note" className="text-sm font-medium">
                הערה פנימית
              </label>
              <Textarea
                id="note"
                className={cn("min-h-[70px]", fieldFocus)}
                maxLength={4000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="למשל: שוחחתי עם מנהל המשמרת"
              />
              <Button
                variant="outline"
                size="sm"
                disabled={busy || !note.trim()}
                onClick={async () => {
                  if (await runAction({ action: "note", note: note.trim() })) setNote("");
                }}
              >
                הוספת הערה
              </Button>
            </div>
          </section>
        </aside>
      </div>
    </AdminLayout>
  );
}
