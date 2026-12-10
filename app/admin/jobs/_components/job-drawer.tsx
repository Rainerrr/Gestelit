"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { DetailDrawer } from "@/components/kit/data/detail-drawer";
import { DataTable, type DataColumn } from "@/components/kit/data/data-table";
import { CompareBar } from "@/components/kit/data/compare-bar";
import { Dash, DueCell, Duration, IdCell } from "@/components/kit/data/cells";
import { StatusMark } from "@/components/kit/data/status-mark";
import { EmptyLine, InlineError, SkeletonRows } from "@/components/kit/data/states";
import { AskChip } from "@/components/ai/ask-chip";
import { kit, tokens } from "@/components/kit/tokens";
import { cn } from "@/lib/utils";
import { binaStatus, date, dateTime, due, int, relative } from "@/lib/format/display";
import {
  deleteJobAdminApi,
  fetchActiveSessionsAdminApi,
  fetchRecentSessionsAdminApi,
  getJobDeletionInfoAdminApi,
  updateJobAdminApi,
  type JobDeletionInfo,
} from "@/lib/api/admin-management";
import { fetchBinaWorkOrderDetailApi, fetchBinaWorkOrdersApi } from "@/lib/api/bina";
import type { ActiveSession, CompletedSession } from "@/lib/data/admin-dashboard";
import type { BinaDeliveryRow } from "@/lib/data/bina";
import type { Job } from "@/lib/types";
import { JobReleaseControls } from "@/components/admin/job-release-status";
import { JobFormDialog } from "../../manage/_components/job-form-dialog";
import { JobItemsDialog } from "../../manage/_components/job-items-dialog";
import type { FloorRow } from "./floor-data";

/**
 * Job drawer (admin spec §5.4): `?job=91018` (a number or an id). 480px from the left; Esc / outside click close.
 * 1. headline "91018 · דפוס לוי · באיחור 5 ימ׳"  2. one warning  3. facts (BINA status line)
 * 4. route as a vertical timeline with good/scrap per station (CompareBar), "משלוחים" (from the cut BINA tab),
 *    "משמרות" (→ /admin/session/[id]), release date and the BINA date decision
 * 5. actions: "פתיחת משמרת אחרונה", "הודעה לרצפה", ✦ entity chips; ⋯ for edit / products / delete (confirm).
 */

type SessionRow = {
  id: string;
  station: string;
  worker: string;
  startedAt: string;
  endedAt: string | null;
  minutes: number | null;
  good: number;
  scrap: number;
  forced: boolean;
  active: boolean;
};

type BinaState =
  | { state: "loading" }
  | { state: "none" }
  | { state: "failed" }
  | { state: "loaded"; statusText: string | null; syncedAt: string | null; deliveries: BinaDeliveryRow[] | null };

const toSessionRow = (session: ActiveSession | CompletedSession, active: boolean): SessionRow => ({
  id: session.id,
  station: session.stationName,
  worker: session.workerName,
  startedAt: session.startedAt,
  endedAt: "endedAt" in session ? session.endedAt : null,
  minutes: "durationSeconds" in session ? Math.round(session.durationSeconds / 60) : null,
  good: session.totalGood,
  scrap: session.totalScrap,
  forced: Boolean(session.forcedClosedAt),
  active,
});

// Fits the 480px drawer (≈437px inside): start | station | worker | duration. The row itself opens the shift, and a
// force-closed shift is a muted dot on its duration (legend under the table), so the duration never leaves the canvas.
const sessionColumns: DataColumn<SessionRow>[] = [
  {
    key: "start",
    header: "התחלה",
    width: 96,
    cell: (row) => <span className="num" title={dateTime(row.startedAt)}>{relative(row.startedAt)}</span>,
  },
  { key: "station", header: "תחנה", minWidth: 96, cell: (row) => row.station },
  { key: "worker", header: "עובד", minWidth: 96, cell: (row) => row.worker, hideBelow: "lg" },
  {
    key: "minutes",
    header: "משך (ש:ד)",
    width: 88,
    numeric: true,
    cell: (row) => (row.active ? <StatusMark tone="neutral" text="פעילה" /> : row.forced ? (
      <span className="inline-flex items-center gap-1.5" title="נסגרה אוטומטית: המשך נמדד עד הסגירה האוטומטית">
        <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-ink-3" />
        <span className="sr-only">נסגרה אוטומטית, </span>
        <Duration minutes={row.minutes} />
      </span>
    ) : <Duration minutes={row.minutes} />),
  },
];

