"use client";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import type { PortalUser } from "@/lib/auth/portal-session";
import { usePathname, useRouter } from "next/navigation";
import { canOpenPage, landingForRole } from "@/lib/auth/portal-policy";
const Context = createContext<{
  user: PortalUser | null;
  loading: boolean;
  error: boolean;
  refresh: () => Promise<void>;
}>({ user: null, loading: true, error: false, refresh: async () => {} });
export function PortalProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PortalUser | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const r = await fetch("/api/auth/session", { cache: "no-store" });
      if (!r.ok) throw Error();
      const d = await r.json();
      setUser(d.user);
      if (d.user?.portal_role === "admin")
        localStorage.setItem("isAdmin", "true");
      else localStorage.removeItem("isAdmin");
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    localStorage.removeItem("adminPassword");
    void refresh();
    const timer = setInterval(() => void refresh(), 60000);
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);
  return (
    <Context.Provider value={{ user, loading, error, refresh }}>
      {children}
    </Context.Provider>
  );
}
export const usePortal = () => useContext(Context);
export function PortalGate({ children }: { children: ReactNode }) {
  const { user, loading, error, refresh } = usePortal(),
    path = usePathname(),
    router = useRouter();
  const allowed = !!user && canOpenPage(user.portal_role, path);
  useEffect(() => {
    if (!loading && !error && !allowed)
      router.replace(user ? landingForRole(user.portal_role) : "/sign-in");
  }, [user, loading, error, allowed, router]);
  if (error)
    return (
      <div dir="rtl" className="mx-auto max-w-md p-8">
        <p>לא ניתן לבדוק את ההרשאות כרגע.</p>
        <button className="mt-4 underline" onClick={() => void refresh()}>
          ניסיון נוסף
        </button>
      </div>
    );
  if (loading || !allowed)
    return (
      <p dir="rtl" role="status" className="p-8 text-center">
        בודקים את פרטי הכניסה…
      </p>
    );
  return <>{children}</>;
}
