"use client";

import { israelDate } from "@/lib/sales/dates";
import { count as formatCount, dayKey, money, since, touchLabel } from "@/lib/sales/format";
import { HAS_COLLECTIONS, NEVER_CONTACTED_LABEL } from "@/lib/sales/labels";
import type { ActivityView } from "@/lib/sales/data/activity";
import type { ClientProfileView } from "@/lib/sales/data/clients";
import type { JobView } from "@/lib/sales/data/jobs";
import type { QuoteView } from "@/lib/sales/data/quotes";
import { KpiStrip, type KpiItem } from "@/components/sales/ui/kpi-strip";

/**
 * Customer KPIs (spec §4.7). Full mode: קשר אחרון · עבודות פתוחות · הצעות ממתינות · חשבוניות החודש (start → end),
 * each scrolling to its section. Limited mode: קשר אחרון · מגעים השנה only. No collections tile: the slot exists
 * behind HAS_COLLECTIONS (false until Hashavshevet, C3/C4) and is never rendered.
 */

export type CustomerSection = "history" | "jobs" | "quotes" | "more";

/** Open and late jobs among the loaded rows. */
export function jobStats(rows: JobView[] | undefined) {
  const open = (rows ?? []).filter((job) => job.is_open !== false);
  return { open: open.length, late: open.filter((job) => job.due === "late").length };
}

/** Quotes still waiting for an answer (stale first). */
export function waitingQuotes(data: { stale: QuoteView[]; waiting: QuoteView[] } | undefined): QuoteView[] {
  return data ? [...data.stale, ...data.waiting] : [];
}

/** The newest entry that was a real contact, for its touch label ("שיחה 3"). */
function lastContactRow(rows: ActivityView[]) {
  return rows.find((row) => row.contactOccurred !== false && row.type !== "follow_up") ?? null;
}

function lastContactValue(profile: ClientProfileView) {
  const at = profile.touch.lastHumanContactAt;
  if (!at) return NEVER_CONTACTED_LABEL;
  const row = lastContactRow(profile.activities.rows);
  const label = row ? row.touchLabel || touchLabel(row.type, row.touchNo) : null;
  return label ? `${since(at)} · ${label}` : since(at);
}

const lastContactTone = (profile: ClientProfileView): KpiItem["tone"] =>
  (profile.touch.daysSinceContact ?? 0) > 90 ? "warning" : "neutral";

function invoicedThisMonth(profile: ClientProfileView) {
  const month = israelDate().slice(0, 7);
  return profile.invoices
    .filter((invoice) => invoice.invoice_at && dayKey(invoice.invoice_at).slice(0, 7) === month)
    .reduce((sum, invoice) => sum + (invoice.total_amount ?? 0), 0);
}

/** Money inside a KPI tile: exact to the shekel (admin spec R6 overrides H15's compact form; never "K"). */
const kpiMoney = (value: number, currency = "ILS") => money(value, currency);

export function CustomerKpis({ profile, jobs, jobsUnavailable, quotes, quotesUnavailable, yearTouches, onSelect }: {
  profile: ClientProfileView | undefined;
  jobs?: JobView[];
  /** Jobs failed to load or the customer has no BINA code. */
  jobsUnavailable?: boolean;
  quotes?: QuoteView[];
  quotesUnavailable?: boolean;
  /** Limited mode: entries this calendar year; `more` = the page held only part of them. */
  yearTouches?: { count: number; more: boolean } | null;
  onSelect: (section: CustomerSection) => void;
}) {
  if (!profile) return <KpiStrip loading variant="grid" items={[{ key: "a", label: "קשר אחרון", value: "—" }, { key: "b", label: "עבודות פתוחות", value: "—" }, { key: "c", label: "הצעות ממתינות", value: "—" }, { key: "d", label: "חשבוניות החודש", value: "—" }]} />;

  const contact: KpiItem = { key: "contact", label: "קשר אחרון", value: lastContactValue(profile), tone: lastContactTone(profile), onSelect: () => onSelect("history") };

  if (profile.access !== "full") {
    return (
      <KpiStrip
        ariaLabel="נתוני הלקוח"
        items={[
          contact,
          {
            key: "touches",
            label: "מגעים השנה",
            value: yearTouches ? `${formatCount(yearTouches.count)}${yearTouches.more ? "+" : ""}` : "—",
            onSelect: () => onSelect("history"),
          },
        ]}
      />
    );
  }

  const stats = jobStats(jobs);
  const waiting = quotes ?? [];
  const waitingSum = waiting.filter((quote) => (quote.currency || "ILS") === "ILS").reduce((sum, quote) => sum + (quote.amount ?? 0), 0);
  const items: KpiItem[] = [
    contact,
    {
      key: "jobs",
      label: "עבודות פתוחות",
      value: jobsUnavailable ? "—" : jobs ? (stats.late ? `${formatCount(stats.open)} · ${formatCount(stats.late)} באיחור` : formatCount(stats.open)) : "…",
      tone: stats.late ? "danger" : "neutral",
      onSelect: () => onSelect("jobs"),
    },
    {
      key: "quotes",
      label: "הצעות ממתינות",
      value: quotesUnavailable ? "—" : quotes ? (waitingSum ? `${formatCount(waiting.length)} · ${kpiMoney(waitingSum)}` : formatCount(waiting.length)) : "…",
      onSelect: () => onSelect("quotes"),
    },
    {
      key: "invoiced",
      label: "חשבוניות החודש",
      // No invoices this month: a dash, never a bold "0 ₪" (§1.9).
      value: invoicedThisMonth(profile) ? kpiMoney(invoicedThisMonth(profile)) : "—",
      onSelect: () => onSelect("more"),
    },
  ];
  // Collections (גבייה) slot: reserved, not rendered until Hashavshevet is connected.
  if (HAS_COLLECTIONS) items.push({ key: "collections", label: "גבייה", value: "—" });

  return <KpiStrip ariaLabel="נתוני הלקוח" variant="grid" items={items} />;
}
