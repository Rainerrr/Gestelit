"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { addDays, israelDate } from "@/lib/sales/dates";
import { binaStatusLabel, customerCode, date as formatDate, dayKey, money } from "@/lib/sales/format";
import { CLIENT_OWNERSHIP_LABELS } from "@/lib/sales/ownership-label";
import type { ClientProfileView } from "@/lib/sales/data/clients";
import { Section } from "@/components/sales/ui/section";
import { EmptyState, Footnote } from "@/components/sales/ui/states";
import { tokens } from "@/components/sales/ui/tokens";

/**
 * Low-value data, collapsed at the bottom (spec §4.7, H6), full mode only:
 * ▸ חשבוניות ומשלוחים (90 יום) · ▸ פרטי לקוח · ⓘ מקורות הנתונים.
 */

const within90 = (value: string | null) => Boolean(value) && dayKey(value) >= addDays(israelDate(), -89);

type Line = { key: string; title: string; when: string | null; value: string; sortKey: string };

/** BINA delivery states in Hebrew (same wording as the admin BINA dashboard); never show the raw enum. */
const DELIVERY_STATE_LABELS: Record<string, string> = {
  returned_or_received: "חזר / התקבל",
  sent_open: "יצא ופתוח",
  draft_or_unknown: "טיוטה / לא ידוע",
};
const deliveryStateLabel = (state: string) => DELIVERY_STATE_LABELS[state] ?? binaStatusLabel(state);

function InvoicesAndDeliveries({ profile }: { profile: ClientProfileView }) {
  const lines: Line[] = [
    ...profile.invoices.filter((invoice) => within90(invoice.invoice_at)).map((invoice) => ({
      key: `i-${invoice.bina_id}`,
      title: invoice.invoice_no ? `חשבונית ${invoice.invoice_no}` : "חשבונית",
      when: invoice.invoice_at,
      value: money(invoice.total_amount),
      sortKey: invoice.invoice_at ?? "",
    })),
    ...profile.deliveries.filter((delivery) => within90(delivery.delivery_at)).map((delivery) => ({
      key: `d-${delivery.bina_id}`,
      title: delivery.delivery_no ? `משלוח ${delivery.delivery_no}` : "משלוח",
      when: delivery.delivery_at,
      value: delivery.delivery_state ? deliveryStateLabel(delivery.delivery_state) : delivery.total_amount !== null ? money(delivery.total_amount) : "—",
      sortKey: delivery.delivery_at ?? "",
    })),
  ].sort((a, b) => b.sortKey.localeCompare(a.sortKey));

  if (!lines.length) return <div className={tokens.surface}><EmptyState text="אין חשבוניות או משלוחים ב-90 הימים האחרונים." /></div>;
  return (
    <ul className={cn(tokens.surface, tokens.rowDivider)}>
      {lines.map((line) => (
        <li key={line.key} className="flex min-h-11 items-center gap-3 px-3 py-2 text-[15px] lg:text-sm">
          <span className="min-w-0 flex-1 truncate">{line.title}</span>
          <span className="shrink-0 text-[13px] tabular-nums text-muted-foreground">{formatDate(line.when)}</span>
          <span className="w-28 shrink-0 truncate text-end tabular-nums" title={line.value}>{line.value}</span>
        </li>
      ))}
    </ul>
  );
}

function Details({ profile }: { profile: ClientProfileView }) {
  const client = profile.client;
  const items: [string, ReactNode][] = [
    ["קוד לקוח", client.customer_code != null ? <bdi dir="ltr">{customerCode(client.customer_code)}</bdi> : "—"],
    ["קבוצה", client.customer_group || "—"],
    ["אזור", client.area || "—"],
    ["איש קשר", client.contact_person || "—"],
    ["טלפון", client.phone ? <bdi dir="ltr">{client.phone}</bdi> : "—"],
    ["נייד", client.mobile ? <bdi dir="ltr">{client.mobile}</bdi> : "—"],
    ["מייל", client.email ? <bdi dir="ltr">{client.email}</bdi> : "—"],
    ["מספר הנהלת חשבונות", client.bookkeeping_no ? <bdi dir="ltr">{client.bookkeeping_no}</bdi> : "—"],
    ["עוסק / ח.פ.", client.tax_id ? <bdi dir="ltr">{client.tax_id}</bdi> : "—"],
    ["נפתח בתאריך", client.opened_at ? formatDate(client.opened_at) : "—"],
  ];
  return (
    <dl className={cn(tokens.surface, tokens.rowDivider)}>
      {items.map(([label, value]) => (
        <div key={label} className="flex min-h-11 items-center justify-between gap-3 px-3 py-2 text-[15px] lg:text-sm">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0 truncate text-end">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function DataSources({ profile }: { profile: ClientProfileView }) {
  const rows: [string, string][] = [
    ["פעילות בגסטליט", "כל הדיווחים על הלקוח"],
    ["חשבוניות", profile.coverage.invoicesFrom ? `מ-${formatDate(profile.coverage.invoicesFrom)}` : "אין נתון"],
    ["משלוחים", profile.coverage.deliveriesFrom ? `מ-${formatDate(profile.coverage.deliveriesFrom)}` : "אין נתון"],
    ["מנהל לקוח", CLIENT_OWNERSHIP_LABELS[profile.ownership.source] ?? "—"],
    ["היסטוריית פניות מ-BINA", "לא מחוברת"],
  ];
  return (
    <dl className="space-y-1">
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-3">
          <dt className="text-muted-foreground">{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function CustomerMoreSections({ profile, defaultOpen = false }: { profile: ClientProfileView; defaultOpen?: boolean }) {
  return (
    <div id="more" className="scroll-mt-20 space-y-6">
      <Section title="חשבוניות ומשלוחים (90 יום)" collapsible defaultOpen={defaultOpen}>
        <InvoicesAndDeliveries profile={profile} />
      </Section>
      <Section title="פרטי לקוח" collapsible defaultOpen={false}>
        <Details profile={profile} />
      </Section>
      <Footnote info={<DataSources profile={profile} />}>מקורות הנתונים</Footnote>
    </div>
  );
}
