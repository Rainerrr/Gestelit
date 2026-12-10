"use client";
import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PortalGate, usePortal } from "@/contexts/PortalContext";
import { landingForRole, roleLabels } from "@/lib/auth/portal-policy";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { WhatsAppLinkSection } from "./_components/whatsapp-link-section";
export default function Account() {
  const { user, refresh } = usePortal(),
    router = useRouter();
  const [currentPassword, setCurrent] = useState(""),
    [newPassword, setNew] = useState(""),
    [confirm, setConfirm] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  async function logout() {
    await fetch("/api/auth/session", { method: "DELETE" });
    localStorage.removeItem("isAdmin");
    await refresh();
    router.replace("/sign-in");
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (newPassword !== confirm) {
      setMessage("הסיסמאות אינן תואמות");
      return;
    }
    setBusy(true);
    try {
      const r = await fetch("/api/auth/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      if (!r.ok) {
        const d = await r.json();
        setMessage(
          d.error === "INVALID_CURRENT_PASSWORD"
            ? "הסיסמה הנוכחית שגויה"
            : "לא ניתן לשנות את הסיסמה כרגע. נסו שוב.",
        );
        return;
      }
      await refresh();
      router.replace("/sign-in");
    } catch {
      setMessage("לא ניתן לשמור כרגע. נסו שוב.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <PortalGate>
      <main dir="rtl" className="mx-auto min-h-dvh max-w-lg space-y-6 p-6">
        <Link
          href={user ? landingForRole(user.portal_role) : "/sign-in"}
          className="text-primary"
        >
          חזרה לסביבת העבודה
        </Link>
        <h1 className="text-2xl font-semibold">החשבון שלי</h1>
        <section className="rounded-xl border bg-card p-5">
          <p className="font-semibold">{user?.full_name}</p>
          <p dir="ltr" className="text-right">
            {user?.email}
          </p>
          <p className="mt-2 text-sm text-muted-foreground">
            {user && roleLabels[user.portal_role]}
          </p>
        </section>
        {/* AI memory (p6) */}
        <Link
          href="/account/memory"
          className="flex items-center justify-between gap-3 rounded-xl border bg-card p-5 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
        >
          <span>
            <span className="block font-semibold">הזיכרון שלי</span>
            <span className="mt-1 block text-sm text-muted-foreground">
              מה שהעוזר זוכר עליך: העדפות, ברירות מחדל ומידע על לקוחות וספקים. אפשר לקרוא, לערוך ולמחוק.
            </span>
          </span>
          <span aria-hidden className="text-slate-500">‹</span>
        </Link>
        <WhatsAppLinkSection />
        <form
          className="space-y-4 rounded-xl border bg-card p-5"
          onSubmit={submit}
        >
          <h2 className="text-lg font-semibold">שינוי סיסמה</h2>
          <p className="text-sm text-muted-foreground">
            לפחות 12 תווים. אחרי השינוי תתבקשו להתחבר מחדש בכל המכשירים.
          </p>
          <label className="block">
            סיסמה נוכחית
            <Input
              dir="ltr"
              autoComplete="current-password"
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrent(e.target.value)}
            />
          </label>
          <label className="block">
            סיסמה חדשה
            <Input
              dir="ltr"
              autoComplete="new-password"
              type="password"
              required
              minLength={12}
              maxLength={256}
              value={newPassword}
              onChange={(e) => setNew(e.target.value)}
            />
          </label>
          <label className="block">
            אימות סיסמה
            <Input
              dir="ltr"
              autoComplete="new-password"
              type="password"
              required
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </label>
          {message && (
            <p role="alert" className="text-red-700">
              {message}
            </p>
          )}
          <Button disabled={busy}>שמירת סיסמה</Button>
        </form>
        <Button variant="outline" onClick={() => void logout()}>
          יציאה מהמערכת
        </Button>
      </main>
    </PortalGate>
  );
}
