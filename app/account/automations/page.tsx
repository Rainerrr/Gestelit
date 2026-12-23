"use client";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { BellRing, Mail, ArrowUpLeft, Eye, Check } from "lucide-react";
import { usePortal } from "@/contexts/PortalContext";
import { AppPage } from "@/components/kit/page/app-page";
import { Button } from "@/components/ui/button";
import {
  api,
  currentDevice,
  detachDevice,
  pushSupported,
  subscribeDevice,
  updateDelivery,
} from "@/lib/automations/device";
import { briefingTime, WALL_TIME } from "@/lib/automations/schedule";
import styles from "./page.module.css";

type Prefs = {
  enabled: boolean;
  time: string;
  emailReady: boolean;
  publicKey: string | null;
  last: { state: string; updated_at: string } | null;
};
const status: Record<string, string> = {
  accepted: "הדוח הועבר לספק הדואר",
  failed: "שליחת הדוח נכשלה",
  pending: "הדוח ממתין לשליחה",
  skipped: "השליחה דולגה",
};
const topics = {
  sales: "הפעילות שלך אתמול והלקוחות שצריך לחזור אליהם",
  admin: "דיווחי ייצור, מכירות ורכש, עבודות באיחור ומשימות להיום",
  purchasing: "חשבוניות רכש מאתמול ופרטים חסרים שכדאי להשלים",
};
function Schedule() {
  const { user } = usePortal();
  const query = useSearchParams();
  const proposal = query?.get("time") ?? "";
  const [prefs, setPrefs] = useState<Prefs>();
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [enabled, setEnabled] = useState(false);
  const [time, setTime] = useState("09:00");
  const [device, setDevice] = useState<
    "unsupported" | "on" | "off" | "checking"
  >("checking");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState("");
  const [note, setNote] = useState("");
  const [deviceNote, setDeviceNote] = useState("");
  const [preview, setPreview] = useState(query?.has("preview") ?? false);
  const [html, setHtml] = useState("");
  const [previewFailed, setPreviewFailed] = useState(false);
  useEffect(() => {
    let live = true;
    const proposed = WALL_TIME.test(proposal);
    fetch(api, { cache: "no-store", signal: AbortSignal.timeout(12000) })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const saved: Prefs = await r.json();
        if (!live) return;
        setPrefs(saved);
        setEnabled(proposed || saved.enabled);
        setTime(proposed ? proposal : saved.time);
        setNote(
          proposed
            ? "הכנתי הצעה לפי הבקשה שלך. כדי להפעיל אותה יש לשמור את ההגדרות."
            : "",
        );
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    if (!pushSupported()) setDevice("unsupported");
    else
      currentDevice()
        .then(async (existing) => {
          const active =
            existing &&
            (
              await updateDelivery({
                action: "status",
                endpoint: existing.endpoint,
              })
            ).registered;
          if (live) setDevice(active ? "on" : "off");
        })
        .catch(() => {
          if (live) setDevice("off");
        });
    return () => {
      live = false;
    };
  }, [proposal, reload]);
  useEffect(() => {
    if (!preview) return;
    let live = true;
    if (window.matchMedia("(max-width: 900px)").matches)
      document
        .getElementById("briefing-preview")
        ?.scrollIntoView({ block: "start" });
    fetch(api + "?preview=1", {
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const data = await r.json();
        if (live) setHtml(data.html);
      })
      .catch(() => {
        if (live) setPreviewFailed(true);
      });
    return () => {
      live = false;
    };
  }, [preview]);
  if (failed)
    return (
      <div role="alert">
        לא ניתן לטעון את ההגדרות.{" "}
        <Button
          variant="outline"
          onClick={() => {
            setFailed(false);
            setReload(reload + 1);
          }}
        >
          לנסות שוב
        </Button>
      </div>
    );
  if (!prefs || !user) return <p role="status">טוענים את ההגדרות…</p>;
  const changed = prefs.time !== time || prefs.enabled !== enabled;
  async function save() {
    setBusy(true);
    setNote("");
    try {
      await updateDelivery({ action: "schedule", enabled, time });
      setPrefs((prev) => prev && { ...prev, enabled, time });
      setNote(
        enabled
          ? prefs?.emailReady
            ? "הדוח יישלח בכל יום בשעה " + time
            : "ההעדפה נשמרה. השליחה תתחיל אחרי חיבור שירות הדואר."
          : "ההגדרות נשמרו. שליחת הדוח במייל כבויה.",
      );
      if (proposal)
        window.history.replaceState(null, "", "/account/automations");
    } catch {
      setNote("השמירה נכשלה. אפשר לנסות שוב.");
    } finally {
      setBusy(false);
    }
  }
  async function toggleDevice() {
    setBusy(true);
    setDeviceNote("");
    try {
      if (device === "on") {
        await detachDevice();
        setDevice("off");
      } else if (prefs?.publicKey) {
        await subscribeDevice(prefs.publicKey);
        setDevice("on");
      }
    } catch {
      setDeviceNote(
        typeof Notification !== "undefined" &&
          Notification.permission === "denied"
          ? "ההתראות חסומות. יש לאפשר אותן בהגדרות המכשיר."
          : "לא ניתן לעדכן התראות במכשיר הזה. נסו שוב.",
      );
    } finally {
      setBusy(false);
    }
  }
  const scheduled = prefs.enabled && prefs.emailReady;
  return (
    <div className={styles.layout}>
      <section className={styles.settings}>
        <div className={styles.dawn}>
          <svg aria-hidden="true" viewBox="0 0 190 126" fill="none">
            <g stroke="currentColor">
              <circle cx="78" cy="98" r="73" strokeDasharray="1 5" />
              <circle cx="78" cy="98" r="59" />
              <path d="M0 98h187M12 106h130M28 114h81" />
            </g>
            <g className={styles.sun}>
              <path d="M32 98a46 46 0 0 1 92 0" fill="#ffd297" />
              <path
                d="M44 82h69m-61-9h52m-42-9h32"
                stroke="#fff4cd"
                strokeWidth="3"
              />
            </g>
          </svg>
          <div className="relative">
            <span>
              {scheduled
                ? "פעיל בכל יום"
                : prefs.enabled
                  ? "ממתין לחיבור הדואר"
                  : "שליחת מייל כבויה"}
            </span>
            <h1>דוח יומי והתראות</h1>
            <p>{topics[user.portal_role]}</p>
          </div>
        </div>
        <div className={styles.body}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = briefingTime(draft);
              if (!parsed) {
                setNote(
                  "נסו לכתוב למשל ״כל בוקר ב־9 סיכום של אתמול״ או לבחור שעה ידנית.",
                );
                return;
              }
              setTime(parsed);
              setEnabled(true);
              setDraft("");
              setNote("ההצעה מוכנה. כדי להפעיל אותה יש לשמור את ההגדרות.");
            }}
          >
            <label htmlFor="request" className="font-medium">
              מתי לשלוח לך את הדוח?
            </label>
            <div className={styles.prompt}>
              <input
                disabled={busy}
                id="request"
                placeholder="כל בוקר ב־9 סיכום של אתמול"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                maxLength={300}
              />
              <button aria-label="עדכון ההצעה" disabled={busy || !draft.trim()}>
                <ArrowUpLeft size={20} />
              </button>
            </div>
          </form>
          <label className={styles.row}>
            <span>
              בכל יום <small>שעון ישראל, כולל סופי שבוע</small>
            </span>
            <input
              dir="ltr"
              disabled={busy}
              required
              aria-label="שעת הדוח"
              type="time"
              value={time}
              onChange={(e) => {
                setTime(e.target.value);
                setNote("");
              }}
            />
          </label>
          <label className={styles.row}>
            <Mail size={21} />
            <span>
              דוח במייל
              <small>
                <bdi dir="ltr">{user.email}</bdi>
              </small>
            </span>
            <input
              disabled={busy}
              role="switch"
              aria-label="דוח במייל"
              type="checkbox"
              checked={enabled}
              onChange={(e) => {
                setEnabled(e.target.checked);
                setNote("");
              }}
            />
          </label>
          {!prefs.emailReady && (
            <p className={styles.hint}>
              שירות הדואר עדיין לא מחובר. אפשר לשמור שעה ולצפות בדוח.
            </p>
          )}
          {prefs.last && (
            <p className={styles.hint}>
              {status[prefs.last.state]} ·{" "}
              <bdi>
                {new Date(prefs.last.updated_at).toLocaleString("he-IL", {
                  timeZone: "Asia/Jerusalem",
                  dateStyle: "short",
                  timeStyle: "short",
                })}
              </bdi>
            </p>
          )}
          <div className="my-3 flex flex-wrap gap-2">
            <Button
              className="min-h-11 flex-1"
              disabled={busy || !changed || !WALL_TIME.test(time)}
              onClick={save}
            >
              <Check size={16} />
              שמירת הגדרות
            </Button>
            <Button
              className="min-h-11 flex-1"
              variant="outline"
              aria-expanded={preview}
              onClick={() => {
                setPreview(!preview);
                setHtml("");
                setPreviewFailed(false);
              }}
            >
              <Eye size={16} />
              {preview ? "סגירת הדוח" : "תצוגה מקדימה"}
            </Button>
          </div>
          <p className={styles.hint} role="status">
            {note}
          </p>
        </div>
      </section>
      {preview && (
        <section className={styles.preview} id="briefing-preview">
          <h2>כך ייראה המייל</h2>
          {previewFailed ? (
            <p role="alert">לא ניתן להפיק את הדוח. סגרו את התצוגה ונסו שוב.</p>
          ) : html ? (
            <iframe sandbox="" title="תצוגה מקדימה של המייל" srcDoc={html} />
          ) : (
            <p role="status">מכינים את הדוח לפי ההרשאות שלך…</p>
          )}
        </section>
      )}
      <section className={styles.device}>
        <div className={styles.row}>
          <BellRing size={21} />
          <h2>התראות במכשיר הזה</h2>
        </div>
        <p className={styles.hint}>
          תזכורת בשעת הדוח אם יש משימות דחופות
          {user.portal_role === "sales"
            ? " וגם התראות על מעקב והצעות מחיר"
            : user.portal_role === "admin"
              ? " וגם התראות מערכת חדשות"
              : ""}
          . במסך הנעילה לא יוצגו פרטי לקוחות או עבודות.
        </p>
        {device === "unsupported" ? (
          <p className={styles.hint}>
            באייפון יש להוסיף את האתר למסך הבית דרך תפריט השיתוף ולפתוח משם.
            במכשירים אחרים יש לפתוח בדפדפן שתומך בהתראות.
          </p>
        ) : device !== "on" && !prefs.publicKey ? (
          <p className={styles.hint}>שירות ההתראות עדיין לא מחובר.</p>
        ) : (
          <Button
            variant="outline"
            className="mt-3 min-h-11 w-full"
            disabled={busy || device === "checking"}
            onClick={toggleDevice}
          >
            {device === "on" ? "כיבוי התראות במכשיר" : "הפעלת התראות במכשיר"}
          </Button>
        )}
        <p role="status" className={styles.hint}>
          {deviceNote}
        </p>
      </section>
    </div>
  );
}
export default function Automations() {
  return (
    <AppPage variant="reading" className="max-w-[1060px]">
      <Suspense>
        <Schedule />
      </Suspense>
    </AppPage>
  );
}
