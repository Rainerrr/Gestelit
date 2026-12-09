"use client";

import { useState, type FormEvent } from "react";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { tokens } from "@/components/kit/tokens";
import { cn } from "@/lib/utils";
import type { PortalRole } from "@/lib/auth/portal-policy";

/** Users & permissions (admin spec §5.21): the side sheet (from the left) and the row ⋯ menu. */

export type PortalUserRow = {
  id?: string;
  email: string;
  full_name: string;
  portal_role: PortalRole;
  is_active: boolean;
  sales_level: string;
  invitation_pending?: boolean;
  last_login_at?: string | null;
};

export type Invitation = { url: string; email: string; name: string };

const selectClass = "h-9 w-full rounded-md border border-input bg-card px-3 text-[16px] lg:text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60";

export const ROLE_SCOPE = (user: Pick<PortalUserRow, "portal_role" | "sales_level">) =>
  user.portal_role === "admin"
    ? "כל המודולים"
    : user.portal_role === "purchasing"
      ? "רכש וכספים"
      : user.sales_level === "sales_manager"
        ? "נתוני הצוות"
        : "לקוחות אישיים";

const ROLE_HELP = (user: Pick<PortalUserRow, "portal_role" | "sales_level">) =>
  user.portal_role === "admin"
    ? "גישה מלאה לייצור, רכש, מכירות, אנשים, ✦ שאלו וניהול משתמשים."
    : user.portal_role === "purchasing"
      ? "רכש, נייר, תיקי יבוא, ספקים וחשבוניות פתוחות, ו-✦ שאלו על הנתונים האלה."
      : user.sales_level === "sales_manager"
        ? "נתוני צוות המכירות ו-✦ שאלו על הצוות. בלי ניהול ובלי רכש."
        : "רק הלקוחות המשויכים, הדיווחים שלו ו-✦ שאלו על הנתונים המותרים לו.";

/** Email draft text for an invitation link (delivery is explicit: nothing is sent by the server). */
export const invitationText = (invitation: Invitation) =>
  `היי ${invitation.name},\n\nהנה הקישור להגדרת סיסמה אישית למערכת גסטליט:\n${invitation.url}\n\nהקישור תקף ל-72 שעות. אחרי הגדרת הסיסמה נכנסים עם האימייל ${invitation.email}.\n`;

function InvitationPanel({ invitation, onCopied }: { invitation: Invitation; onCopied: (text: string) => void }) {
  return (
    <div className="space-y-4">
      <p className="text-[13px] text-muted-foreground">
        ההזמנה עדיין לא נשלחה. העתיקו את הקישור או פתחו טיוטת אימייל. הקישור חד-פעמי ותקף ל-72 שעות; הזמנה חדשה מחליפה את הקודמת.
      </p>
      <Input aria-label="קישור הזמנה" readOnly dir="ltr" value={invitation.url} onFocus={(e) => e.currentTarget.select()} />
      <div className="flex flex-wrap gap-2">
        <Button asChild>
          <a href={`mailto:${encodeURIComponent(invitation.email)}?subject=${encodeURIComponent("הזמנה למערכת גסטליט")}&body=${encodeURIComponent(invitationText(invitation))}`}>
            פתיחת טיוטת אימייל
          </a>
        </Button>
        <Button
          variant="outline"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(invitation.url);
              onCopied("הקישור הועתק");
            } catch {
              onCopied("סמנו והעתיקו את הקישור מהשדה.");
            }
          }}
        >
          העתקת קישור
        </Button>
      </div>
    </div>
  );
}

