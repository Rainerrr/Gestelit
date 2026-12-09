"use client";

import { Info } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { KpiStrip, type KpiItem } from "@/components/sales/ui/kpi-strip";
import { UnavailableValue } from "@/components/sales/ui/cells";
import { tokens } from "@/components/sales/ui/tokens";
import { cn } from "@/lib/utils";
import { count, money } from "@/lib/sales/format";
import { moneyShort } from "@/lib/format/display";
import type { MonthInvoiced } from "./use-today-data";

/**
 * Rep Today numbers (spec §4.2). Desktop: a to-do strip without money (H2, RP11). Phone: one muted line, the last
 * element of the page, which is the only place the invoiced figure appears on phone. Desktop shows the invoiced
 * figure as a quiet 13px row under the columns (InvoicedQuietRow), never as a tile.
 */

export type RepKpiValues = {
  weekReports: number | null;
  callbackToday: number | null;
  quotesWaiting: number | null;
  lateJobs: number | null;
  loading: boolean;
};

const QUEUE_ID = "todo";
const INVOICED_INFO = "חשבוניות שהופקו החודש ללקוחות שלך (BINA)";

const scrollToQueue = () => {
  document.getElementById(QUEUE_ID)?.scrollIntoView({ behavior: "smooth", block: "start" });
};

const valueOf = (value: number | null) => (value === null ? "—" : count(value));

export function RepKpiStrip({ values, className }: { values: RepKpiValues; className?: string }) {
  const items: KpiItem[] = [
    { key: "week", label: "דיווחים השבוע", value: valueOf(values.weekReports), href: "/sales/activity?scope=mine&period=week" },
    { key: "callback", label: "לחזור היום", value: valueOf(values.callbackToday), onSelect: scrollToQueue },
    { key: "quotes", label: "הצעות ממתינות", value: valueOf(values.quotesWaiting), onSelect: scrollToQueue },
    {
      key: "jobs",
      label: "עבודות באיחור",
      value: valueOf(values.lateJobs),
      tone: values.lateJobs ? "danger" : "neutral",
      href: "/sales/jobs?due=late",
    },
  ];
  return <KpiStrip items={items} variant="strip" loading={values.loading} ariaLabel="המספרים שלי" className={className} />;
}

/** Sum per currency, ILS first (the API already orders it so). Never summed across currencies. */
const invoicedRows = (data: MonthInvoiced | undefined) => (data?.rows ?? []).filter((row) => row.total_amount !== null);

export function invoicedText(data: MonthInvoiced | undefined, compact: boolean) {
  if (!data) return null;
  const rows = invoicedRows(data);
  // compact = the phone line only: "48 אלף ₪", never "K" (admin spec R6).
  if (!rows.length) return compact ? moneyShort(0) : money(0);
  return rows.map((row) => (compact ? moneyShort(row.total_amount, row.currency) : money(row.total_amount, row.currency))).join(" · ");
}

/** Phone: "14 דיווחים השבוע · 3 לחזור היום · 2 הצעות ממתינות · 48 אלף ₪ חשבוניות החודש", the page's last line. */
export function RepKpiLine({ values, invoiced, className }: { values: RepKpiValues; invoiced: MonthInvoiced | undefined; className?: string }) {
  const items: KpiItem[] = [
    { key: "week", label: "דיווחים השבוע", value: valueOf(values.weekReports), href: "/sales/activity?scope=mine&period=week" },
    { key: "callback", label: "לחזור היום", value: valueOf(values.callbackToday), onSelect: scrollToQueue },
    { key: "quotes", label: "הצעות ממתינות", value: valueOf(values.quotesWaiting), onSelect: scrollToQueue },
    { key: "invoiced", label: "חשבוניות החודש", value: invoicedText(invoiced, true) ?? "—", title: invoicedText(invoiced, false) ?? undefined },
  ];
  return <KpiStrip items={items} variant="line" loading={values.loading} ariaLabel="המספרים שלי" className={className} />;
}

/** Desktop: "חשבוניות החודש (הלקוחות שלך)  48,210 ₪ ⓘ", a quiet 13px row below the queue and aside. */
export function InvoicedQuietRow({ data, error, className }: { data: MonthInvoiced | undefined; error: boolean; className?: string }) {
  const text = invoicedText(data, false);
  return (
    <p className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-border pt-3 text-[13px] text-muted-foreground", className)}>
      <span>חשבוניות החודש (הלקוחות שלך)</span>
      {text && !error ? <bdi className="font-medium tabular-nums text-foreground">{text}</bdi> : <UnavailableValue />}
      <Popover>
        <PopoverTrigger asChild>
          <button type="button" aria-label="מידע על חשבוניות החודש" className={cn("inline-flex h-6 w-6 items-center justify-center rounded-full hover:bg-accent", tokens.focusRing)}>
            <Info className="h-3.5 w-3.5" aria-hidden />
          </button>
        </PopoverTrigger>
        <PopoverContent dir="rtl" align="start" className="max-w-xs text-[13px] leading-5">{INVOICED_INFO}</PopoverContent>
      </Popover>
    </p>
  );
}

export { QUEUE_ID };
