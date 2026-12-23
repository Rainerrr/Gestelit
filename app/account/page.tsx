"use client";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { usePortal } from "@/contexts/PortalContext";
import { roleLabels } from "@/lib/auth/portal-policy";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { Section } from "@/components/kit/page/section";
import { WhatsAppLinkSection } from "./_components/whatsapp-link-section";

/**
 * החשבון שלי (admin spec §5.24): inside the portal shell, reading width. פרטים · סיסמה · "מה העוזר זוכר ›".
 * The WhatsApp card hides itself while the service is off. Sign-out lives in the account menu.
 */
export default function Account() {
  const { user, refresh } = usePortal(),
    router = useRouter();
  const [currentPassword, setCurrent] = useState(""),
    [newPassword, setNew] = useState(""),
    [confirm, setConfirm] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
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
    <AppPage variant="reading" className="max-w-[720px]">
      <PageHeader title="החשבון שלי" context={user ? roleLabels[user.portal_role] : undefined} showTitleOnPhone />
      <Button variant="outline" onClick={() => router.push("/account/automations")}>דוח יומי והתראות</Button>
      <Section title="פרטים">
        <dl className="grid grid-cols-[120px_1fr] gap-y-2 text-[14px]">
          <dt className="text-muted-foreground">שם</dt>
          <dd>{user?.full_name ?? "—"}</dd>
          <dt className="text-muted-foreground">דוא״ל</dt>
          <dd><bdi dir="ltr">{user?.email ?? "—"}</bdi></dd>
          <dt className="text-muted-foreground">תפקיד</dt>
          <dd>{user ? roleLabels[user.portal_role] : "—"}</dd>
        </dl>
      </Section>
      <Section title="מה העוזר זוכר" action={{ label: "פתיחה ›", href: "/account/memory" }}>
        <p className="text-[14px] text-muted-foreground">העדפות, ברירות מחדל ומונחים שביקשתם מ־✦ שאלו לזכור. אפשר לקרוא, לערוך ולמחוק.</p>
      </Section>
      <Section title="שינוי סיסמה">
        <form className="max-w-[420px] space-y-4" onSubmit={submit}>
          <p className="text-[13px] text-muted-foreground">
            לפחות 12 תווים. אחרי השינוי תתבקשו להתחבר מחדש בכל המכשירים.
          </p>
          <label className="block space-y-1 text-[14px]">
            <span>סיסמה נוכחית</span>
            <Input dir="ltr" autoComplete="current-password" type="password" required value={currentPassword} onChange={(e) => setCurrent(e.target.value)} />
          </label>
          <label className="block space-y-1 text-[14px]">
            <span>סיסמה חדשה</span>
            <Input dir="ltr" autoComplete="new-password" type="password" required minLength={12} maxLength={256} value={newPassword} onChange={(e) => setNew(e.target.value)} />
          </label>
          <label className="block space-y-1 text-[14px]">
            <span>אימות סיסמה</span>
            <Input dir="ltr" autoComplete="new-password" type="password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </label>
          {message && (
            <p role="alert" className="text-[13px] text-late">
              {message}
            </p>
          )}
          <Button disabled={busy}>שמירת סיסמה</Button>
        </form>
      </Section>
      <WhatsAppLinkSection />
    </AppPage>
  );
}
