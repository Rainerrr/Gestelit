"use client";

import { useState } from "react";
import type { DateRange } from "react-day-picker";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { dateKey, HebrewCalendar } from "@/components/ui/hebrew-calendar";
import { SegmentedSwitch } from "@/components/kit/chart/segmented-switch";
import { DASHBOARD_PERIOD_LABELS, DASHBOARD_PERIODS, rangeText, type DashboardPeriod, type DashboardRange } from "@/lib/dashboard/period";

/**
 * The dashboard period: החודש · הרבעון · השנה · טווח…, one segmented control kept in the URL by the page.
 * "טווח…" opens the Hebrew range calendar; once applied the segment reads the range ("1.10–10.12").
 */
export function PeriodControl({ range, onChange }: { range: DashboardRange; onChange: (next: { period: DashboardPeriod; from?: string; to?: string }) => void }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DateRange | undefined>(undefined);
  const [month, setMonth] = useState<Date>(new Date());

  const openCustom = () => {
    const from = new Date(`${range.from}T12:00:00`);
    const to = new Date(`${range.to}T12:00:00`);
    setDraft({ from, to });
    setMonth(from);
    setOpen(true);
  };

  const apply = () => {
    if (!draft?.from) return;
    onChange({ period: "custom", from: dateKey(draft.from), to: dateKey(draft.to ?? draft.from) });
    setOpen(false);
  };

  const today = new Date();
  today.setHours(23, 59, 59, 999);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <span className="inline-flex">
          <SegmentedSwitch
            ariaLabel="תקופה"
            size="md"
            value={range.period}
            onChange={(value) => (value === "custom" ? openCustom() : onChange({ period: value }))}
            options={DASHBOARD_PERIODS.map((period) => ({
              value: period,
              label: period === "custom" && range.period === "custom" ? <bdi className="num">{rangeText(range)}</bdi> : DASHBOARD_PERIOD_LABELS[period],
              title: period === "custom" ? "בחירת טווח תאריכים" : undefined,
            }))}
          />
        </span>
      </PopoverAnchor>
      <PopoverContent dir="rtl" align="end" collisionPadding={12} className="w-auto rounded-lg p-4">
        <div className="space-y-3">
          <HebrewCalendar mode="range" month={month} onMonthChange={setMonth} selected={draft} onSelect={setDraft} disabled={{ after: today }} />
          <div className="flex items-center justify-between gap-2 border-t pt-3">
            <Button variant="ghost" onClick={() => setDraft(undefined)}>נקה</Button>
            <Button onClick={apply} disabled={!draft?.from}>הצגת התקופה</Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
