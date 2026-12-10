"use client";

import Link from "next/link";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { badgeCount } from "@/lib/format/display";
import { MODES, useThemeMode, type AccountLink } from "@/components/kit/shell/account-menu";
import type { SideNavGroup } from "@/components/kit/shell/side-nav";

/**
 * "עוד" (admin spec §2.2): the grouped nav as a bottom sheet, with the account items at its TOP
 * (החשבון שלי · מה העוזר זוכר · ערכת צבע · יציאה is in the account menu of the header).
 */
export function MoreSheet({ open, onOpenChange, groups, activeKey, accountLinks }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groups: SideNavGroup[];
  activeKey: string | null;
  accountLinks: AccountLink[];
}) {
  const { mode, choose } = useThemeMode();
  const close = () => onOpenChange(false);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" dir="rtl" className="flex max-h-[85dvh] flex-col gap-0 rounded-t-[10px] p-0">
        <SheetTitle className="sr-only">עוד</SheetTitle>
        <div className="min-h-0 flex-1 overflow-y-auto pb-[env(safe-area-inset-bottom)]">
          <ul className="border-b px-2 py-2">
            {accountLinks.map((link) => (
              <li key={link.href}>
                <Link href={link.href} onClick={close} className="flex min-h-11 items-center rounded-md px-3 text-[15px] hover:bg-sunken">{link.label}</Link>
              </li>
            ))}
            <li className="flex min-h-11 items-center gap-2 px-3 text-[15px]">
              <span className="flex-1">ערכת צבע</span>
              {/* The same three choices and words as the desktop account menu: מכשיר · בהיר · כהה. */}
              {MODES.map((option) => (
                <button key={option.value} type="button" aria-pressed={mode === option.value} aria-label={option.name} onClick={() => choose(option.value)} className={cn("h-9 rounded-md border px-3 text-[14px]", mode === option.value ? "border-primary bg-primary-tint text-primary" : "hover:bg-sunken")}>
                  {option.label}
                </button>
              ))}
            </li>
          </ul>
          {groups.map((group) => (
            <section key={group.group} className="px-2 py-2">
              {group.label ? <h3 className="px-3 pb-1 text-[12px] font-semibold text-ink-3">{group.label}</h3> : null}
              <ul>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = item.key === activeKey;
                  return (
                    <li key={item.key}>
                      <Link href={item.href} onClick={close} aria-current={active ? "page" : undefined} className={cn("flex min-h-11 items-center gap-3 rounded-md px-3 text-[15px]", active ? "bg-primary-tint font-semibold" : "hover:bg-sunken")}>
                        <Icon className={cn("h-4 w-4", active ? "text-primary" : "text-ink-3")} strokeWidth={1.75} aria-hidden />
                        <span className="flex-1">{item.label}</span>
                        {item.badge ? <bdi dir="ltr" className={cn("num text-[13px]", item.badgeTone === "late" ? "text-late" : item.badgeTone === "due" ? "text-due" : "text-muted-foreground")}>{badgeCount(item.badge)}</bdi> : null}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}