export function UserSheet({
  open, user, viewerId, invitation, busy, error, onClose, onSubmit, onCopied,
}: {
  open: boolean;
  /** The user being edited, or a blank one for an invite. */
  user: PortalUserRow | null;
  viewerId: string | undefined;
  invitation: Invitation | null;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (user: PortalUserRow) => void;
  onCopied: (text: string) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent side="left" dir="rtl" className="flex w-full flex-col gap-0 p-0 sm:max-w-[480px]">
        <div className="border-b px-5 py-4 pe-14">
          <SheetTitle className="text-[17px] font-semibold">
            {invitation ? `ההזמנה מוכנה עבור ${invitation.name}` : user?.id ? `עריכת הרשאות · ${user.full_name}` : "הזמנת משתמש"}
          </SheetTitle>
          <SheetDescription className="text-[13px] text-muted-foreground">
            {invitation ? invitation.email : "כניסה אחת עם אימייל וסיסמה. עובדי ייצור נכנסים עם מספר עובד."}
          </SheetDescription>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {invitation ? (
            <InvitationPanel invitation={invitation} onCopied={onCopied} />
          ) : user ? (
            <UserForm key={user.id ?? "new"} initial={user} viewerId={viewerId} busy={busy} error={error} onSubmit={onSubmit} onCancel={onClose} />
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function UserForm({ initial, viewerId, busy, error, onSubmit, onCancel }: {
  initial: PortalUserRow;
  viewerId: string | undefined;
  busy: boolean;
  error: string | null;
  onSubmit: (user: PortalUserRow) => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState<PortalUserRow>(initial);
  const self = Boolean(form.id && form.id === viewerId);
  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit({ ...form, full_name: form.full_name.trim(), email: form.email.trim() });
  };
  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="user-name">שם מלא</Label>
        <Input id="user-name" required maxLength={120} value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="user-email">אימייל</Label>
        <Input id="user-email" required type="email" dir="ltr" disabled={Boolean(form.id)} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="user-role">גישה למערכת</Label>
        <select id="user-role" className={selectClass} disabled={self} value={form.portal_role} onChange={(e) => setForm({ ...form, portal_role: e.target.value as PortalRole })}>
          <option value="sales">מכירות</option>
          <option value="purchasing">רכש</option>
          <option value="admin">מנהל מערכת</option>
        </select>
        {self ? <p className="text-[12px] text-muted-foreground">אי אפשר לשנות את ההרשאה של החשבון שלכם.</p> : null}
      </div>
      {form.portal_role === "sales" ? (
        <div className="space-y-1.5">
          <Label htmlFor="user-level">היקף במכירות</Label>
          <select id="user-level" className={selectClass} value={form.sales_level} onChange={(e) => setForm({ ...form, sales_level: e.target.value })}>
            <option value="sales_rep">איש מכירות: לקוחות אישיים</option>
            <option value="sales_manager">מנהל מכירות: נתוני הצוות</option>
          </select>
        </div>
      ) : null}
      <p className="text-[13px] text-muted-foreground">{ROLE_HELP(form)}</p>
      {form.id ? (
        <label className="flex min-h-9 items-center gap-2 text-[14px]">
          <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" disabled={self} checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />
          משתמש פעיל
        </label>
      ) : null}
      {error ? <p role="alert" className="text-[13px] text-late">{error}</p> : null}
      <div className="flex gap-2 border-t pt-4">
        <Button type="submit" disabled={busy}>{busy ? "שומרים…" : form.id ? "שמירת הרשאות" : "יצירת הזמנה"}</Button>
        <Button type="button" variant="outline" onClick={onCancel}>ביטול</Button>
      </div>
    </form>
  );
}

export type RowMenuItem = { label: string; onSelect: () => void; hidden?: boolean; danger?: boolean };

/** Row ⋯ menu (R2/H4: secondary and destructive actions never sit on the row surface). */
export function RowMenu({ label, items }: { label: string; items: RowMenuItem[] }) {
  const [open, setOpen] = useState(false);
  const shown = items.filter((item) => !item.hidden);
  if (!shown.length) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`פעולות: ${label}`} aria-haspopup="menu">
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent dir="rtl" align="end" className="w-52 p-1">
        <ul role="menu" aria-label={`פעולות: ${label}`}>
          {shown.map((item) => (
            <li key={item.label} role="none">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}
                className={cn("flex min-h-10 w-full items-center rounded px-2 text-start text-[14px] hover:bg-accent", item.danger && "text-late", tokens.focusRing)}
              >
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
