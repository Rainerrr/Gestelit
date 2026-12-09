"use client";

import { useState } from "react";
import Link from "next/link";
import { KpiStrip, type KpiItem } from "@/components/sales/ui/kpi-strip";
import { tokens } from "@/components/sales/ui/tokens";
import { cn } from "@/lib/utils";
import { count, money } from "@/lib/sales/format";
import { moneyShort } from "@/lib/format/display";
import { activityHref, splitInvoiced, type TeamData, type TeamPeriod } from "./use-team-data";

/**
 * Team KPI strip (spec §4.8). Desktop (RTL start → end): פעילויות · פגישות שנקבעו · הצעות שנשלחו · נסגרו · לא נסגרו ·
 * חשבוניות; each count links to the team activity table with that filter. The strip holds at most 5 tiles (H1), so
 * when invoices are available "לא נסגרו" rides on the נסגרו tile as its sub line. That tile is then not one link:
 * its number links to outcome=won and the sub line to outcome=lost, so each text lands on its own filter.
 * Phone: 3 tiles in the desktop order (פעילויות · פגישות שנקבעו · נסגרו); "עוד" appends a second strip with
 * לא נסגרו and invoices, so the first three never move and no grid cell is left empty.
 */

const subLink = cn("rounded-sm underline-offset-2 hover:underline", tokens.focusRing);

export function TeamKpis({ data, period, loading }: { data: TeamData | undefined; period: TeamPeriod; loading: boolean }) {
  const [more, setMore] = useState(false);
  const totals = data?.totals;
  const invoiced = data?.columns.invoiced ? splitInvoiced(totals?.invoiced ?? null) : null;
  const showInvoiced = Boolean(data?.columns.invoiced);
  const outcomes = data ? data.totals.won !== null : true;

  const num = (value: number | null | undefined) => (value === null || value === undefined ? "—" : count(value));

  const activities: KpiItem = { key: "activities", label: "פעילויות", value: num(totals?.activities), href: activityHref(period, null) };
  const meetingSet: KpiItem = { key: "meeting_set", label: "פגישות שנקבעו", value: num(totals?.meeting_set), href: outcomes ? activityHref(period, null, "meeting_set") : undefined };
  const quoteSent: KpiItem = { key: "quote_sent", label: "הצעות שנשלחו", value: num(totals?.quote_sent), href: outcomes ? activityHref(period, null, "quote_sent") : undefined };
  const won: KpiItem = { key: "won", label: "נסגרו", value: num(totals?.won), href: outcomes ? activityHref(period, null, "won") : undefined };
  const lost: KpiItem = { key: "lost", label: "לא נסגרו", value: num(totals?.lost), href: outcomes ? activityHref(period, null, "lost") : undefined };
  const invoicedItem: KpiItem = {
    key: "invoiced",
    label: "חשבוניות",
    // Exact to the shekel on desktop (admin spec R6: sales totals are reconciled); "213 אלף ₪" only on phone.
    value: invoiced ? money(invoiced.primary.amount, invoiced.primary.currency) : "—",
    sub: invoiced?.others.length ? invoiced.others.map((row) => money(row.amount, row.currency)).join(" · ") : undefined,
  };
  const invoicedPhone: KpiItem = invoiced
    ? { ...invoicedItem, value: moneyShort(invoiced.primary.amount, invoiced.primary.currency), title: money(invoiced.primary.amount, invoiced.primary.currency) }
    : invoicedItem;

  const lostCount = totals?.lost;
  // נסגרו with "לא נסגרו" as its sub line: two separate links inside a plain tile (KpiStrip wraps an href tile whole).
  const wonWithLost: KpiItem = won.href && lostCount !== null && lostCount !== undefined && lost.href
    ? {
      ...won,
      href: undefined,
      value: <Link href={won.href} aria-label={`${won.value} ${won.label}`} className={subLink}>{won.value}</Link>,
      sub: <Link href={lost.href} aria-label={`${count(lostCount)} ${lost.label}`} className={subLink}>לא נסגרו: {count(lostCount)}</Link>,
    }
    : { ...won, sub: lostCount !== null && lostCount !== undefined ? `לא נסגרו: ${count(lostCount)}` : undefined };

  const desktop: KpiItem[] = showInvoiced
    ? [activities, meetingSet, quoteSent, wonWithLost, invoicedItem]
    : [activities, meetingSet, quoteSent, won, lost];

  const phoneBase = [activities, meetingSet, won];
  const phoneMore = [lost, ...(showInvoiced ? [invoicedPhone] : [])];

  return (
    <>
      <div className="max-lg:hidden"><KpiStrip items={desktop} loading={loading} ariaLabel="תוצאות הצוות" /></div>
      <div className="space-y-2 lg:hidden">
        <KpiStrip items={phoneBase} variant="strip" loading={loading} ariaLabel="תוצאות הצוות" />
        {more ? <KpiStrip items={phoneMore} variant="strip" loading={loading} ariaLabel="תוצאות נוספות" /> : null}
        {!more ? (
          <button
            type="button"
            onClick={() => setMore(true)}
            className="inline-flex min-h-11 items-center text-[13px] text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            עוד
          </button>
        ) : null}
      </div>
    </>
  );
}
