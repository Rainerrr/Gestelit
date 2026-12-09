"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { EmptyLine, InlineError, SkeletonRows } from "@/components/kit/data/states";
import { StatusMark } from "@/components/kit/data/status-mark";
import { useToast } from "@/components/kit/feedback/toast";
import {
  createReportReasonAdminApi,
  deleteReportReasonAdminApi,
  fetchReportReasonsAdminApi,
  updateReportReasonAdminApi,
} from "@/lib/api/admin-management";
import type { ReportReason } from "@/lib/types";
import { ConfirmDialog, RowMenu } from "@/app/admin/stations/_components/floor-ui";

/**
 * "סיבות דיווח" (spec §5.7: the reasons manager moves under ⋯). The reasons the floor picks when it files a general
 * report. A sheet from the end edge; rows are text with one ⋯ (edit · disable/enable · delete with confirm).
 */
export function ReasonsSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { toast } = useToast();
  const [reasons, setReasons] = useState<ReportReason[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState({ he: "", ru: "" });
  const [editing, setEditing] = useState<{ id: string; he: string; ru: string } | null>(null);
  const [deleting, setDeleting] = useState<ReportReason | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const { reasons: rows } = await fetchReportReasonsAdminApi();
      setReasons([...rows].sort((a, b) => a.sort_order - b.sort_order || a.label_he.localeCompare(b.label_he, "he")));
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await action();
      toast({ text: done });
      await load();
      return true;
    } catch {
      toast({ text: "השמירה נכשלה. נסו שוב.", tone: "danger" });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = async () => {
    if (!draft.he.trim()) return;
    const ok = await run(() => createReportReasonAdminApi({ label_he: draft.he.trim(), label_ru: draft.ru.trim() || null }), "הסיבה נוספה");
    if (ok) setDraft({ he: "", ru: "" });
  };

  const handleSaveEdit = async () => {
    if (!editing || !editing.he.trim()) return;
    const ok = await run(() => updateReportReasonAdminApi(editing.id, { label_he: editing.he.trim(), label_ru: editing.ru.trim() || null }), "הסיבה עודכנה");
    if (ok) setEditing(null);
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="left" dir="rtl" className="flex w-full flex-col gap-4 overflow-y-auto sm:max-w-[480px]">
        <SheetHeader className="text-start">
          <SheetTitle>סיבות דיווח</SheetTitle>
          <SheetDescription>הסיבות שהעובדים בוחרים כשהם שולחים דיווח כללי מהתחנה.</SheetDescription>
        </SheetHeader>

        <form
          className="flex flex-wrap items-end gap-2 border-b pb-4"
          onSubmit={(event) => {
            event.preventDefault();
            void handleCreate();
          }}
        >
          <label className="min-w-0 flex-1 space-y-1 text-[12px] text-muted-foreground">
            <span>סיבה בעברית</span>
            <Input value={draft.he} onChange={(event) => setDraft((d) => ({ ...d, he: event.target.value }))} dir="rtl" maxLength={80} />
          </label>
          <label className="min-w-0 flex-1 space-y-1 text-[12px] text-muted-foreground">
            <span>ברוסית (לא חובה)</span>
            <Input value={draft.ru} onChange={(event) => setDraft((d) => ({ ...d, ru: event.target.value }))} dir="ltr" maxLength={80} />
          </label>
          <Button type="submit" variant="outline" disabled={busy || !draft.he.trim()}>הוספה</Button>
        </form>

        {error ? <InlineError onRetry={() => void load()} /> : null}
        {loading && !reasons.length ? <SkeletonRows count={5} variant="row" /> : null}
        {!loading && !error && !reasons.length ? <EmptyLine text="עדיין לא הוגדרו סיבות. העובדים שולחים דיווח כללי בלי לבחור סיבה." /> : null}

        {reasons.length ? (
          <ul className="divide-y rounded-lg border">
            {reasons.map((reason) => (
              <li key={reason.id} className="flex min-h-11 items-center gap-2 px-3 py-1.5 text-[13px]">
                {editing?.id === reason.id ? (
                  <form
                    className="flex min-w-0 flex-1 flex-wrap items-center gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void handleSaveEdit();
                    }}
                  >
                    <Input aria-label="סיבה בעברית" value={editing.he} onChange={(event) => setEditing({ ...editing, he: event.target.value })} dir="rtl" className="h-8 min-w-0 flex-1" autoFocus />
                    <Input aria-label="סיבה ברוסית" value={editing.ru} onChange={(event) => setEditing({ ...editing, ru: event.target.value })} dir="ltr" className="h-8 min-w-0 flex-1" />
                    <Button type="submit" size="sm" variant="outline" disabled={busy || !editing.he.trim()}>שמירה</Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}>ביטול</Button>
                  </form>
                ) : (
                  <>
                    <div className="min-w-0 flex-1">
                      <p className="truncate">{reason.label_he}</p>
                      {reason.label_ru ? <p dir="ltr" className="truncate text-start text-[12px] text-ink-3">{reason.label_ru}</p> : null}
                    </div>
                    <StatusMark text={reason.is_active ? null : "מושבתת"} tone="muted" />
                    <RowMenu
                      items={[
                        { label: "עריכה", onSelect: () => setEditing({ id: reason.id, he: reason.label_he, ru: reason.label_ru ?? "" }) },
                        {
                          label: reason.is_active ? "השבתה (לא תוצג לעובדים)" : "הפעלה מחדש",
                          onSelect: () => void run(() => updateReportReasonAdminApi(reason.id, { is_active: !reason.is_active }), reason.is_active ? "הסיבה הושבתה" : "הסיבה הופעלה"),
                        },
                        { label: "מחיקה…", danger: true, onSelect: () => setDeleting(reason) },
                      ]}
                    />
                  </>
                )}
              </li>
            ))}
          </ul>
        ) : null}

        <ConfirmDialog
          open={Boolean(deleting)}
          onOpenChange={(next) => !next && setDeleting(null)}
          title={`למחוק את הסיבה "${deleting?.label_he ?? ""}"?`}
          description="דיווחים קיימים שומרים את הסיבה שנבחרה. אם רק רוצים להסתיר אותה מהעובדים, עדיף להשבית."
          confirmLabel="מחיקה"
          danger
          busy={busy}
          onConfirm={async () => {
            if (!deleting) return;
            const ok = await run(() => deleteReportReasonAdminApi(deleting.id), "הסיבה נמחקה");
            if (ok) setDeleting(null);
          }}
        />
      </SheetContent>
    </Sheet>
  );
}
