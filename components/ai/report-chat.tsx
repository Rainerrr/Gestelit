"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowUp, Check, Mail, X } from "lucide-react";
import {
  catalog,
  isReportRequest,
  type ReportPlan,
} from "@/lib/automations/items";
import { Button } from "@/components/ui/button";
import styles from "./report-chat.module.css";

type Preview = {
  token: string;
  plan: ReportPlan;
  email: string;
  ready: boolean;
  html: string;
};
const copy: Record<string, string> = {
  CLARIFY:
    "לא הצלחתי להתאים את הבקשה לדוח היומי. אפשר לבחור משימות, נתונים מאתמול או פירוט פעילות, ולציין שעה אחת ביום.",
  OUT_OF_SCOPE:
    "הבקשה כוללת מידע מחוץ להרשאות שלך. אפשר לנסח מחדש לפי התחומים שפתוחים לך.",
  FORBIDDEN: "אין גישה להגדרת הדוח בחשבון הזה.",
  STALE_PREVIEW:
    "התצוגה פגה או שההגדרות השתנו. יש להכין תצוגה חדשה לפני האישור.",
  RATE_LIMITED: "התקבלו הרבה בקשות. אפשר לנסות שוב בעוד דקה.",
  BAD_INPUT: "אפשר לכתוב עד 1,600 תווים.",
};
async function send(body: unknown, signal: AbortSignal) {
  const response = await fetch("/api/account/automations/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
  });
  const json = await response.json();
  if (!response.ok) throw Error(json.error);
  return json;
}

export function useReportChat(owner: string | null) {
  const [request, setRequest] = useState<{
    owner: string;
    text: string;
  } | null>(null);
  // A closed dock, a changed session or a different tab must not re-submit an old draft.
  if (request && request.owner !== owner) setRequest(null);
  function begin(text: string) {
    if (!owner || !isReportRequest(text)) return false;
    setRequest({ owner, text });
    return true;
  }
  const panel =
    request && request.owner === owner ? (
      <ReportChat
        key={owner}
        initial={request.text}
        close={() => setRequest(null)}
      />
    ) : null;
  return { begin, panel, clear: () => setRequest(null) };
}

function ReportChat({
  initial,
  close,
}: {
  initial: string;
  close: () => void;
}) {
  const [prompt, setPrompt] = useState(initial);
  const [edit, setEdit] = useState("");
  const [draft, setDraft] = useState<Preview>();
  const [loaded, setLoaded] = useState(false);
  const [phase, setPhase] = useState<
    "loading" | "review" | "saving" | "saved" | "error"
  >("loading");
  const [problem, setProblem] = useState("");
  const previous = useRef<string | undefined>(undefined);
  const current = useRef<AbortController | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const saving = phase === "saving",
    loading = phase === "loading";
  async function preview(message: string) {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    setPhase("loading");
    setDraft(undefined);
    setLoaded(false);
    setEdit("");
    setPrompt(message);
    setProblem("");
    scroll.current?.scrollTo(0, 0);
    try {
      const result: Preview = await send(
        { action: "preview", prompt: message, previous: previous.current },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (!result.html || !result.token) throw Error("UNAVAILABLE");
      previous.current = result.token;
      setDraft(result);
      setPhase("review");
    } catch (err) {
      if (controller.signal.aborted) return;
      const code = err instanceof Error ? err.message : "";
      if (code === "STALE_PREVIEW") previous.current = undefined;
      setProblem(copy[code] ?? "לא הצלחנו להפיק תצוגה מקדימה. אפשר לנסות שוב.");
      setPhase("error");
      setEdit(message);
    }
  }
  useEffect(() => {
    const timer = setTimeout(() => void preview(initial), 0);
    return () => {
      clearTimeout(timer);
      current.current?.abort();
    };
  }, [initial]);
  async function approve() {
    if (!draft || !loaded || phase !== "review" || edit.trim()) return;
    const controller = new AbortController();
    current.current = controller;
    setPhase("saving");
    try {
      const result = await send(
        { action: "approve", token: draft.token },
        controller.signal,
      );
      if (!result.saved) throw Error();
      setDraft({ ...draft, ready: result.ready });
      setPhase("saved");
      window.dispatchEvent(new Event("gestelit:briefing-saved"));
    } catch (err) {
      const code = err instanceof Error ? err.message : "";
      previous.current = undefined;
      setDraft(undefined);
      setPhase("error");
      setEdit(prompt);
      setProblem(
        copy[code] ??
          "לא התקבל אישור שמירה. בדקו את הגדרות הדוח לפני ניסיון נוסף.",
      );
    }
  }
  if (phase === "saved" && draft)
    return (
      <div className={styles.saved} dir="rtl">
        <Check aria-hidden />
        <h3>הדוח נשמר</h3>
        <p role="status">
          {draft.plan.enabled
            ? draft.ready
              ? "הדוח יישלח בכל יום בשעה " + draft.plan.time
              : "השליחה תתחיל אחרי חיבור שירות המייל."
            : "השליחה במייל עדיין כבויה."}
        </p>
        <Button onClick={close}>חזרה לשיחה</Button>
      </div>
    );
  return (
    <section className={styles.panel} aria-label="עריכת הדוח היומי" dir="rtl">
      <div className={styles.top}>
        <Mail size={18} />
        <strong>טיוטת הדוח היומי</strong>
        <button
          disabled={saving}
          type="button"
          onClick={close}
          aria-label="ביטול הטיוטה"
        >
          <X size={18} />
        </button>
      </div>
      <div className={styles.scroll} ref={scroll}>
        <p className={styles.message}>
          <bdi>{prompt}</bdi>
        </p>
        {loading && <p role="status">מכינים תצוגה לפי ההרשאות שלך…</p>}
        {problem && <p role="alert">{problem}</p>}
        {draft && (
          <>
            <div className={styles.meta}>
              <strong>
                {draft.plan.enabled ? "בכל יום" : "שליחת מייל כבויה"} ·{" "}
                <bdi dir="ltr">{draft.plan.time}</bdi>
              </strong>{" "}
              · שעון ישראל
              <div>
                <bdi dir="ltr">{draft.email}</bdi>
              </div>
              <p>{draft.plan.items.map((id) => catalog[id][2]).join(" · ")}</p>
              {draft.plan.enabled && !draft.ready && (
                <p>שירות הדואר עדיין לא מחובר. השליחה תתחיל אחרי החיבור.</p>
              )}
            </div>
            <iframe
              title="תצוגה מקדימה של הדוח היומי"
              sandbox=""
              srcDoc={draft.html}
              onLoad={() => setLoaded(true)}
            />
          </>
        )}
      </div>
      {!loading && (
        <div className={styles.actions}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!saving && edit.trim()) void preview(edit.trim());
            }}
          >
            <textarea
              aria-label="שינוי תוכן הדוח"
              placeholder="מה לשנות בדוח?"
              rows={1}
              value={edit}
              maxLength={1600}
              disabled={saving}
              onChange={(e) => setEdit(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
            />
            <button
              type="submit"
              disabled={!edit.trim() || saving}
              aria-label="עדכון התצוגה"
            >
              <ArrowUp size={19} />
            </button>
          </form>
          <div className="flex gap-2">
            <Button variant="outline" disabled={saving} onClick={close}>
              ביטול
            </Button>
            {draft && (
              <Button
                className="flex-1"
                onClick={approve}
                disabled={!loaded || saving || !!edit.trim()}
              >
                {saving
                  ? "שומרים…"
                  : draft.plan.enabled
                    ? "אישור ושמירת המשלוח היומי"
                    : "אישור ושמירת התוכן"}
              </Button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
