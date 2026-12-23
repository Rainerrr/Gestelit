"use client";

import { FormEvent, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  IdCard,
  LogIn,
  QrCode,
} from "lucide-react";
import { PrintEntry } from "@/components/brand/print-entry";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTranslation } from "@/hooks/useTranslation";
import { Spinner } from "@/components/ui/spinner";
import { useWorkerSession } from "@/contexts/WorkerSessionContext";
import { fetchWorkerActiveSessionApi, loginWorkerApi } from "@/lib/api/client";
import {
  getPersistedSessionState,
  clearPersistedSessionState,
} from "@/lib/utils/session-storage";
import { readStationParam, stationPagePath } from "@/lib/worker/station-param";

const subscribeToNothing = () => () => {};
// `?station=<code>` from a station QR poster. Read on the client only so the
// server render (no query string) and hydration agree.
const getStationParamSnapshot = () => readStationParam(window.location.search);
const getStationParamServerSnapshot = () => null;

export default function LoginPage() {
  const router = useRouter();
  const { t, language } = useTranslation();
  const {
    setWorker,
    reset,
    setPendingRecovery,
  } = useWorkerSession();
  const formRef = useRef<HTMLFormElement>(null);
  const [workerId, setWorkerId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isAutoLogging, setIsAutoLogging] = useState(false);
  const autoLoginAttempted = useRef(false);
  const stationCode = useSyncExternalStore(
    subscribeToNothing,
    getStationParamSnapshot,
    getStationParamServerSnapshot,
  );

  // Auto-login on refresh: check sessionStorage for persisted session state
  // and automatically trigger login flow to show recovery dialog
  useEffect(() => {
    if (autoLoginAttempted.current) return;
    autoLoginAttempted.current = true;

    const persisted = getPersistedSessionState();
    if (persisted?.workerCode) {
      setWorkerId(persisted.workerCode);
      setIsAutoLogging(true);
      // Use requestAnimationFrame to ensure state is updated before submit
      requestAnimationFrame(() => {
        formRef.current?.requestSubmit();
      });
    }
  }, []);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedId = workerId.trim();

    if (!trimmedId) {
      setError(t("login.error.required"));
      return;
    }

    setIsSubmitting(true);
    try {
      const worker = await loginWorkerApi(trimmedId);
      reset();
      setWorker(worker);
      // Store worker code for API authentication
      if (typeof window !== "undefined") {
        window.localStorage.setItem("workerCode", worker.worker_code);
      }
      setError(null);
      let activeSession = null;
      try {
        activeSession = await fetchWorkerActiveSessionApi(worker.id);
      } catch (sessionError) {
        console.error("[login] Failed to fetch active session", sessionError);
      }
      if (activeSession) {
        // Session recovery still goes to station page where the recovery dialog is shown
        setPendingRecovery(activeSession);
        router.push(stationPagePath(stationCode));
        return;
      }
      // New flow: station selection first, job selection deferred to production entry
      router.push(stationPagePath(stationCode));
    } catch {
      setError(t("login.error.notFound"));
      // Clear persisted state if auto-login fails (worker code no longer valid)
      if (isAutoLogging) {
        clearPersistedSessionState();
      }
    } finally {
      setIsSubmitting(false);
      setIsAutoLogging(false);
    }
  };

  return (
    <main>
      <PrintEntry worker language={language} tools={
        <Button type="button" variant="ghost" onClick={() => router.push("/")} className="gap-2">
          <ArrowRight size={18} aria-hidden />{t("common.back")}
        </Button>
      }>
        <h1>{t("login.title")}</h1>
        <p className="my-5 text-base text-muted-foreground">{t("login.subtitle")}</p>
            <form ref={formRef} onSubmit={handleSubmit} className="space-y-5">
              <div className="space-y-2">
                <Label htmlFor="worker" className="text-sm font-medium text-foreground">
                  {t("login.workerIdLabel")}
                </Label>
                <div className="relative">
                  <IdCard className="pointer-events-none absolute right-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    id="worker"
                    dir="ltr"
                    inputMode="numeric"
                    autoComplete="off"
                    autoFocus
                    placeholder="4582"
                    value={workerId}
                    onChange={(event) => {
                      setWorkerId(event.target.value);
                      if (error) setError(null);
                    }}
                    className="h-14 rounded-xl border-border bg-card pr-12 text-left text-xl font-semibold tracking-wide text-foreground placeholder:text-base placeholder:font-normal placeholder:tracking-normal focus-visible:ring-primary/40 md:h-14 md:text-xl"
                  />
                </div>
              </div>

              {stationCode ? (
                <div className="flex items-center gap-2 rounded-xl border border-primary/25 bg-primary/10 px-4 py-3 text-sm text-foreground">
                  <QrCode className="h-4 w-4 shrink-0 text-primary" />
                  <span>
                    {t("login.stationHint", { code: stationCode })}
                  </span>
                </div>
              ) : null}

              {error ? (
                <Alert variant="destructive" className="rounded-xl border-rose-600/30 bg-rose-50 text-right dark:border-rose-500/30 dark:bg-rose-500/10">
                  <AlertCircle className="h-4 w-4" />
                  <AlertTitle className="text-rose-700 dark:text-rose-400">{t("login.title")}</AlertTitle>
                  <AlertDescription className="text-rose-600 dark:text-rose-300">{error}</AlertDescription>
                </Alert>
              ) : null}

              <Button
                type="submit"
                size="lg"
                disabled={isSubmitting || isAutoLogging}
                className="h-12 w-full rounded-xl bg-primary text-base font-semibold text-primary-foreground hover:bg-primary/90"
              >
                {(isSubmitting || isAutoLogging) ? (
                  <span className="flex items-center gap-2">
                    <Spinner size="sm" className="flex-row gap-0 [&>div]:border-primary-foreground [&>div]:border-t-transparent" />
                    {t("login.loading")}
                  </span>
                ) : (
                  <>
                    <LogIn className="h-5 w-5" />
                    {t("login.submit")}
                  </>
                )}
              </Button>
            </form>
        <ol className="mt-10 divide-y border-y">
          {(["worker","station","recovery"] as const).map((step, i) => (
            <li key={step} className="flex items-baseline gap-4 py-3">
              <span aria-hidden className="font-mono text-sm text-primary">0{i+1}</span>
              <span className="text-base font-semibold">{t(`login.context.${step}Title`)}</span>
              <span className="text-sm text-muted-foreground">{t(`login.context.${step}Description`)}</span>
            </li>
          ))}
        </ol>
      </PrintEntry>
    </main>
  );
}
