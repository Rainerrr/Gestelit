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

function errorLabel(code: string) {
  const labels: Record<string, string> = {
    EMAIL_PASSWORD_REQUIRED: "צריך למלא אימייל וסיסמה",
    INVALID_EMAIL_OR_PASSWORD: "האימייל או הסיסמה לא נכונים",
    SALES_LOGIN_FAILED: "לא הצלחנו להתחבר. נסו שוב.",
    SALES_LOGIN_RATE_LIMITED:
      "היו יותר מדי ניסיונות כניסה. חכו כמה דקות ונסו שוב.",
    AUTHORIZATION_UNAVAILABLE:
      "לא הצלחנו לבדוק את ההרשאות כרגע. נסו שוב בעוד רגע.",
    SALES_AUTHORIZATION_UNAVAILABLE:
      "מערכת ההרשאות לא זמינה כרגע. נסו שוב בעוד כמה דקות.",
  };
  return labels[code] ?? "לא הצלחנו להתחבר כרגע. נסו שוב.";
}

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
    try {
      const r = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const d = await r.json();
      if (!r.ok) throw Error(d.error);
      localStorage.removeItem("isAdmin");
      await refresh();
      router.replace(d.redirectTo);
      router.refresh();
    } catch (loginError) {
      setError(
        errorLabel(
          loginError instanceof Error
            ? loginError.message
            : "SALES_LOGIN_FAILED",
        ),
      );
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
              <div className="rounded-xl border border-red-500/30 bg-red-50 p-3 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-200">
                {error}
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
