import { Building2, ListChecks, Package, Settings, Sun, Users, type LucideIcon } from "lucide-react";

/**
 * One navigation config for the sidebar and the phone tabs (spec §2.1). Active is decided by pathname.
 */

export type NavKey = "today" | "team" | "clients" | "activity" | "jobs" | "settings";

export type NavItem = {
  key: NavKey;
  label: string;
  href: string;
  icon: LucideIcon;
  badge?: number;
  managerOnly?: boolean;
  /** Below the divider, muted. */
  secondary?: boolean;
};

type NavUser = { isManager: boolean } | null;

const ITEMS: NavItem[] = [
  { key: "today", label: "היום", href: "/sales", icon: Sun },
  { key: "team", label: "צוות", href: "/sales/team", icon: Users, managerOnly: true },
  { key: "clients", label: "לקוחות", href: "/sales/clients", icon: Building2 },
  { key: "activity", label: "פעילות", href: "/sales/activity", icon: ListChecks },
  { key: "jobs", label: "עבודות", href: "/sales/jobs", icon: Package },
  { key: "settings", label: "הגדרות", href: "/sales/settings", icon: Settings, secondary: true },
];

/** Sidebar items for the viewer; reps never get צוות. */
export function navItems(user: NavUser, badges: Partial<Record<NavKey, number>> = {}): NavItem[] {
  return ITEMS.filter((item) => !item.managerOnly || user?.isManager).map((item) => ({ ...item, badge: badges[item.key] }));
}

export type BottomTab = { key: NavKey | "report"; label: string; href?: string; icon?: LucideIcon; badge?: number };

/** Phone tabs, right → left: היום · לקוחות|צוות · ⊕ דיווח · פעילות · עבודות. */
export function bottomTabs(user: NavUser, badges: Partial<Record<NavKey, number>> = {}): BottomTab[] {
  const byKey = Object.fromEntries(ITEMS.map((item) => [item.key, item])) as Record<NavKey, NavItem>;
  const second = user?.isManager ? byKey.team : byKey.clients;
  const tab = (item: NavItem): BottomTab => ({ key: item.key, label: item.label, href: item.href, icon: item.icon, badge: badges[item.key] });
  return [tab(byKey.today), tab(second), { key: "report", label: "דיווח" }, tab(byKey.activity), tab(byKey.jobs)];
}

/** Which nav item a pathname belongs to (prefix match; "/sales" only exactly). */
export function activeNavKey(pathname: string): NavKey | null {
  if (pathname === "/sales" || pathname === "/sales/") return "today";
  const match = ITEMS.find((item) => item.href !== "/sales" && (pathname === item.href || pathname.startsWith(`${item.href}/`)));
  return match?.key ?? null;
}

/** Fallback title for the phone header when a page has not registered one (old pages during the transition). */
export function titleForPath(pathname: string): string {
  const key = activeNavKey(pathname);
  if (key) return ITEMS.find((item) => item.key === key)?.label ?? "";
  if (pathname.startsWith("/sales/report")) return "דיווח מהיר";
  if (pathname.startsWith("/sales/ai")) return "שאלו את הנתונים";
  return "";
}
