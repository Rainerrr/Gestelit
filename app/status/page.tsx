"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { RotateCw } from "lucide-react";
import { GestelitLogo } from "@/components/brand/gestelit-logo";
import { Button } from "@/components/ui/button";
import {
  isHealthyApiResponse,
  realtimeWebsocketUrl,
  shortCommit,
  STATUS_CHECK_TIMEOUT_MS,
  type CheckState,
} from "@/lib/status/checks";
import { readJsonResponse } from "@/lib/utils/safe-json";

type CheckId = "api" | "stream" | "realtime";

const CHECKS: { id: CheckId; label: string; help: string }[] = [
  {
    id: "api",
    label: "גישה לשרת המערכת",
    help: "הדפדפן לא מגיע לשרת. בדקו את החיבור לאינטרנט, או שרשת המשרד חוסמת את כתובת המערכת.",
  },
  {
    id: "stream",
    label: "עדכונים חיים מהשרת",
    help: "העדכונים החיים לא מגיעים. ייתכן שחומת האש של המשרד בודקת או עוצרת תעבורה רציפה מהשרת.",
  },
  {
    id: "realtime",
    label: "חיבור ישיר לעדכוני הנתונים",
    help: "החיבור הרציף לשירות הנתונים חסום. יש לאפשר אותו בחומת האש של המשרד.",
  },
];

const STATE_TEXT: Record<CheckState, string> = {
  pending: "בודקים…",
  ok: "תקין",
  fail: "נכשל",
};

const DOT_CLASS: Record<CheckState, string> = {
  pending: "bg-muted-foreground/40",
  ok: "bg-emerald-500",
  fail: "bg-red-500",
};

const withTimeout = (run: (done: (ok: boolean) => void) => () => void) =>
  new Promise<boolean>((resolve) => {
    let settled = false;
    let cleanup: () => void = () => {};
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), STATUS_CHECK_TIMEOUT_MS);
    cleanup = run(finish);
  });

const checkApi = async (): Promise<{ ok: boolean; commit: string | null }> => {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), STATUS_CHECK_TIMEOUT_MS);
    const response = await fetch("/api/health", {
      cache: "no-store",
      signal: controller.signal,
    });
    clearTimeout(timer);
    const result = await readJsonResponse(response);
    const ok = isHealthyApiResponse(result.status, result.data);
    return {
      ok,
      commit: ok ? String(result.data?.commit ?? "") : null,
    };
  } catch {
    return { ok: false, commit: null };
  }
};

const checkStream = () =>
  withTimeout((done) => {
    if (typeof EventSource === "undefined") {
      done(false);
      return () => {};
    }
    const source = new EventSource(`/api/status/stream?t=${Date.now()}`);
    source.addEventListener("done", () => done(true));
    source.onerror = () => done(false);
    return () => source.close();
  });

const checkRealtime = () =>
  withTimeout((done) => {
    const url = realtimeWebsocketUrl(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    );
    if (!url || typeof WebSocket === "undefined") {
      done(false);
      return () => {};
    }
    let socket: WebSocket | null = null;
    try {
      socket = new WebSocket(url);
    } catch {
      done(false);
      return () => {};
    }
    socket.onopen = () => done(true);
    socket.onerror = () => done(false);
    return () => {
      try {
        socket?.close();
      } catch {
        // ignore
      }
    };
  });

export default function StatusPage() {
  const [states, setStates] = useState<Record<CheckId, CheckState>>({
    api: "pending",
    stream: "pending",
    realtime: "pending",
  });
  const [commit, setCommit] = useState<string | null>(null);
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);
  const [running, setRunning] = useState(true);
  const runId = useRef(0);

  // Only sets state after awaits, so it is safe to start from an effect.
  const executeChecks = useCallback(async (id: number) => {
    const mark = (check: CheckId, ok: boolean) => {
      if (runId.current !== id) return;
      setStates((prev) => ({ ...prev, [check]: ok ? "ok" : "fail" }));
    };
    await Promise.all([
      checkApi().then((result) => {
        mark("api", result.ok);
        if (runId.current === id) setCommit(shortCommit(result.commit));
      }),
      checkStream().then((ok) => mark("stream", ok)),
      checkRealtime().then((ok) => mark("realtime", ok)),
    ]);
    if (runId.current !== id) return;
    setCheckedAt(new Date());
    setRunning(false);
  }, []);

  const handleRerun = () => {
    const id = ++runId.current;
    setRunning(true);
    setStates({ api: "pending", stream: "pending", realtime: "pending" });
    void executeChecks(id);
  };

  useEffect(() => {
    void executeChecks(++runId.current);
  }, [executeChecks]);

  const allOk = CHECKS.every((check) => states[check.id] === "ok");
  const anyFail = CHECKS.some((check) => states[check.id] === "fail");

  return (
    <div dir="rtl" className="mx-auto w-full max-w-xl text-right">
      <div className="mb-6 flex items-center gap-3">
        <GestelitLogo size="sm" className="rounded-lg" />
        <div>
          <h1 className="text-xl font-semibold">מצב החיבור</h1>
          <p className="text-sm text-muted-foreground">
            בדיקה מהדפדפן הזה, ברשת שבה אתם נמצאים עכשיו
          </p>
        </div>
      </div>

      <section className="rounded-lg border border-border bg-card">
        <ul className="divide-y divide-border">
          {CHECKS.map((check) => {
            const state = states[check.id];
            return (
              <li key={check.id} className="flex items-start gap-3 px-4 py-3">
                <span
                  aria-hidden
                  className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${DOT_CLASS[state]}`}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm font-medium">{check.label}</span>
                    <span
                      className={`text-xs ${state === "fail" ? "text-red-700 dark:text-red-300" : "text-muted-foreground"}`}
                    >
                      {STATE_TEXT[state]}
                    </span>
                  </div>
                  {state === "fail" ? (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {check.help}
                    </p>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
        <p role="status" aria-live="polite" className="text-muted-foreground">
          {running
            ? "הבדיקה רצה…"
            : allOk
              ? "הכול תקין ברשת הזו."
              : anyFail
                ? "יש חסימה ברשת הזו. צלמו את המסך ושלחו למנהל המערכת."
                : ""}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={running}
          onClick={handleRerun}
          className="gap-2"
        >
          <RotateCw className="h-4 w-4" />
          בדיקה חוזרת
        </Button>
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4 text-xs text-muted-foreground">
        <span>
          {commit ? `גרסה ${commit}` : "גרסה לא ידועה"}
          {checkedAt
            ? ` · נבדק ב־${checkedAt.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`
            : ""}
        </span>
        <Link href="/sign-in" className="underline">
          לכניסה למערכת
        </Link>
      </div>
    </div>
  );
}
