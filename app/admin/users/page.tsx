"use client";
import { useEffect, useState, type FormEvent } from "react";
import { Users, Plus } from "lucide-react";
import { AdminLayout } from "@/app/admin/_components/admin-layout";
import { AdminPageHeader } from "@/app/admin/_components/admin-page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usePortal } from "@/contexts/PortalContext";
import { roleLabels, type PortalRole } from "@/lib/auth/portal-policy";
type User = {
  id?: string;
  email: string;
  full_name: string;
  portal_role: PortalRole;
  is_active: boolean;
  sales_level: string;
  invitation_pending?: boolean;
};
type Audit = {
  id: string;
  actor_id: string;
  target_id: string;
  action: string;
  created_at: string;
};
const blank: User = {
  email: "",
  full_name: "",
  portal_role: "sales",
  is_active: true,
  sales_level: "sales_rep",
};
const selectClass = "mt-2 h-11 w-full rounded-lg border bg-background px-3";
export default function UsersPage() {
  const { user: viewer } = usePortal();
  const [users, setUsers] = useState<User[]>([]),
    [audit, setAudit] = useState<Audit[]>([]),
    [form, setForm] = useState<User | null>(null),
    [search, setSearch] = useState(""),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [invitation, setInvitation] = useState<{
      url: string;
      email: string;
      name: string;
    } | null>(null);
  async function load() {
    setLoading(true);
    setError("");
    try {
      const r = await fetch("/api/admin/users");
      if (!r.ok) throw Error();
      const d = await r.json();
      setUsers(d.users);
      setAudit(d.audit);
    } catch {
      setError("לא ניתן לטעון את המשתמשים. נסו לרענן.");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  async function saveUser(value: User, invite = false) {
    setBusy(true);
    setError("");
    setNotice("");
    setInvitation(null);
    try {
      const r = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...value, invite }),
      });
      const d = await r.json();
      if (!r.ok) {
        setError(
          d.error === "EMAIL_EXISTS"
            ? "קיים כבר משתמש עם כתובת האימייל הזו."
            : d.error === "CANNOT_REMOVE_OWN_ADMIN"
              ? "לא ניתן להסיר את הרשאת הניהול של החשבון שלכם."
              : "השמירה נכשלה. בדקו את הפרטים ונסו שוב.",
        );
        return;
      }
      if (d.invitationUrl)
        setInvitation({
          url: d.invitationUrl,
          email: value.email,
          name: value.full_name,
        });
      else setNotice("ההרשאות נשמרו. המשתמש יתבקש להתחבר מחדש.");
      setForm(null);
      await load();
    } catch {
      setError("לא ניתן לשמור כרגע. נסו שוב.");
    } finally {
      setBusy(false);
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    if (form) void saveUser(form);
  }
  const text = invitation
    ? `היי ${invitation.name},\n\nהנה הקישור להגדרת סיסמה אישית למערכת גסטליט:\n${invitation.url}\n\nהקישור תקף ל-72 שעות. לאחר הגדרת הסיסמה נכנסים עם האימייל ${invitation.email}.\nהמערכת תציג את המודולים שהוגדרו עבורכם.\n`
    : "";
  return (
    <AdminLayout
      header={
        <AdminPageHeader
          icon={Users}
          title="משתמשים והרשאות"
          actions={
            <Button
              onClick={() => {
                setForm({ ...blank });
                setInvitation(null);
                setNotice("");
              }}
            >
              <Plus className="ml-2 h-4 w-4" />
              הזמנת משתמש
            </Button>
          }
        />
      }
    >
      <div className="space-y-6" dir="rtl">
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          כניסה אחת עם אימייל וסיסמה. ההרשאה קובעת אילו מסכים, נתונים וכלי AI
          זמינים לכל משתמש. עובדי ייצור ממשיכים להיכנס עם מספר עובד.
        </p>
        {error && (
          <p
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-700"
          >
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="rounded-lg border bg-muted p-4">
            {notice}
          </p>
        )}
        {invitation && (
          <section className="space-y-4 rounded-xl border border-primary/30 bg-card p-5">
            <h2 className="font-semibold">
              ההזמנה מוכנה עבור {invitation.name}
            </h2>
            <p className="text-sm text-muted-foreground">
              ההזמנה עדיין לא נשלחה. העתיקו את הקישור או פתחו טיוטת אימייל.
              הקישור חד-פעמי ותקף ל-72 שעות; הזמנה חדשה מחליפה את הקודמת.
            </p>
            <Input
              aria-label="קישור הזמנה"
              readOnly
              dir="ltr"
              value={invitation.url}
            />
            <div className="flex flex-wrap gap-3">
              <Button
                variant="outline"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(invitation.url);
                    setNotice("הקישור הועתק");
                  } catch {
                    setNotice("סמנו והעתיקו את הקישור מהשדה.");
                  }
                }}
              >
                העתקת קישור
              </Button>
              <Button asChild>
                <a
                  href={`mailto:${encodeURIComponent(invitation.email)}?subject=${encodeURIComponent("הזמנה למערכת גסטליט")}&body=${encodeURIComponent(text)}`}
                >
                  פתיחת טיוטת אימייל
                </a>
              </Button>
              <Button variant="ghost" onClick={() => setInvitation(null)}>
                סגירה
              </Button>
            </div>
          </section>
        )}
        {form && (
          <form
            onSubmit={submit}
            className="space-y-5 rounded-xl border bg-card p-5"
          >
            <h2 className="text-lg font-semibold">
              {form.id ? "עריכת הרשאות" : "הזמנת משתמש חדש"}
            </h2>
            <div className="grid gap-5 md:grid-cols-2">
              <label>
                שם מלא
                <Input
                  className="mt-2"
                  required
                  maxLength={120}
                  value={form.full_name}
                  onChange={(e) =>
                    setForm({ ...form, full_name: e.target.value })
                  }
                />
              </label>
              <label>
                אימייל
                <Input
                  className="mt-2"
                  required
                  type="email"
                  dir="ltr"
                  disabled={!!form.id}
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                />
              </label>
              <label>
                גישה למערכת
                <select
                  className={selectClass}
                  disabled={form.id === viewer?.id}
                  value={form.portal_role}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      portal_role: e.target.value as PortalRole,
                    })
                  }
                >
                  <option value="sales">מכירות בלבד</option>
                  <option value="purchasing">רכש בלבד</option>
                  <option value="admin">מנהל מערכת — כל המודולים</option>
                </select>
              </label>
              {form.portal_role === "sales" && (
                <label>
                  הרשאות מכירות
                  <select
                    className={selectClass}
                    value={form.sales_level}
                    onChange={(e) =>
                      setForm({ ...form, sales_level: e.target.value })
                    }
                  >
                    <option value="sales_rep">
                      איש מכירות — לקוחות אישיים
                    </option>
                    <option value="sales_manager">
                      מנהל מכירות — נתוני הצוות
                    </option>
                  </select>
                </label>
              )}
            </div>
            <p className="text-sm text-muted-foreground">
              {form.portal_role === "admin"
                ? "גישה מלאה לייצור, רכש, מכירות, AI וניהול משתמשים."
                : form.portal_role === "purchasing"
                  ? "ניתוח רכש, השוואת ספקים ו-AI על נתוני הרכש בלבד."
                  : form.sales_level === "sales_manager"
                    ? "גישה לנתוני צוות המכירות ולשאלות AI על הצוות, ללא גישה לניהול ולרכש."
                    : "רק הלקוחות המשויכים למשתמש, הדיווחים שלו ושאלות AI על הנתונים המותרים לו."}
            </p>
            {form.id && (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  disabled={form.id === viewer?.id}
                  checked={form.is_active}
                  onChange={(e) =>
                    setForm({ ...form, is_active: e.target.checked })
                  }
                />
                משתמש פעיל
              </label>
            )}
            <div className="flex gap-3">
              <Button disabled={busy}>
                {busy ? "שומרים…" : form.id ? "שמירת הרשאות" : "יצירת הזמנה"}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => setForm(null)}
              >
                ביטול
              </Button>
            </div>
          </form>
        )}
        <section className="overflow-hidden rounded-xl border bg-card">
          <div className="flex gap-3 border-b p-4">
            <Input
              aria-label="חיפוש משתמשים"
              placeholder="חיפוש לפי שם או אימייל"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Button
              variant="outline"
              onClick={() => void load()}
              disabled={loading}
            >
              רענון
            </Button>
          </div>
          {loading ? (
            <p role="status" className="p-5">
              טוענים משתמשים…
            </p>
          ) : (
            <div className="divide-y">
              {users
                .filter((u) =>
                  (u.full_name + u.email)
                    .toLowerCase()
                    .includes(search.toLowerCase()),
                )
                .map((u) => (
                  <article
                    key={u.id}
                    className="flex flex-wrap items-center justify-between gap-4 p-4"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold">
                        {u.full_name}
                        {u.id === viewer?.id ? " (החשבון שלך)" : ""}
                      </p>
                      <p
                        dir="ltr"
                        className="break-all text-sm text-muted-foreground"
                      >
                        {u.email}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-sm">
                      <span className="rounded-md bg-secondary px-3 py-1">
                        {roleLabels[u.portal_role]}
                        {u.portal_role === "sales" &&
                        u.sales_level === "sales_manager"
                          ? " · מנהל צוות"
                          : ""}
                      </span>
                      <span>
                        {!u.is_active
                          ? "מושבת"
                          : u.invitation_pending
                            ? "הזמנה ממתינה"
                            : "פעיל"}
                      </span>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setForm({ ...u });
                          setInvitation(null);
                        }}
                      >
                        עריכה
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy || !u.is_active || u.id === viewer?.id}
                        onClick={() => void saveUser(u, true)}
                      >
                        קישור להגדרת סיסמה
                      </Button>
                    </div>
                  </article>
                ))}
            </div>
          )}
        </section>
        <section className="rounded-xl border bg-card p-5">
          <h2 className="mb-3 font-semibold">שינויים אחרונים בהרשאות</h2>
          {audit.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              עדיין לא בוצעו שינויים דרך מסך זה.
            </p>
          ) : (
            <ul className="divide-y text-sm">
              {audit.slice(0, 15).map((a) => (
                <li key={a.id} className="py-3">
                  {new Date(a.created_at).toLocaleString("he-IL")} ·{" "}
                  {users.find((u) => u.id === a.target_id)?.full_name ??
                    "משתמש"}{" "}
                  ·{" "}
                  {a.action === "invitation_created"
                    ? "נוצרה הזמנה"
                    : a.action === "invitation_accepted"
                      ? "הוגדרה סיסמה"
                      : "עודכנו הרשאות"}{" "}
                  · על ידי{" "}
                  {users.find((u) => u.id === a.actor_id)?.full_name ?? "מנהל"}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </AdminLayout>
  );
}
