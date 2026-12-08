"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { ArrowRight, LockKeyhole, LogIn, Mail } from "lucide-react";
import { GestelitLogo } from "@/components/brand/gestelit-logo";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import Link from "next/link";
import { usePortal } from "@/contexts/PortalContext";
import { readJsonResponse } from "@/lib/utils/safe-json";
import {
  describeLoginFailure,
  LOGIN_NETWORK_ERROR,
} from "@/lib/auth/login-errors";
import { resolvePostLoginPath } from "@/lib/auth/next-path";
import { PORTAL_ROLES, type PortalRole } from "@/lib/auth/portal-policy";

export default function SignInPage() {
  const router = useRouter();
  const { refresh } = usePortal();
  const [showPassword, setShowPassword] = useState(false);
  const { setTheme } = useTheme();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    setTheme("light");
  }, [setTheme]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsSubmitting(true);
    setError(null);
    let response: Response;
    try {
      response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
    } catch {
      setError(LOGIN_NETWORK_ERROR);
      setIsSubmitting(false);
      return;
    }
    try {
      const result = await readJsonResponse(response);
      const redirectTo = result.data?.redirectTo;
      if (!result.ok || result.nonJson || typeof redirectTo !== "string") {
        setError(describeLoginFailure(result));
        return;
      }
      const role = (result.data?.user as { portal_role?: unknown } | undefined)
        ?.portal_role;
      const destination = PORTAL_ROLES.includes(role as PortalRole)
        ? resolvePostLoginPath(
            new URLSearchParams(window.location.search).get("next"),
            role as PortalRole,
            redirectTo,
          )
        : redirectTo;
      try {
        localStorage.removeItem("isAdmin");
      } catch {
        // Storage may be blocked; the flag is only a UI hint.
      }
      await refresh();
      router.replace(destination);
      router.refresh();
    } catch {
      setError("לא הצלחנו להתחבר כרגע. נסו שוב.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <main
      dir="rtl"
      className="h-dvh overflow-y-auto bg-[linear-gradient(180deg,hsl(var(--background)),hsl(var(--secondary)))] text-right text-foreground"
    >
      <div className="mx-auto flex min-h-full w-full max-w-sm flex-col justify-center px-4 py-5 lg:max-w-md lg:px-6">
        <section className="rounded-2xl border border-border/80 bg-card p-5 shadow-xl shadow-slate-900/10 lg:p-6">
          <div className="mb-7 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <GestelitLogo size="sm" className="rounded-xl" />
              <div>
                <h1 className="text-xl font-semibold leading-tight">
                  כניסה למערכת
                </h1>
                <p className="text-xs text-muted-foreground">
                  הסביבה שלכם, לפי ההרשאות שלכם
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <ThemeToggle />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => router.push("/")}
                aria-label="חזרה"
                className="shrink-0 rounded-xl text-muted-foreground"
              >
                <ArrowRight className="h-5 w-5" />
              </Button>
            </div>
          </div>

          <form onSubmit={submit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="sales-email">אימייל</Label>
              <div className="relative">
                <Mail className="pointer-events-none absolute right-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="sales-email"
                  dir="ltr"
                  type="email"
                  autoComplete="username"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  className="h-14 rounded-xl pr-12 text-left text-base lg:py-2"
                  placeholder="name@company.co.il"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="sales-password">סיסמה</Label>
              <div className="relative">
                <LockKeyhole className="pointer-events-none absolute right-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="sales-password"
                  dir="ltr"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className="h-14 rounded-xl pr-12 text-left text-base lg:py-2"
                  placeholder="••••••••"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={showPassword}
                onChange={(e) => setShowPassword(e.target.checked)}
              />
              הצגת סיסמה
            </label>
            {error ? (
              <div
                role="alert"
                className="rounded-xl border border-red-500/30 bg-red-50 p-3 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-200"
              >
                <p>{error}</p>
                <Link href="/status" className="mt-1 inline-block underline">
                  בדיקת מצב החיבור
                </Link>
              </div>
            ) : null}

            <Button
              type="submit"
              size="lg"
              disabled={isSubmitting}
              className="h-14 w-full rounded-xl gap-2 text-base"
            >
              <LogIn className="h-5 w-5" />
              {isSubmitting ? "מתחבר..." : "כניסה"}
            </Button>
          </form>
          <p className="mt-4 text-sm text-muted-foreground">
            שכחתם סיסמה? בקשו ממנהל המערכת קישור להגדרת סיסמה חדשה.
          </p>
          <Link
            href="/login"
            className="mt-6 block border-t pt-5 text-center text-sm font-medium text-primary"
          >
            עובדי ייצור? כניסה באמצעות מספר עובד
          </Link>
        </section>
      </div>
    </main>
  );
}
