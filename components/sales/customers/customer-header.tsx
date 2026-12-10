"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { Mail, Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { monthsText } from "@/lib/sales/format";
import { NO_OWNER_LABEL } from "@/lib/sales/labels";
import type { ClientProfileView } from "@/lib/sales/data/clients";
import { IdCell } from "@/components/sales/ui/cells";
import { PageHeader, type OverflowItem } from "@/components/sales/ui/page-header";
import { toneText, tokens } from "@/components/sales/ui/tokens";

/**
 * Customer page header (spec §4.7). h1 = customer name (+ code), visible on phone too. The owner is the first item
 * of the meta line. Primary "דווח" (the page's only filled button). Contact links only in full mode (owner or
 * manager): mailto/tel on desktop, outline h-11 buttons on phone. Limited mode: no contact, ⋯ = העתקת קוד לקוח only.
 */

export const BACK_TO_CLIENTS = { href: "/sales/clients", label: "לקוחות" } as const;

/** "לא היה קשר חודש / חודשיים / {n} חודשים" from 30 days without contact; amber over 90 days (H14). */
function silenceText(days: number | null) {
  if (days === null || days < 30) return null;
  const months = Math.max(1, Math.floor(days / 30));
  return { text: `לא היה קשר ${monthsText(months)}`, warn: days > 90 };
}

export type CustomerActions = {
  reportHref: string | null;
  onFollowUp?: () => void;
  onQuote?: () => void;
  onCopyCode?: () => void;
  onAsk?: () => void;
  activityHref?: string;
};

export function CustomerHeader({ profile, actions }: { profile: ClientProfileView; actions: CustomerActions }) {
  const full = profile.access === "full";
  const client = profile.client;
  const owner = profile.ownership.accountManager;
  const silence = full ? silenceText(profile.touch.daysSinceContact) : null;
  const phone = full ? client.phone || client.mobile : null;
  const email = full ? client.email : null;

  const meta: { key: string; node: ReactNode }[] = [];
  meta.push({ key: "owner", node: <span className="font-medium text-foreground">{owner ? `מנהל/ת לקוח: ${owner}` : NO_OWNER_LABEL}</span> });
  if (full && client.customer_group) meta.push({ key: "group", node: <>קבוצה: {client.customer_group}</> });
  if (full && client.area) meta.push({ key: "area", node: <>{client.area}</> });
  if (silence) meta.push({ key: "silence", node: <span className={silence.warn ? toneText.warning : undefined}>{silence.text}</span> });

  const overflow: OverflowItem[] = full ? [
    { label: "קביעת חזרה", onSelect: actions.onFollowUp, hidden: !actions.onFollowUp },
    { label: "רישום הצעה", onSelect: actions.onQuote, hidden: !actions.onQuote },
    { label: "העתקת קוד לקוח", onSelect: actions.onCopyCode, hidden: !actions.onCopyCode },
    { label: "שאלו על הלקוח", onSelect: actions.onAsk, hidden: !actions.onAsk },
    { label: "הצג בפעילות", href: actions.activityHref, hidden: !actions.activityHref },
  ] : [
    { label: "העתקת קוד לקוח", onSelect: actions.onCopyCode, hidden: !actions.onCopyCode },
  ];

  const contactLinks = phone || email ? (
    <span className="mt-1 hidden flex-wrap items-center gap-x-4 gap-y-1 lg:flex">
      {email ? (
        <a href={`mailto:${email}`} className={cn("inline-flex items-center gap-1 hover:text-foreground hover:underline", tokens.focusRing)}>
          <Mail className="h-3.5 w-3.5" aria-hidden /><bdi dir="ltr">{email}</bdi>
        </a>
      ) : null}
      {phone ? (
        <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} className={cn("inline-flex items-center gap-1 hover:text-foreground hover:underline", tokens.focusRing)}>
          <Phone className="h-3.5 w-3.5" aria-hidden /><bdi dir="ltr">{phone}</bdi>
        </a>
      ) : null}
    </span>
  ) : null;

  return (
    <div className="space-y-3">
      <PageHeader
        title={client.customer_name}
        titleAddon={client.customer_code !== null && client.customer_code !== undefined ? <IdCell value={client.customer_code} className="shrink-0 text-[13px] font-normal text-muted-foreground" /> : null}
        back={BACK_TO_CLIENTS}
        showTitleOnPhone
        context={(
          <span className="flex flex-col">
            <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              {meta.map((item, index) => (
                <span key={item.key} className="inline-flex items-center gap-1.5">
                  {index > 0 ? <span aria-hidden>·</span> : null}
                  {item.node}
                </span>
              ))}
            </span>
            {contactLinks}
          </span>
        )}
        primary={actions.reportHref ? (
          <Button asChild className="h-11 px-5 lg:h-9">
            <Link href={actions.reportHref} scroll={false} aria-label={`דווח על ${client.customer_name}`}>דווח</Link>
          </Button>
        ) : undefined}
        overflow={overflow}
      />
      {phone || email ? (
        <div className="flex gap-2 lg:hidden">
          {email ? (
            <Button asChild variant="outline" className="h-11 flex-1">
              <a href={`mailto:${email}`}><Mail />מייל</a>
            </Button>
          ) : null}
          {phone ? (
            <Button asChild variant="outline" className="h-11 flex-1">
              <a href={`tel:${phone.replace(/[^\d+]/g, "")}`}><Phone />התקשרות</a>
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
