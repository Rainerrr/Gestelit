"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, LockKeyhole, LogIn, Mail } from "lucide-react";
import { PrintEntry } from "@/components/brand/print-entry";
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
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;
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
    <main dir="rtl">
      <PrintEntry tools={
        <div className="flex items-center gap-2">
          <ThemeToggle />
          <Link href="/" aria-label="חזרה" className="grid size-11 place-items-center"><ArrowRight size={22} /></Link>
        </div>
      }>
        <h1 className="mb-8">כניסה למערכת</h1>
          <form aria-busy={isSubmitting} onSubmit={submit} className="space-y-4">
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
      </PrintEntry>
    </main>
  );
}
