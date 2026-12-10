"use client";

import { Suspense, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { useAdminGuard } from "@/hooks/useAdminGuard";
import { usePortal } from "@/contexts/PortalContext";
import { roleLabels, type PortalRole } from "@/lib/auth/portal-policy";
import { filterHebrew } from "@/lib/search/hebrew";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { ScopeSwitch } from "@/components/kit/page/scope-switch";
import { Section } from "@/components/kit/page/section";
import { DataTable, type DataColumn } from "@/components/kit/data/data-table";
import { Dash } from "@/components/kit/data/cells";
import { StatusMark } from "@/components/kit/data/status-mark";
import { EmptyLine, RefreshingHint, SkeletonRows } from "@/components/kit/data/states";
import { ExportButton } from "@/components/kit/data/export-button";
import { useToast } from "@/components/kit/feedback/toast";
import { STATUS_WORDS } from "@/lib/format/status-words";
import { date, daysFromToday, int, relative, time } from "@/lib/format/display";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import { useJson, useUrlParams } from "@/app/admin/hr/labor/_components/hr-data";
import { ROLE_SCOPE, RowMenu, UserSheet, type Invitation, type PortalUserRow } from "./_components/user-sheet";

/**
 * משתמשים והרשאות (admin spec §5.21): one table (role, scope, last login, invite state) and a side sheet from the
 * left for invite / edit. "שליחת קישור מחדש" and deactivate live in the row ⋯. URL: ?q= ?role= ?user=<id>|new.
 * Roles stay admin · purchasing · sales in this release (Q1); ROLE_SCOPE / roleLabels carry new roles when R lands.
 */

type User = PortalUserRow & { id: string };
type Audit = { id: string; actor_id: string; target_id: string; action: string; created_at: string };
type UsersResponse = { users: User[]; audit: Audit[] };

type InviteState = { text: string; tone: "due" | "neutral" | "muted" } | null;
const NO_LOGIN_FLAG_DAYS = 30;

const blank: PortalUserRow = { email: "", full_name: "", portal_role: "sales", is_active: true, sales_level: "sales_rep" };

const ERRORS: Record<string, string> = {
  EMAIL_EXISTS: "קיים כבר משתמש עם כתובת האימייל הזו.",
  CANNOT_REMOVE_OWN_ADMIN: "לא ניתן להסיר את הרשאת הניהול של החשבון שלכם.",
};

const AUDIT_LABELS: Record<string, string> = {
  invitation_created: "נוצרה הזמנה",
  invitation_accepted: "הוגדרה סיסמה",
};

function UsersBoard() {
  const url = useUrlParams();
  const { user: viewer } = usePortal();
  const { toast } = useToast();
  const [revision, setRevision] = useState(0);
  const data = useJson<UsersResponse>("/api/admin/users", revision);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const [confirm, setConfirm] = useState<User | null>(null);
  const [qDraft, setQDraft] = useState(url.get("q") ?? "");

  const q = url.get("q") ?? "";
  const roleParam = url.get("role");
  const role = roleParam === "admin" || roleParam === "purchasing" || roleParam === "sales" ? (roleParam as PortalRole) : "all";
  const sheetParam = url.get("user");

  const users = useMemo(() => data.data?.users ?? [], [data.data]);
  const audit = useMemo(() => data.data?.audit ?? [], [data.data]);
  const nameOf = (id: string) => users.find((u) => u.id === id)?.full_name ?? "משתמש";

  /** Invite state from the API flag plus the audit trail (the API lists only open, unexpired invitations). */
  const inviteState = (u: User): InviteState => {
    if (!u.is_active) return { text: "מושבת", tone: "muted" };
    if (u.invitation_pending) return { text: "הזמנה נשלחה", tone: "neutral" };
    if (!u.last_login_at) {
      const invited = audit.some((a) => a.target_id === u.id && a.action === "invitation_created");
      const accepted = audit.some((a) => a.target_id === u.id && a.action === "invitation_accepted");
      if (invited && !accepted) return { text: STATUS_WORDS.users.inviteExpired.text, tone: "due" };
      return { text: "לא התחבר עדיין", tone: "muted" };
    }
    const days = daysFromToday(u.last_login_at);
    if (days !== null && -days > NO_LOGIN_FLAG_DAYS) return { text: STATUS_WORDS.users.noLoginDays(-days).text, tone: "neutral" };
    return null;
  };

  const rows = useMemo(() => {
    const byRole = role === "all" ? users : users.filter((u) => u.portal_role === role);
    const found = filterHebrew(byRole, q, (u) => [u.full_name, u.email]);
    return [...found].sort((a, b) => Number(b.is_active) - Number(a.is_active) || a.full_name.localeCompare(b.full_name, "he"));
  }, [users, role, q]);

  // Invites not taken up: an open or expired invitation, or an active account that never signed in.
  const pendingCount = users.filter((u) => u.is_active && (u.invitation_pending || !u.last_login_at)).length;
  const activeCount = users.filter((u) => u.is_active).length;

  const editing: PortalUserRow | null = sheetParam === "new" ? blank : sheetParam ? users.find((u) => u.id === sheetParam) ?? null : null;
  const sheetOpen = Boolean(invitation || editing);

  const closeSheet = () => {
    setInvitation(null);
    setError(null);
    url.set({ user: null });
  };

  const saveUser = async (value: PortalUserRow, invite = false) => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...value, invite }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        const text = ERRORS[payload?.error as string] ?? "השמירה נכשלה. בדקו את הפרטים ונסו שוב.";
        if (sheetParam) setError(text);
        else toast({ text, tone: "danger" });
        return false;
      }
      setRevision((n) => n + 1);
      if (payload.invitationUrl) {
        setInvitation({ url: payload.invitationUrl, email: value.email, name: value.full_name });
        url.set({ user: null });
      } else {
        url.set({ user: null });
        toast({ text: "ההרשאות נשמרו. המשתמש יתבקש להתחבר מחדש." });
      }
      return true;
    } catch {
      toast({ text: "לא ניתן לשמור כרגע. נסו שוב.", tone: "danger" });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const columns: DataColumn<User>[] = [
    {
      key: "name",
      header: "שם",
      width: 160,
      exportValue: (u) => u.full_name,
      // The whole row opens the edit sheet (rowHref): the name is plain text, so no button sits inside the row link.
      cell: (u) => (
        <span className="flex min-w-0 max-w-full items-baseline gap-1.5">
          <span className={u.is_active ? "truncate font-medium" : "truncate text-muted-foreground"}>{u.full_name}</span>
          {u.id === viewer?.id ? <span className="shrink-0 text-[12px] text-muted-foreground">(את/ה)</span> : null}
        </span>
      ),
    },
    { key: "email", header: "אימייל", exportValue: (u) => u.email, cell: (u) => <bdi dir="ltr" className="block truncate text-start">{u.email}</bdi> },
    { key: "role", header: "הרשאה", width: 96, exportValue: (u) => roleLabels[u.portal_role] ?? u.portal_role, cell: (u) => roleLabels[u.portal_role] ?? u.portal_role },
    { key: "scope", header: "היקף", width: 120, hideBelow: "lg", exportValue: (u) => ROLE_SCOPE(u), cell: (u) => <span className="text-muted-foreground">{ROLE_SCOPE(u)}</span> },
    {
      key: "login",
      header: "כניסה אחרונה",
      width: 108,
      exportType: "datetime",
      exportValue: (u) => u.last_login_at ?? null,
      cell: (u) => (u.last_login_at ? <span className="num" title={date(u.last_login_at)}>{relative(u.last_login_at)}</span> : <Dash reason="לא התחבר עדיין" />),
    },
    {
      key: "invite",
      header: "הזמנה ומצב",
      width: 120,
      exportValue: (u) => inviteState(u)?.text ?? "",
      cell: (u) => {
        const state = inviteState(u);
        return state ? <StatusMark text={state.text} tone={state.tone} /> : null;
      },
    },
    {
      key: "menu",
      header: <span className="sr-only">פעולות</span>,
      width: 56, // the 32px ⋯ button plus cell padding; narrower clips it and shows a stray ellipsis
      noExport: true,
      cell: (u) => (
        <RowMenu
          label={u.full_name}
          items={[
            { label: "עריכת הרשאות", onSelect: () => url.set({ user: u.id }) },
            { label: "שליחת קישור מחדש", hidden: !u.is_active || u.id === viewer?.id, onSelect: () => void saveUser(u, true) },
            { label: "השבתת המשתמש…", hidden: !u.is_active || u.id === viewer?.id, danger: true, onSelect: () => setConfirm(u) },
            { label: "הפעלה מחדש", hidden: u.is_active, onSelect: () => void saveUser({ ...u, is_active: true }) },
          ]}
        />
      ),
    },
  ];

  const auditRows = audit.slice(0, 15);
  const auditColumns: DataColumn<Audit>[] = [
    { key: "at", header: "מתי", width: 132, cell: (a) => <span className="num">{date(a.created_at)} {time(a.created_at)}</span> },
    { key: "target", header: "משתמש", width: 180, cell: (a) => nameOf(a.target_id) },
    { key: "action", header: "שינוי", cell: (a) => AUDIT_LABELS[a.action] ?? "עודכנו הרשאות" },
    { key: "actor", header: "על ידי", width: 160, cell: (a) => nameOf(a.actor_id) },
  ];

  const roleOptions: { value: PortalRole | "all"; label: string }[] = [
    { value: "all", label: "הכל" },
    { value: "admin", label: roleLabels.admin },
    { value: "purchasing", label: roleLabels.purchasing },
    { value: "sales", label: roleLabels.sales },
  ];

  return (
    <AppPage variant="fluid">
      <PageHeader
        title="משתמשים והרשאות"
        showTitleOnPhone
        context={data.data ? <span className="num">{int(activeCount)} משתמשים{pendingCount ? ` · ${pendingCount === 1 ? "הזמנה אחת לא מומשה" : `${int(pendingCount)} הזמנות לא מומשו`}` : ""}</span> : "טוען…"}
        primary={<Button onClick={() => { setInvitation(null); setError(null); url.set({ user: "new" }); }}>הזמנת משתמש</Button>}
        exportSlot={
          <ExportButton
            filename={xlsxFilename("משתמשים והרשאות")}
            columns={columns}
            rows={rows}
            disabled={!rows.length}
            details={{ title: "משתמשים והרשאות", filters: [...(role !== "all" ? [["הרשאה", roleLabels[role]] as [string, string]] : []), ...(q ? [["חיפוש", q] as [string, string]] : [])], source: "משתמשי הפורטל" }}
          />
        }
        screen={{ screen: "users", filters: { ...(role !== "all" ? { הרשאה: roleLabels[role] } : {}), ...(q ? { חיפוש: q } : {}) }, counts: { rows: rows.length, pendingInvites: pendingCount } }}
      />

      <div className="flex flex-wrap items-center gap-2">
        <ScopeSwitch size="sm" ariaLabel="הרשאה" options={roleOptions} value={role} onChange={(value) => url.set({ role: value === "all" ? null : value })} />
        <form role="search" className="w-full sm:w-[260px]" onSubmit={(e) => { e.preventDefault(); url.set({ q: qDraft.trim() || null }); }}>
          <Input
            type="search"
            aria-label="חיפוש משתמשים"
            placeholder="חיפוש לפי שם או אימייל"
            value={qDraft}
            className="h-8"
            onChange={(e) => {
              setQDraft(e.target.value);
              url.set({ q: e.target.value.trim() || null });
            }}
          />
        </form>
        {data.refreshing ? <RefreshingHint /> : null}
      </div>

      <DataTable
        density="compact"
        caption="משתמשים"
        columns={columns}
        rows={rows}
        rowKey={(u) => u.id}
        rowHref={(u) => url.hrefWith({ user: u.id })}
        selectedKey={sheetParam && sheetParam !== "new" ? sheetParam : null}
        loading={data.loading}
        refreshing={data.refreshing}
        error={data.error}
        onRetry={data.retry}
        mobileRow={(u) => (
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1 text-start">
              <span className="flex items-baseline justify-between gap-3 text-[15px]">
                <span className="truncate font-medium">{u.full_name}</span>
                <span className="shrink-0 text-[13px] text-muted-foreground">{roleLabels[u.portal_role]}</span>
              </span>
              <span className="mt-0.5 flex min-w-0 items-center gap-x-2 text-[13px] text-muted-foreground">
                <bdi dir="ltr" className="truncate">{u.email}</bdi>
                {inviteState(u) ? <StatusMark text={inviteState(u)?.text} tone={inviteState(u)?.tone} /> : null}
              </span>
            </div>
          </div>
        )}
        empty={<EmptyLine text={q || role !== "all" ? "אין משתמשים שמתאימים לחיפוש." : "עדיין אין משתמשים בפורטל."} />}
      />

      <Section title="שינויים אחרונים בהרשאות" count={audit.length ? auditRows.length : null}>
        <DataTable
          density="compact"
          caption="שינויים אחרונים בהרשאות"
          columns={auditColumns}
          rows={auditRows}
          rowKey={(a) => a.id}
          loading={data.loading}
          mobileRow={(a) => (
            <div className="text-[14px]">
              <div className="truncate">{nameOf(a.target_id)} · {AUDIT_LABELS[a.action] ?? "עודכנו הרשאות"}</div>
              <div className="num text-[13px] text-muted-foreground">{date(a.created_at)} · על ידי {nameOf(a.actor_id)}</div>
            </div>
          )}
          empty={<EmptyLine text="עדיין לא בוצעו שינויים בהרשאות דרך המסך הזה." />}
        />
      </Section>

      <UserSheet
        open={sheetOpen}
        user={editing}
        viewerId={viewer?.id}
        invitation={invitation}
        busy={busy}
        error={error}
        onClose={closeSheet}
        onSubmit={(value) => void saveUser(value, !value.id)}
        onCopied={(text) => toast({ text })}
      />

      <Dialog open={Boolean(confirm)} onOpenChange={(open) => !open && setConfirm(null)}>
        <DialogContent dir="rtl" className="max-w-md">
          <DialogTitle>השבתת {confirm?.full_name}</DialogTitle>
          <DialogDescription className="text-[13px]">
            המשתמש לא יוכל להיכנס לפורטל. ההיסטוריה שלו נשמרת, ואפשר להפעיל אותו מחדש מתפריט ⋯.
          </DialogDescription>
          <DialogFooter className="gap-2">
            <Button
              variant="destructive"
              disabled={busy}
              onClick={async () => {
                if (!confirm) return;
                if (await saveUser({ ...confirm, is_active: false })) setConfirm(null);
              }}
            >
              השבתה
            </Button>
            <Button variant="outline" onClick={() => setConfirm(null)}>ביטול</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppPage>
  );
}

export default function UsersPage() {
  const { hasAccess } = useAdminGuard();
  if (!hasAccess) return null;
  return (
    <Suspense fallback={<div className="px-5 py-4"><SkeletonRows count={10} variant="row" /></div>}>
      <UsersBoard />
    </Suspense>
  );
}
