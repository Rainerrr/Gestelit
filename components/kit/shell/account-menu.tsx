"use client";

import { detachDevice } from "@/lib/automations/device";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { Check } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { usePortal } from "@/contexts/PortalContext";

/**
 * Account menu (spec §2.1 / §4.0): [לקוחות (manager, phone)] · הגדרות · ערכת צבע: לפי המכשיר / בהיר / כהה · יציאה.
 * The app's ThemeProvider has enableSystem=false (not a sales file), so "לפי המכשיר" is kept here: the choice is
 * remembered in localStorage and the light/dark class follows the device's prefers-color-scheme. It is also the
 * default when nothing was chosen yet.
 */

type ThemeMode = "system" | "light" | "dark";
const MODE_KEY = "gestelit:sales:theme-mode";
const MODE_EVENT = "sales:theme-mode";

/**
 * No sales choice stored: follow the device (spec §4.12 "no forced light"). next-themes' own key cannot tell a choice
 * apart, since the sign-in page sets it to light for everyone.
 */
const readMode = (): ThemeMode => {
  try {
    const value = window.localStorage.getItem(MODE_KEY);
    return value === "dark" || value === "light" ? value : "system";
  } catch {
    return "system";
  }
};
const subscribeMode = (listener: () => void) => {
  window.addEventListener(MODE_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(MODE_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
};

export function useThemeMode() {
  const { resolvedTheme, theme, setTheme } = useTheme();
  const stored = useSyncExternalStore(subscribeMode, readMode, () => "light" as ThemeMode);
  // A stored "light" while next-themes says dark means the theme was set elsewhere (old toggle): follow it.
  const mode: ThemeMode = stored === "system" ? "system" : ((theme ?? resolvedTheme) === "dark" ? "dark" : "light");

  const choose = (next: ThemeMode) => {
    try {
      window.localStorage.setItem(MODE_KEY, next);
    } catch {
      // Storage blocked: the class still changes for this page view.
    }
    window.dispatchEvent(new Event(MODE_EVENT));
    if (next === "system") setTheme(window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    else setTheme(next);
  };
  return { mode, choose };
}

/** Keeps the class in line with the device while "לפי המכשיר" is chosen. Mounted once by the shell. */
export function SystemThemeSync() {
  const { setTheme } = useTheme();
  const stored = useSyncExternalStore(subscribeMode, readMode, () => "light" as ThemeMode);
  useEffect(() => {
    if (stored !== "system") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => setTheme(media.matches ? "dark" : "light");
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [stored, setTheme]);
  return null;
}

/** The menu is narrow: "מכשיר" keeps the three cells single-line and equal; the full "לפי המכשיר" is the accessible name. */
export const MODES: { value: ThemeMode; label: string; name?: string }[] = [
  { value: "system", label: "מכשיר", name: "לפי המכשיר" },
  { value: "light", label: "בהיר" },
  { value: "dark", label: "כהה" },
];

const itemClass = "flex min-h-11 w-full items-center rounded px-2 text-start text-[14px] hover:bg-accent lg:min-h-10";

export type AccountLink = { label: string; href: string };

/** Portal account items (admin spec §2.2): החשבון שלי · מה העוזר זוכר. */
export const PORTAL_ACCOUNT_LINKS: AccountLink[] = [
  { label: "החשבון שלי", href: "/account" },
  { label: "דוח יומי והתראות", href: "/account/automations" },
  { label: "מה העוזר זוכר", href: "/account/memory" },
];

export function AccountMenu({ trigger, showClients, align = "end", side, links }: {
  trigger: ReactNode;
  showClients?: boolean;
  align?: "start" | "end";
  side?: "top" | "bottom";
  /** Replaces the sales links (לקוחות · הגדרות). */
  links?: AccountLink[];
}) {
  const [open, setOpen] = useState(false);
  const { mode, choose } = useThemeMode();
  const router = useRouter();
  const { refresh } = usePortal();

  const handleLogout = async () => {
    setOpen(false);
    await detachDevice().catch(() => null);
    await fetch("/api/auth/session", { method: "DELETE" }).catch(() => null);
    try {
      localStorage.removeItem("isAdmin");
    } catch {
      // ignore
    }
    await refresh();
    router.replace("/sign-in");
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent dir="rtl" align={align} side={side} collisionPadding={12} className="w-60 p-1">
        <ul>
          {links ? links.map((link) => (
            <li key={link.href}><Link href={link.href} className={itemClass} onClick={() => setOpen(false)}>{link.label}</Link></li>
          )) : (
            <>
              {showClients ? (
                <li><Link href="/sales/clients" className={itemClass} onClick={() => setOpen(false)}>לקוחות</Link></li>
              ) : null}
              <li><Link href="/sales/settings" className={itemClass} onClick={() => setOpen(false)}>הגדרות</Link></li>
              {/* The same account pages every portal role has (/account is not reachable only by URL). */}
              {PORTAL_ACCOUNT_LINKS.map((link) => (
                <li key={link.href}><Link href={link.href} className={itemClass} onClick={() => setOpen(false)}>{link.label}</Link></li>
              ))}
            </>
          )}
          <li className="px-2 pb-1 pt-2 text-[12px] text-muted-foreground">ערכת צבע</li>
          <li>
            <div role="radiogroup" aria-label="ערכת צבע" className="grid grid-cols-3 gap-1 px-1 pb-1">
              {MODES.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={mode === option.value}
                  aria-label={option.name}
                  title={option.name}
                  onClick={() => choose(option.value)}
                  className={cn("flex min-h-10 items-center justify-center gap-1 whitespace-nowrap rounded border text-[13px]", mode === option.value ? "border-primary bg-primary-tint text-primary" : "border-border hover:bg-sunken")}
                >
                  {mode === option.value ? <Check className="h-3.5 w-3.5" aria-hidden /> : null}
                  {option.label}
                </button>
              ))}
            </div>
          </li>
          <li className="mt-1 border-t pt-1">
            <button type="button" className={itemClass} onClick={() => void handleLogout()}>יציאה</button>
          </li>
        </ul>
      </PopoverContent>
    </Popover>
  );
}

/** Initials avatar ("RC"). */
export function Avatar({ name, className }: { name: string; className?: string }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] ?? "").join("") || "?";
  return (
    <span aria-hidden className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-sunken text-[12px] font-semibold text-foreground", className)}>
      {initials}
    </span>
  );
}
