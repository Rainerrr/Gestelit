"use client";

import Link from "next/link";
import { PrintSignature } from "@/components/kit/shell/print-navigation";
import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { tokens } from "@/components/kit/tokens";
import { AccountMenu, Avatar, type AccountLink } from "@/components/kit/shell/account-menu";
import { GlobalSearch } from "@/components/kit/shell/global-search";

/**
 * Portal phone header (52px, sticky, admin spec §5.1): title (or "→ {parent}") · 🔍 · avatar. No logo, no
 * hamburger: navigation is the bottom tabs + "עוד".
 */
export function PhoneHeader({ title, back, userName, accountLinks, workspace = "ניהול" }: {
  workspace?: string;
  title: string;
  back?: { href: string; label: string } | null;
  userName: string;
  accountLinks: AccountLink[];
}) {
  return (
    <header className="print-phone sticky top-0 z-30 flex h-[52px] shrink-0 items-center gap-1 border-b bg-card ps-5 pe-2">
      {!back ? <PrintSignature compact /> : null}
      <div className="min-w-0 flex-1">
        {back ? (
          <Link href={back.href} className={cn("inline-flex min-h-11 max-w-full items-center gap-1 text-[16px] font-medium", tokens.focusRing)}>
            <ArrowRight className="h-5 w-5 shrink-0" aria-hidden />
            <span className="truncate">{back.label}</span>
          </Link>
        ) : (
          <div className="flex min-w-0 flex-col leading-tight">
            <span className="text-[12px] font-medium text-primary">{workspace}</span>
            <p className="truncate text-[17px] font-semibold" aria-hidden>{title}</p>
          </div>
        )}
      </div>
      <GlobalSearch variant="icon" />
      <AccountMenu
        links={accountLinks}
        trigger={(
          <button type="button" aria-label="תפריט חשבון" className={cn("flex h-11 w-11 items-center justify-center rounded-md", tokens.focusRing)}>
            <Avatar name={userName} />
          </button>
        )}
      />
    </header>
  );
}
