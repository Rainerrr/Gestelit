"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PRIMARY_ACTION } from "@/components/sales/status-dot";

type LinkStatus =
  | { state: "none" }
  | { state: "pending"; phoneSuffix: string; expiresAt: string | null }
  | { state: "linked"; phoneSuffix: string; verifiedAt: string };

const errorText: Record<string, string> = {
  INVALID_PHONE: "מספר הטלפון אינו תקין.",
  PHONE_IN_USE: "המספר הזה כבר מחובר לחשבון אחר.",
  ALREADY_LINKED: "כבר מחובר מספר לחשבון. יש לנתק אותו קודם.",
  TOO_MANY: "נשלחו יותר מדי קודים. נסו שוב בעוד שעה.",
  INVALID_CODE: "יש להזין קוד בן 6 ספרות.",
  WRONG_CODE: "הקוד שגוי. נסו שוב.",
  EXPIRED: "תוקף הקוד פג. שלחו קוד חדש.",
  NO_PENDING: "תוקף הקוד פג. שלחו קוד חדש.",
  UNAUTHORIZED: "יש להתחבר מחדש.",
};

const formatDate = (value: string) =>
  new Intl.DateTimeFormat("he-IL", { day: "numeric", month: "long", year: "numeric" }).format(new Date(value));

const StatusDot = ({ tone }: { tone: "ok" | "wait" | "off" }) => (
  <span
    aria-hidden
    className={`inline-block h-2 w-2 rounded-full ${tone === "ok" ? "bg-ok" : tone === "wait" ? "bg-due" : "bg-ink-3"}`}
  />
);

export const WhatsAppLinkSection = () => {
  const [enabled, setEnabled] = useState(false);
  const [link, setLink] = useState<LinkStatus | null>(null);
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [message, setMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/account/whatsapp", { cache: "no-store" });
      if (!response.ok) throw new Error();
      const data = await response.json();
      setEnabled(Boolean(data.enabled));
      setLink(data.link as LinkStatus);
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const call = async (method: "POST" | "DELETE", body?: unknown) => {
    setBusy(true);
    setMessage("");
    setNotice("");
    try {
      const response = await fetch("/api/account/whatsapp", {
        method,
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await response.json().catch(() => ({}));
      if (data.link) setLink(data.link as LinkStatus);
      if (!response.ok) {
        setMessage(errorText[data.error] ?? "לא ניתן לשמור כרגע. נסו שוב.");
        return null;
      }
      return data;
    } catch {
      setMessage("לא ניתן לשמור כרגע. נסו שוב.");
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleStart = async (event: FormEvent) => {
    event.preventDefault();
    const data = await call("POST", { action: "start", phone });
    if (!data) return;
    setCode("");
    if (data.codeSent) setNotice("שלחנו קוד אימות בוואטסאפ.");
    else if (data.reason === "disabled") setNotice("שירות הוואטסאפ עדיין לא הופעל, ולכן הקוד לא נשלח.");
    else setMessage("שליחת הקוד נכשלה. נסו שוב.");
  };

  const handleVerify = async (event: FormEvent) => {
    event.preventDefault();
    const data = await call("POST", { action: "verify", code });
    if (data) {
      setPhone("");
      setNotice("המספר חובר בהצלחה.");
    }
  };

  const handleRevoke = async () => {
    const data = await call("DELETE");
    if (data) setNotice("המספר נותק.");
  };

  // Outside production the form stays usable with the service off (the code is printed
  // to the server console), so the flow can be checked locally.
  const canLink = enabled || process.env.NODE_ENV !== "production";

  // Admin spec §5.24: in production the card is hidden while the service is off (unless a number is already
  // linked). Outside production it stays, so the flow can be tested before the service is switched on.
  if (link === null && !loadFailed) return null;
  if (!enabled && link?.state !== "linked" && process.env.NODE_ENV === "production") return null;

  return (
    <section className="space-y-4 border-t pt-6" aria-labelledby="whatsapp-heading">
      <div className="space-y-1">
        <h2 id="whatsapp-heading" className="text-[15px] font-semibold">
          וואטסאפ
        </h2>
        <p className="text-sm text-muted-foreground">
          חיבור המספר שלכם מאפשר לשאול את העוזר של גסטליט ישירות מהוואטסאפ. התשובות כוללות רק נתונים שמותר לכם לראות במערכת.
        </p>
      </div>

      {loadFailed && (
        <p role="alert" className="text-sm text-late">
          לא ניתן לטעון את מצב החיבור כרגע.
        </p>
      )}

      {!enabled && link?.state !== "linked" && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <StatusDot tone="off" />
          השירות עדיין לא הופעל בחברה.
        </p>
      )}

      {link?.state === "linked" && (
        <div className="space-y-3">
          <p className="flex items-center gap-2 text-sm">
            <StatusDot tone="ok" />
            <span>
              מחובר למספר שמסתיים ב-<span dir="ltr">{link.phoneSuffix}</span>, מאז {formatDate(link.verifiedAt)}
            </span>
          </p>
          <Button type="button" variant="outline" disabled={busy} onClick={() => void handleRevoke()}>
            ניתוק המספר
          </Button>
        </div>
      )}

      {link?.state === "pending" && (
        <form className="space-y-3" onSubmit={handleVerify}>
          <p className="flex items-center gap-2 text-sm">
            <StatusDot tone="wait" />
            <span>
              ממתין לאימות של המספר שמסתיים ב-<span dir="ltr">{link.phoneSuffix}</span>. הקוד בתוקף ל-10 דקות.
            </span>
          </p>
          <label className="block">
            קוד אימות
            <Input
              dir="ltr"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              required
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button className={PRIMARY_ACTION} disabled={busy || code.length !== 6}>אימות</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => void handleRevoke()}>
              ביטול
            </Button>
          </div>
        </form>
      )}

      {link?.state === "none" && canLink && (
        <form className="space-y-3" onSubmit={handleStart}>
          <label className="block">
            מספר נייד
            <Input
              dir="ltr"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="050-0000000"
              required
              maxLength={20}
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
            />
          </label>
          <Button className={PRIMARY_ACTION} disabled={busy || !phone.trim()}>שליחת קוד אימות</Button>
        </form>
      )}

      {notice && <p className="text-sm text-muted-foreground">{notice}</p>}
      {message && (
        <p role="alert" className="text-sm text-late">
          {message}
        </p>
      )}
    </section>
  );
};
