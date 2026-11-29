"use client";
import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { GestelitLogo } from "@/components/brand/gestelit-logo";
export default function Activate() {
  const [token, setToken] = useState(""),
    [password, setPassword] = useState(""),
    [confirm, setConfirm] = useState(""),
    [message, setMessage] = useState(""),
    [done, setDone] = useState(false),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    setToken(window.location.hash.slice(1));
    history.replaceState(null, "", window.location.pathname);
  }, []);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password !== confirm) {
      setMessage("הסיסמאות אינן תואמות");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const r = await fetch("/api/auth/activate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      if (!r.ok) throw Error();
      setDone(true);
    } catch {
      setMessage("הקישור אינו תקף או שפג תוקפו. בקשו ממנהל המערכת הזמנה חדשה.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main
      dir="rtl"
      className="flex min-h-dvh items-center justify-center bg-muted/30 p-5"
    >
      <section className="w-full max-w-md rounded-2xl border bg-card p-7">
        <GestelitLogo size="sm" />
        <h1 className="my-5 text-2xl font-semibold">ברוכים הבאים לגסטליט</h1>
        {done ? (
          <>
            <p role="status">הסיסמה נשמרה. אפשר להתחבר למערכת.</p>
            <Button asChild className="mt-5 w-full">
              <Link href="/sign-in">לכניסה למערכת</Link>
            </Button>
          </>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <p className="text-sm text-muted-foreground">
              בחרו סיסמה אישית של לפחות 12 תווים.
            </p>
            <label className="block">
              סיסמה חדשה
              <Input
                autoComplete="new-password"
                type="password"
                dir="ltr"
                required
                minLength={12}
                maxLength={256}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <label className="block">
              אימות סיסמה
              <Input
                autoComplete="new-password"
                type="password"
                dir="ltr"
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
            <Button disabled={busy || !token} className="w-full">
              {busy ? "שומרים…" : "שמירת סיסמה"}
            </Button>
          </form>
        )}
      </section>
    </main>
  );
}
