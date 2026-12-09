"use client";

import { useRef, useState } from "react";
import { ChevronDown, ChevronLeft } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Section } from "@/components/sales/ui/section";
import { Pill } from "@/components/sales/ui/pills";
import { SkeletonRows } from "@/components/sales/ui/states";
import { useToast } from "@/components/sales/ui/toast";
import { tokens } from "@/components/sales/ui/tokens";
import { cn } from "@/lib/utils";
import { copyTextToClipboard } from "@/lib/utils/copy-to-clipboard";
import { useSalesResource } from "@/lib/sales/fetcher";
import { date } from "@/lib/sales/format";
import { createCalendarLink, getCalendarStatus, revokeCalendarLink } from "@/lib/sales/data/calendar";

/**
 * יומן Outlook (spec §4.12, id="calendar"). Only a hash of the feed token is stored, so the link can be copied
 * only right after it is created in this session; an existing link shows "פעיל" and can be replaced or revoked.
 * Not connected: "יצירת קישור אישי" is the page's only filled button.
 */

const WRITE_FAILED = "לא הצלחנו לעדכן את החיבור. נסו שוב.";
const button = "h-11 w-full sm:w-auto lg:h-9";

export function CalendarSection() {
  const { toast } = useToast();
  const status = useSalesResource("sales-calendar-status", (signal) => getCalendarStatus(signal));
  const [link, setLink] = useState<string | null>(null);
  const [revoked, setRevoked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [howOpen, setHowOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const active = !revoked && (link !== null || Boolean(status.data?.active));
  const createdAt = link ? null : status.data?.createdAt ?? null;

  const handleCreate = async () => {
    setBusy(true);
    try {
      const url = await createCalendarLink();
      setLink(url);
      setRevoked(false);
      status.refetch();
    } catch {
      toast({ text: WRITE_FAILED, tone: "danger" });
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    if (!link) return;
    if (await copyTextToClipboard(link)) {
      toast({ text: "הקישור הועתק" });
      return;
    }
    inputRef.current?.select();
    toast({ text: "אפשר לסמן ולהעתיק את הקישור ידנית" });
  };

  const handleRevoke = async () => {
    setConfirming(false);
    setBusy(true);
    try {
      await revokeCalendarLink();
      setLink(null);
      setRevoked(true);
      status.refetch();
      toast({ text: "הקישור בוטל. יש להסיר את היומן גם מתוך Outlook." });
    } catch {
      toast({ text: WRITE_FAILED, tone: "danger" });
    } finally {
      setBusy(false);
    }
  };

  const loading = status.loading && link === null && !revoked;

  return (
    <Section
      id="calendar"
      title="יומן Outlook"
      refreshing={status.refreshing}
      error={status.error && !status.data && link === null ? "לא הצלחנו לטעון." : null}
      onRetry={status.refetch}
    >
      <div className="space-y-4">
        <p className={tokens.body}>חזרות שקבעת יופיעו ביומן ה-Outlook שלך.</p>

        {loading ? (
          <SkeletonRows count={2} variant="line" className="max-w-xs" />
        ) : !active ? (
          <Button className={button} disabled={busy} onClick={() => void handleCreate()}>יצירת קישור אישי</Button>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Pill tone="success">פעיל</Pill>
              {createdAt ? <span className={tokens.meta}>מ-{date(createdAt)}</span> : null}
            </div>

            {link ? (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  ref={inputRef}
                  readOnly
                  dir="ltr"
                  value={link}
                  aria-label="קישור אישי ליומן"
                  onFocus={(event) => event.currentTarget.select()}
                  className={cn(
                    // flex-1 only in the row layout: in the phone column its 0 basis would collapse the height.
                    "h-11 w-full min-w-0 shrink-0 rounded-md border border-input bg-muted/40 px-3 font-mono sm:w-auto sm:flex-1 lg:h-9",
                    tokens.input,
                    tokens.focusRing,
                  )}
                />
                <Button variant="outline" className={button} onClick={() => void handleCopy()}>העתקת קישור</Button>
              </div>
            ) : (
              <div className="space-y-2">
                <p className={tokens.meta}>הקישור מוצג רק בזמן היצירה. קישור חדש מחליף את הקודם.</p>
                <Button variant="outline" className={button} disabled={busy} onClick={() => void handleCreate()}>יצירת קישור אישי</Button>
              </div>
            )}

            <Button
              variant="ghost"
              className={cn(button, "text-red-700 hover:text-red-800 dark:text-red-300")}
              disabled={busy}
              onClick={() => setConfirming(true)}
            >
              ביטול הקישור
            </Button>
          </div>
        )}

        <div>
          <button
            type="button"
            aria-expanded={howOpen}
            onClick={() => setHowOpen((open) => !open)}
            className={cn("inline-flex min-h-11 items-center gap-1.5 text-[14px] text-foreground lg:min-h-9", tokens.focusRing)}
          >
            {howOpen ? <ChevronDown className="h-4 w-4" aria-hidden /> : <ChevronLeft className="h-4 w-4" aria-hidden />}
            איך מוסיפים ב-Outlook
          </button>
          {howOpen ? (
            <ol className="mt-2 list-decimal space-y-2 ps-5 text-[14px] leading-6 text-muted-foreground">
              <li>פתחו את יומן Outlook ובחרו הוספת לוח שנה.</li>
              <li>בחרו ״הרשמה מהאינטרנט״ (<bdi dir="ltr">Subscribe from web</bdi>).</li>
              <li>הדביקו את הקישור, תנו ליומן שם ושמרו.</li>
            </ol>
          ) : null}
        </div>
      </div>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent dir="rtl" className="w-[calc(100%-32px)] max-w-sm rounded-lg" aria-describedby={undefined}>
          <AlertDialogTitle className="text-right text-[17px]">לבטל את הקישור? היומן ב-Outlook יפסיק להתעדכן.</AlertDialogTitle>
          <AlertDialogFooter className="gap-2 sm:justify-start">
            <AlertDialogCancel className="mt-0 h-11 lg:h-9">חזרה</AlertDialogCancel>
            <AlertDialogAction
              className={cn(
                buttonVariants({ variant: "outline" }),
                "h-11 border-red-300 text-red-700 can-hover:hover:bg-red-50 can-hover:hover:text-red-800 dark:border-red-800 dark:text-red-300 dark:can-hover:hover:bg-red-950/40 lg:h-9",
              )}
              onClick={() => void handleRevoke()}
            >
              ביטול הקישור
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Section>
  );
}
