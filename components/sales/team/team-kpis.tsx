"use client";

import { useState } from "react";
import { KpiStrip, type KpiItem } from "@/components/sales/ui/kpi-strip";
import { count, money, moneyCompact } from "@/lib/sales/format";
import { activityHref, splitInvoiced, type TeamData, type TeamPeriod } from "./use-team-data";

/**
 * Team KPI strip (spec §4.8). Desktop (RTL start → end): פעילויות · פגישות שנקבעו · הצעות שנשלחו · נסגרו · לא נסגרו ·
 * חשבוניות; each count links to the team activity table with that filter. The strip holds at most 5 tiles (H1), so
 * when invoices are available "לא נסגרו" rides on the נסגרו tile as its sub line (the rep table keeps its own link).
 * Phone: 3 tiles (נסגרו · פגישות שנקבעו · פעילויות); "עוד" reveals invoices and לא נסגרו.
 */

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
    value: invoiced ? moneyCompact(invoiced.primary.amount, invoiced.primary.currency) : "—",
    sub: invoiced?.others.length ? invoiced.others.map((row) => money(row.amount, row.currency)).join(" · ") : undefined,
  };

  const desktop: KpiItem[] = showInvoiced
    ? [activities, meetingSet, quoteSent, { ...won, sub: totals?.lost !== null && totals?.lost !== undefined ? `לא נסגרו: ${count(totals.lost)}` : undefined }, invoicedItem]
    : [activities, meetingSet, quoteSent, won, lost];

  const phoneBase = [won, meetingSet, activities];
  const phone = more ? [...phoneBase, lost, ...(showInvoiced ? [invoicedItem] : [])] : phoneBase;

  return (
    <>
      <div className="max-lg:hidden"><KpiStrip items={desktop} loading={loading} ariaLabel="תוצאות הצוות" /></div>
      <div className="space-y-2 lg:hidden">
        <KpiStrip items={phone} variant={phone.length > 3 ? "grid" : "strip"} loading={loading} ariaLabel="תוצאות הצוות" />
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