const DELIVERY_STATE: Record<BinaDeliveryRow["delivery_state"], string | null> = {
  returned_or_received: "התקבל",
  sent_open: "נשלח",
  draft_or_unknown: null,
};

export function JobDrawer({ row, open, onClose, onChanged }: {
  row: FloorRow | null;
  open: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [sessions, setSessions] = useState<SessionRow[] | null>(null);
  const [sessionsError, setSessionsError] = useState(false);
  const [bina, setBina] = useState<BinaState>({ state: "loading" });
  const [menuOpen, setMenuOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [itemsOpen, setItemsOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletion, setDeletion] = useState<JobDeletionInfo | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const searchParams = useSearchParams();
  const jobId = row?.id ?? null;
  const jobNumber = row?.number ?? null;
  // הודעה לרצפה opens the §5.11 sheet in place (mounted once on the page), keeping the board's filters and ?job=.
  const messageHref = (() => {
    const next = new URLSearchParams(searchParams?.toString() ?? "");
    next.set("message", "1");
    if (row?.currentStation) next.set("station", row.currentStation.id);
    else next.delete("station");
    return `/admin/jobs?${next.toString()}`;
  })();

  // Shifts of this job: active ones first, then the ended ones of the last year.
  useEffect(() => {
    if (!open || !jobId || !jobNumber) return;
    let cancelled = false;
    setSessions(null);
    setSessionsError(false);
    const since = new Date(Date.now() - 365 * 86_400_000);
    Promise.all([
      fetchActiveSessionsAdminApi().then((data) => data.sessions.filter((session) => session.jobId === jobId)),
      fetchRecentSessionsAdminApi({ jobNumber, since, limit: 50 }).then((data) => data.sessions),
    ])
      .then(([active, ended]) => {
        if (cancelled) return;
        setSessions([...active.map((session) => toSessionRow(session, true)), ...ended.map((session) => toSessionRow(session, false))]);
      })
      .catch(() => {
        if (!cancelled) setSessionsError(true);
      });
    return () => { cancelled = true; };
  }, [open, jobId, jobNumber, reloadKey]);

  // BINA status line and deliveries (read-only): the work order with this number, then its detail.
  useEffect(() => {
    if (!open || !jobNumber) return;
    let cancelled = false;
    setBina({ state: "loading" });
    const numeric = /^\d+$/.test(jobNumber.trim());
    if (!numeric) {
      setBina({ state: "none" });
      return;
    }
    fetchBinaWorkOrdersApi({ search: jobNumber, status: "all", history: "all", limit: 5 })
      .then(async (data) => {
        const rows = ((data as { rows?: Array<Record<string, unknown>> }).rows ?? []);
        const match = rows.find((order) => String(order.work_order_id ?? "") === jobNumber.trim());
        if (!match) {
          if (!cancelled) setBina({ state: "none" });
          return;
        }
        let deliveries: BinaDeliveryRow[] | null = null;
        try {
          const detail = await fetchBinaWorkOrderDetailApi(String(match.bina_id)) as { relatedDeliveries?: BinaDeliveryRow[] };
          deliveries = Array.isArray(detail.relatedDeliveries) ? detail.relatedDeliveries : [];
        } catch {
          deliveries = null;
        }
        if (!cancelled) setBina({ state: "loaded", statusText: (match.status_text as string | null) ?? null, syncedAt: (match.synced_at as string | null) ?? null, deliveries });
      })
      .catch(() => {
        if (!cancelled) setBina({ state: "failed" });
      });
    return () => { cancelled = true; };
  }, [open, jobNumber]);

  if (!row) {
    return (
      <DetailDrawer open={open} onClose={onClose} title="עבודה">
        <EmptyLine text="העבודה לא נמצאה ברשימה. ייתכן שנמחקה או שהמספר שגוי." />
      </DetailDrawer>
    );
  }

  const dueResult = row.due ? due(row.due.slice(0, 10)) : null;
  const late = Boolean(dueResult && dueResult.tone === "late");
  const lastSession = sessions?.find((session) => !session.active) ?? sessions?.[0] ?? null;
  const malfunctionStations = row.route.filter((step) => step.malfunction).map((step) => step.name);
  const warning = row.missingSetup
    ? "לא הוגדרו מוצר ומסלול תחנות: העובדים לא יכולים לדווח על העבודה."
    : malfunctionStations.length
      ? `תקלה פתוחה ב${malfunctionStations.join(", ")}`
      : row.openMalfunctions
        ? `${int(row.openMalfunctions)} תקלות פתוחות`
        : null;

  // Identity once: the drawer title carries "91018 · לקוח"; the headline is only the decision word (late / due).
  const drawerTitle = `${row.number}${row.customer ? ` · ${row.customer}` : ""}`;
  const headline = dueResult && dueResult.tone !== "neutral" ? (
    <span className={dueResult.tone === "late" ? "text-late" : "text-due"}>{dueResult.text}</span>
  ) : undefined;

  const facts = [
    { label: "מוצר", value: row.product },
    // The headline already says "באיחור 6 ימ׳" / "היום": the fact is then the plain date, not the same words twice.
    { label: "אספקה", value: row.due ? (headline ? <span className="num">{date(row.due.slice(0, 10))}</span> : <DueCell value={row.due.slice(0, 10)} />) : <Dash /> },
    {
      label: "תקינות / יעד",
      value: row.planned ? <span className="num"><bdi dir="ltr">{int(row.good)} / {int(row.planned)}</bdi></span> : <Dash reason="לא הוגדר יעד" />,
    },
    // The board counts good and scrap at the final station; the route timeline below lists every station's own scrap.
    {
      label: "פסולים בתחנה הסופית",
      value: row.scrap ? <span title="תקינות ופסולים נספרים בתחנה הסופית של כל מוצר. הפסולים בכל תחנה מופיעים במסלול שלמטה."><bdi dir="ltr" className="num">{int(row.scrap)}</bdi></span> : null,
    },
    {
      label: "סטטוס BINA",
      value: bina.state === "loaded"
        ? <span title={bina.syncedAt ? `עודכן ${dateTime(bina.syncedAt)}` : undefined}>{binaStatus(bina.statusText) || "—"}</span>
        : bina.state === "loading"
          ? <span className="text-ink-3">טוען…</span>
          : bina.state === "failed" ? <Dash reason="לא נטען מ-BINA" /> : <Dash reason="אין פק״ע תואמת ב-BINA" />,
    },
    { label: "כניסה לייצור", value: row.scheduledFor ? date(row.scheduledFor) : null },
    { label: "משמרות פעילות", value: row.activeSessions ? <bdi dir="ltr" className="num">{int(row.activeSessions)}</bdi> : null },
    { label: "הושלמה", value: row.done && row.closedAt ? dateTime(row.closedAt) : null },
  ];

  const handleOpenDelete = async () => {
    setDeleteOpen(true);
    setDeleteError(null);
    setDeletion(null);
    try {
      setDeletion(await getJobDeletionInfoAdminApi(row.id));
    } catch {
      setDeletion(null);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    setDeleteError(null);
    try {
      const info = await getJobDeletionInfoAdminApi(row.id);
      if (info.hasActiveSessions) {
        setDeletion(info);
        setDeleteError("לא ניתן למחוק עבודה עם משמרת פעילה. יש לסיים את המשמרת קודם.");
        return;
      }
      await deleteJobAdminApi(row.id);
      setDeleteOpen(false);
      onClose();
      onChanged();
    } catch {
      setDeleteError("המחיקה נכשלה. נסו שוב.");
    } finally {
      setDeleting(false);
    }
  };

  const handleEdit = async (payload: Partial<Job>) => {
    await updateJobAdminApi(row.id, {
      customer_name: payload.customer_name,
      description: payload.description,
      due_date: payload.due_date,
    });
    setEditOpen(false);
    onChanged();
  };

  const menuItem = "flex min-h-10 w-full items-center rounded px-2 text-start text-[14px] hover:bg-accent focus-visible:bg-accent focus-visible:outline-none";

  return (
    <>
      <DetailDrawer
        open={open}
        onClose={onClose}
        // Push mode (≥1280) moves the top bar aside, so the drawer runs full height (no empty band above it).
        className="xl:top-0"
        title={drawerTitle}
        headline={headline}
        warning={warning}
        facts={facts}
        actions={
          <>
            {/* One primary (DetailDrawer anatomy): the last shift when there is one, else the floor message. */}
            {lastSession ? (
              <Button asChild size="sm">
                <Link href={`/admin/session/${lastSession.id}`}>פתיחת משמרת אחרונה</Link>
              </Button>
            ) : null}
            <Button asChild variant={lastSession ? "outline" : "default"} size="sm">
              <Link href={messageHref} scroll={false}>הודעה לרצפה</Link>
            </Button>
            {late ? (
              <AskChip
                label="למה באיחור?"
                prompt={`למה עבודה ${row.number}${row.customer ? ` של ${row.customer}` : ""} באיחור? איפה היא תקועה במסלול, מה הדיווח האחרון בכל תחנה, ומה חוסם אותה.`}
                requires="get_order_risk_evidence"
                scope={{ jobId: row.id, jobNumber: row.number }}
              />
            ) : row.missingSetup || row.scheduledFor ? (
              <AskChip
                label="מה חסר לשחרור?"
                prompt={`מה חסר כדי שעבודה ${row.number} תעבוד ברצפה? חומרים, קבצים, מסלול תחנות ותאריך כניסה לייצור.`}
                requires="get_material_blockers"
                scope={{ jobId: row.id, jobNumber: row.number }}
              />
            ) : (
              <AskChip
                label="זמן ברוטו מול נטו בעבודה הזו"
                prompt={`זמן ברוטו מול נטו בעבודה ${row.number}: לפי תחנה ולפי משמרת, עם זמני הכנה והשבתה. טבלה עם אקסל.`}
                scope={{ jobId: row.id, jobNumber: row.number }}
              />
            )}
            <Popover open={menuOpen} onOpenChange={setMenuOpen}>
              <PopoverTrigger asChild>
                <Button variant="ghost" size="icon" className="ms-auto h-9 w-9" aria-label="פעולות נוספות">
                  <MoreHorizontal />
                </Button>
              </PopoverTrigger>
              <PopoverContent dir="rtl" align="end" className="w-56 p-1">
                <div role="menu" aria-label="פעולות נוספות">
                  <button type="button" role="menuitem" className={menuItem} onClick={() => { setMenuOpen(false); setEditOpen(true); }}>עריכת פרטי העבודה</button>
                  <button type="button" role="menuitem" className={menuItem} onClick={() => { setMenuOpen(false); setItemsOpen(true); }}>מוצרים ומסלול תחנות</button>
                  <button type="button" role="menuitem" className={cn(menuItem, "text-late")} onClick={() => { setMenuOpen(false); void handleOpenDelete(); }}>מחיקת העבודה…</button>
                </div>
              </PopoverContent>
            </Popover>
          </>
        }
      >
        <RouteSection row={row} />

        <section className="space-y-2 pt-3">
          <h3 className={cn(kit.sectionTitle, "border-b pb-1.5")}>כניסה לייצור</h3>
          <JobReleaseControls key={`${row.id}-${row.entry.releaseAt ?? ""}`} job={row.entry} onSaved={onChanged} />
        </section>

        <section className="space-y-2 pt-3">
          <h3 className={cn(kit.sectionTitle, "border-b pb-1.5")}>
            משמרות {sessions ? <span className="text-[13px] font-normal text-muted-foreground num">({int(sessions.length)})</span> : null}
          </h3>
          <DataTable
            columns={sessionColumns}
            rows={sessions ?? []}
            rowKey={(session) => session.id}
            rowHref={(session) => `/admin/session/${session.id}`}
            density="compact"
            loading={!sessions && !sessionsError}
            error={sessionsError ? "לא הצלחנו לטעון את המשמרות." : null}
            onRetry={() => setReloadKey((key) => key + 1)}
            empty={<EmptyLine text={row.scheduledFor ? "העבודה עוד לא נכנסה לייצור, ולכן אין משמרות." : "לא נפתחה משמרת על העבודה בשנה האחרונה."} />}
            mobileRow={(session) => (
              <div className="min-w-0">
                <div className="flex items-baseline justify-between gap-3 text-[15px]">
                  <span className="truncate">{session.station} · {session.worker}</span>
                  <span className="shrink-0 num">{session.active ? "פעילה" : <Duration minutes={session.minutes} />}</span>
                </div>
                <div className="mt-0.5 truncate text-[13px] text-muted-foreground">{relative(session.startedAt)}{session.forced ? " · נסגרה אוטומטית" : ""}</div>
              </div>
            )}
          />
          {sessions?.some((session) => session.forced) ? (
            <p className="hidden items-center gap-1.5 text-[12px] text-ink-3 md:flex">
              <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-ink-3" />
              נסגרה אוטומטית: המשך נמדד עד הסגירה האוטומטית.
            </p>
          ) : null}
        </section>

        <DeliveriesSection bina={bina} />
      </DetailDrawer>

      <JobFormDialog
        mode="edit"
        job={row.entry.job}
        onSubmit={handleEdit}
        trigger={<span hidden />}
        open={editOpen}
        onOpenChange={setEditOpen}
      />
      <JobItemsDialog
        job={itemsOpen ? row.entry.job : null}
        open={itemsOpen}
        onOpenChange={(next) => {
          setItemsOpen(next);
          if (!next) onChanged();
        }}
      />
      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle>למחוק את עבודה {row.number}?</AlertDialogTitle>
            <AlertDialogDescription>
              {deletion
                ? `יימחקו ${int(deletion.jobItemCount)} מוצרים${deletion.sessionCount ? ` ו-${int(deletion.sessionCount)} משמרות ינותקו מהעבודה (נתוני הייצור שלהן נשמרים)` : ""}. אי אפשר לבטל.`
                : "העבודה תימחק לחלוטין. אי אפשר לבטל."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {deleteError ? <p role="alert" className="text-[13px] text-late">{deleteError}</p> : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>ביטול</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => { event.preventDefault(); void handleDelete(); }}
              disabled={deleting || Boolean(deletion?.hasActiveSessions)}
              className="bg-transparent text-late hover:bg-late-tint"
            >
              מחיקה סופית
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** The route as a vertical timeline: per product, one line per station with its good/scrap against the target. */
function RouteSection({ row }: { row: FloorRow }) {
  return (
    <section className="space-y-2">
      <h3 className={cn(kit.sectionTitle, "border-b pb-1.5")}>מסלול</h3>
      {row.routeState === "failed" ? (
        <p className="text-[13px] text-ink-3" title="לא נטען: שגיאת נתונים">— מסלול התחנות לא נטען. נסו לרענן.</p>
      ) : row.missingSetup ? (
        <EmptyLine className="px-0" text="לא הוגדר מסלול תחנות לעבודה." />
      ) : !row.items.length ? (
        <p className="text-[13px] text-ink-3">{row.done ? "העבודה הושלמה; המסלול לא מוצג לעבודות שהושלמו." : row.scheduledFor ? `העבודה תיכנס לייצור ב-${date(row.scheduledFor)}.` : "—"}</p>
      ) : (
        row.items.map((item) => (
          <div key={item.id} className="space-y-1.5">
            {row.items.length > 1 ? (
              <div className="flex items-baseline justify-between gap-3 text-[13px]">
                <span className="truncate font-medium">{item.name}</span>
                <CompareBar actual={item.good} target={item.planned} scrap={item.scrap} width={72} />
              </div>
            ) : null}
            <ol className="relative space-y-1 border-s border-rule ps-3">
              {item.steps.map((step, index) => (
                <li key={`${step.stationId}-${index}`} className="grid grid-cols-[1fr_auto] items-center gap-x-3 text-[13px]">
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      aria-hidden
                      className={cn(
                        "-ms-[17px] h-2 w-2 shrink-0 rounded-full border",
                        step.malfunction ? "border-late bg-late" : step.state === "done" ? "border-muted-foreground bg-muted-foreground" : step.state === "current" ? "border-primary bg-primary" : "border-rule-strong bg-card",
                      )}
                    />
                    <span className={cn("truncate", step.state === "current" && "font-medium")}>{step.name}</span>
                    {step.active ? <StatusMark tone="neutral" text="במשמרת" /> : null}
                    {step.malfunction ? <StatusMark tone="late" text="תקלה פתוחה" /> : null}
                  </span>
                  <span className="flex items-center gap-2">
                    {step.lastReportAt ? <span className="hidden text-[12px] text-ink-3 sm:inline" title={dateTime(step.lastReportAt)}>{relative(step.lastReportAt)}</span> : null}
                    <CompareBar actual={step.good} target={step.planned} scrap={step.scrap} width={72} />
                  </span>
                </li>
              ))}
            </ol>
          </div>
        ))
      )}
    </section>
  );
}

function DeliveriesSection({ bina }: { bina: BinaState }) {
  if (bina.state === "none") return null;
  return (
    <section className="space-y-2 pt-3">
      <h3 className={cn(kit.sectionTitle, "border-b pb-1.5")}>
        משלוחים {bina.state === "loaded" && bina.deliveries ? <span className="text-[13px] font-normal text-muted-foreground num">({int(bina.deliveries.length)})</span> : null}
      </h3>
      {bina.state === "loading" ? <SkeletonRows count={2} variant="compact" /> : null}
      {bina.state === "failed" || (bina.state === "loaded" && bina.deliveries === null) ? <InlineError text="המשלוחים לא נטענו מ-BINA." /> : null}
      {bina.state === "loaded" && bina.deliveries ? (
        bina.deliveries.length === 0 ? (
          <EmptyLine className="px-0" text="BINA לא רשם משלוחים לפק״ע הזו." />
        ) : (
          <ul className={cn(tokens.rowDivider, "text-[13px]")}>
            {bina.deliveries.map((delivery) => (
              <li key={delivery.bina_id} className="flex items-center justify-between gap-3 py-1.5">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="text-muted-foreground">תעודה</span>
                  <IdCell value={delivery.delivery_no} />
                  {DELIVERY_STATE[delivery.delivery_state] ? <span className="text-muted-foreground">· {DELIVERY_STATE[delivery.delivery_state]}</span> : null}
                </span>
                <span className="num text-muted-foreground">{delivery.sent_at || delivery.delivery_at ? date(delivery.sent_at ?? delivery.delivery_at) : "—"}</span>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </section>
  );
}
