"use client";

import { useState } from "react";
import { Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { date as formatDate } from "@/lib/sales/format";
import { SALES_EVENT_TYPE_LABELS } from "@/lib/data/sales-log-utils";
import { FilterMoreButton } from "@/components/kit/page/filter-bar";
import { FilterSheet } from "@/components/kit/page/filter-sheet";
import { PeriodChips, PORTAL_PERIOD_PRESETS, PORTAL_PERIODS, type PortalPeriod } from "@/components/kit/page/period-chips";
import { ActiveFilterChips, type ActiveChip } from "@/components/kit/page/active-filter-chips";
import { RefreshingHint } from "@/components/kit/data/states";
import { useIsDesktop } from "@/components/kit/use-breakpoint";
import { tokens } from "@/components/kit/tokens";

/**
 * יומן מכירות filters (admin spec §5.22, restyled to the kit): one 44px toolbar row, start → end: search · איש מכירות ·
 * תקופה (select + "טווח" calendar chip) · "סינון (n)" (מצב, סוג, לקוח, מנהל לקוח, קבוצה, ללא קשר) · "מרענן…".
 * On phone the selects and the period move into the "סינון" sheet, so only search + סינון stay above the list.
 * Every value lives in the URL (R13, owned by the dashboard); this module renders and labels them.
 */

export type SalesDashboardFilterState = {
  period: PortalPeriod;
  /** Custom range (YYYY-MM-DD), only with period "custom". */
  dateFrom: string;
  dateTo: string;
  salesperson: string;
  client: string;
  eventType: string;
  status: string;
};

export type SalesDashboardAdvancedFilterState = {
  owner: string;
  group: string;
  dormancy: "" | "90" | "180";
};

export const DEFAULT_SALES_DASHBOARD_FILTERS: SalesDashboardFilterState = {
  period: "quarter",
  dateFrom: "",
  dateTo: "",
  salesperson: "",
  client: "",
  eventType: "",
  status: "",
};

export const DEFAULT_SALES_DASHBOARD_ADVANCED_FILTERS: SalesDashboardAdvancedFilterState = { owner: "", group: "", dormancy: "" };

export const EVENT_TYPE_OPTIONS = (Object.keys(SALES_EVENT_TYPE_LABELS) as (keyof typeof SALES_EVENT_TYPE_LABELS)[])
  .map((value) => ({ value, label: SALES_EVENT_TYPE_LABELS[value] }));

export const STATUS_LABELS: Record<string, string> = {
  new: "חדש",
  open: "פתוח",
  follow_up: "צריך לחזור",
  won: "נסגר",
  lost: "לא נסגר",
  done: "בוצע",
};

const DORMANCY_LABELS: Record<"90" | "180", string> = { "90": "בלי קשר 3 חודשים", "180": "בלי קשר 6 חודשים" };

export type AppliedFilterChip = { key: string; label: string };

/** A status / type preset toggles: picking the active one clears it (figure links and the old quick filters). */
export function getQuickFilterState(
  value: SalesDashboardFilterState,
  update: Pick<SalesDashboardFilterState, "eventType" | "status">,
): SalesDashboardFilterState {
  const active = value.eventType === update.eventType && value.status === update.status;
  return { ...value, eventType: active ? "" : update.eventType, status: active ? "" : update.status };
}

/** "1.7.2026–31.7.2026" (one date format, H15). */
export const rangeLabel = (from: string, to: string) => `${from ? formatDate(from) : "התחלה"}–${to ? formatDate(to) : "היום"}`;

/** Chips for every filter beyond the default period. */
export function getAppliedFilterChips(value: SalesDashboardFilterState): AppliedFilterChip[] {
  const chips: AppliedFilterChip[] = [];
  if (value.period !== DEFAULT_SALES_DASHBOARD_FILTERS.period) {
    chips.push({
      key: "period",
      label: value.period === "custom" && (value.dateFrom || value.dateTo) ? rangeLabel(value.dateFrom, value.dateTo) : PORTAL_PERIODS[value.period],
    });
  }
  if (value.salesperson) chips.push({ key: "salesperson", label: value.salesperson });
  if (value.client) chips.push({ key: "client", label: value.client });
  if (value.eventType) chips.push({ key: "eventType", label: SALES_EVENT_TYPE_LABELS[value.eventType as keyof typeof SALES_EVENT_TYPE_LABELS] ?? value.eventType });
  if (value.status) chips.push({ key: "status", label: STATUS_LABELS[value.status] ?? value.status });
  return chips;
}

/** Toolbar selects take their content width on desktop (one 44px row); in the phone sheet they are full width. */
const toolbarItem = "block w-full lg:w-auto lg:flex-none";
const RANGE_LABELS: Record<PortalPeriod, string> = { ...PORTAL_PERIODS, custom: "טווח" };

const selectClass = cn(
  "h-10 min-w-0 rounded-md border border-input bg-card px-2.5 text-[16px] text-foreground lg:h-8 lg:text-[13px]",
  tokens.focusRing,
);

function NativeSelect({ label, value, onChange, options, emptyLabel, className }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  emptyLabel: string;
  className?: string;
}) {
  return (
    <label className={cn("min-w-0", className)}>
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)} className={cn(selectClass, "w-full", value && "border-primary/50 text-primary")}>
        <option value="">{emptyLabel}</option>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
  );
}

export type SalesLogFiltersProps = {
  value: SalesDashboardFilterState;
  advanced: SalesDashboardAdvancedFilterState;
  search: string;
  onSearch: (text: string) => void;
  onChange: (patch: Partial<SalesDashboardFilterState>) => void;
  onAdvancedChange: (patch: Partial<SalesDashboardAdvancedFilterState>) => void;
  onClearAll: () => void;
  salespeople: string[];
  clients: string[];
  groups: string[];
  refreshing?: boolean;
  /** false = the page renders <SalesLogActiveChips> itself (the toolbar shares the tab row). */
  showChips?: boolean;
  className?: string;
};

/** The active-filter chips under the toolbar (everything but the period, which the toolbar shows). */
export function SalesLogActiveChips({ value, advanced, onChange, onAdvancedChange, onClearAll }: Pick<SalesLogFiltersProps, "value" | "advanced" | "onChange" | "onAdvancedChange" | "onClearAll">) {
  const chips: ActiveChip[] = getAppliedFilterChips(value)
    .filter((chip) => chip.key !== "period")
    .map((chip) => ({
      ...chip,
      label: chip.key === "client" ? `לקוח: ${chip.label}` : chip.key === "status" ? `מצב: ${chip.label}` : chip.label,
      onRemove: () => onChange({ [chip.key]: "" }),
    }));
  if (advanced.owner) chips.push({ key: "owner", label: `מנהל לקוח: ${advanced.owner}`, onRemove: () => onAdvancedChange({ owner: "" }) });
  if (advanced.group) chips.push({ key: "group", label: `קבוצה: ${advanced.group}`, onRemove: () => onAdvancedChange({ group: "" }) });
  if (advanced.dormancy) chips.push({ key: "dormancy", label: DORMANCY_LABELS[advanced.dormancy], onRemove: () => onAdvancedChange({ dormancy: "" }) });
  return <ActiveFilterChips chips={chips} onClearAll={onClearAll} />;
}

export function SalesLogFilters({
  value, advanced, search, onSearch, onChange, onAdvancedChange, onClearAll, salespeople, clients, groups, refreshing, showChips = true, className,
}: SalesLogFiltersProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const isDesktop = useIsDesktop();
  // מצב and סוג פעילות live in the sheet: the toolbar keeps search · איש מכירות · תקופה · טווח · סינון, short enough
  // to share the tab row at 1093 (R11). An active status still shows as a chip under the toolbar.
  const moreCount = [value.client, value.eventType, value.status, advanced.owner, advanced.group, advanced.dormancy].filter(Boolean).length;

  const people = salespeople.map((person) => ({ value: person, label: person }));
  // Phone: the selects live in the sheet, so they count towards "סינון (n)" there.
  const phoneMoreCount = moreCount + (value.salesperson ? 1 : 0) + (value.period !== DEFAULT_SALES_DASHBOARD_FILTERS.period ? 1 : 0);
  const typeSelect = <NativeSelect label="סוג פעילות" value={value.eventType} onChange={(eventType) => onChange({ eventType })} options={EVENT_TYPE_OPTIONS} emptyLabel="כל הסוגים" className={toolbarItem} />;

  const periodSelect = (
    <NativeSelect
      label="תקופה"
      value={value.period === DEFAULT_SALES_DASHBOARD_FILTERS.period ? "" : value.period}
      onChange={(period) => onChange({ period: (period || DEFAULT_SALES_DASHBOARD_FILTERS.period) as PortalPeriod, dateFrom: "", dateTo: "" })}
      options={PORTAL_PERIOD_PRESETS.filter((preset) => preset !== "custom" && preset !== DEFAULT_SALES_DASHBOARD_FILTERS.period).map((preset) => ({ value: preset, label: PORTAL_PERIODS[preset] }))
        .concat(value.period === "custom" ? [{ value: "custom", label: "טווח" }] : [])}
      emptyLabel={PORTAL_PERIODS[DEFAULT_SALES_DASHBOARD_FILTERS.period]}
      className={toolbarItem}
    />
  );
  const rangeChip = (
    <PeriodChips<PortalPeriod>
      value={value.period === "custom" ? "custom" : null}
      presets={["custom"]}
      labels={RANGE_LABELS}
      from={value.dateFrom || null}
      to={value.dateTo || null}
      className="mx-0 w-auto shrink-0 px-0"
      size="compact"
      onChange={(change) => onChange({ period: change.period, dateFrom: change.from ?? "", dateTo: change.to ?? "" })}
    />
  );
  const repSelect = <NativeSelect label="איש מכירות" value={value.salesperson} onChange={(salesperson) => onChange({ salesperson })} options={people} emptyLabel="כל אנשי המכירות" className={toolbarItem} />;
  const statusSelect = (
    <NativeSelect
      label="מצב"
      value={value.status}
      onChange={(status) => onChange({ status })}
      options={Object.entries(STATUS_LABELS).map(([key, label]) => ({ value: key, label }))}
      emptyLabel="כל המצבים"
      className={toolbarItem}
    />
  );

  return (
    <div className={cn("space-y-2", className)}>
      <div className="flex flex-wrap items-center gap-2 lg:min-h-9">
        <label className="relative min-w-0 flex-1 basis-48 lg:max-w-[220px]">
          <span className="sr-only">חיפוש בתוכן הדיווחים</span>
          <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" aria-hidden />
          <input
            type="search"
            value={search}
            onChange={(event) => onSearch(event.target.value)}
            placeholder="חיפוש בדיווחים, לקוח או נציג"
            className={cn(selectClass, "w-full pe-8 ps-8 [&::-webkit-search-cancel-button]:hidden")}
          />
          {search ? (
            <button type="button" aria-label="ניקוי החיפוש" onClick={() => onSearch("")} className={cn("absolute end-1 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-sunken", tokens.focusRing)}>
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          ) : null}
        </label>
        <div className="contents max-lg:hidden">
          {repSelect}
          {periodSelect}
          {rangeChip}
        </div>
        <FilterSheet
          open={moreOpen}
          onOpenChange={setMoreOpen}
          title="סינון נוסף"
          onClear={() => {
            onChange({ client: "" });
            onAdvancedChange(DEFAULT_SALES_DASHBOARD_ADVANCED_FILTERS);
          }}
          trigger={<FilterMoreButton count={isDesktop === false ? phoneMoreCount : moreCount} className="lg:h-8" />}
        >
          {/* Phone: the toolbar selects and the period live here (desktop shows them in the toolbar row). */}
          <div className="space-y-4 lg:hidden">
            <div className="space-y-1.5">
              <span aria-hidden className="block text-[13px] text-muted-foreground">איש מכירות</span>
              {repSelect}
            </div>
            <div className="space-y-1.5">
              <span aria-hidden className="block text-[13px] text-muted-foreground">תקופה</span>
              <div className="flex items-center gap-2"><div className="min-w-0 flex-1">{periodSelect}</div>{rangeChip}</div>
            </div>
          </div>
          <div className="space-y-1.5">
            <span aria-hidden className="block text-[13px] text-muted-foreground">מצב</span>
            {statusSelect}
          </div>
          <div className="space-y-1.5">
            <span aria-hidden className="block text-[13px] text-muted-foreground">סוג פעילות</span>
            {typeSelect}
          </div>
          <label className="block space-y-1.5">
            <span className="text-[13px] text-muted-foreground">לקוח</span>
            <input list="sales-log-client-options" value={value.client} onChange={(event) => onChange({ client: event.target.value })} placeholder="שם או קוד לקוח" className={cn(selectClass, "w-full lg:h-9")} />
            <datalist id="sales-log-client-options">{clients.map((client) => <option key={client} value={client} />)}</datalist>
          </label>
          <div className="space-y-1.5">
            <span aria-hidden className="block text-[13px] text-muted-foreground">מנהל לקוח</span>
            <NativeSelect label="מנהל לקוח" value={advanced.owner} onChange={(owner) => onAdvancedChange({ owner })} options={people} emptyLabel="כל מנהלי הלקוחות" />
          </div>
          <div className="space-y-1.5">
            <span aria-hidden className="block text-[13px] text-muted-foreground">קבוצת לקוח</span>
            <NativeSelect label="קבוצת לקוח" value={advanced.group} onChange={(group) => onAdvancedChange({ group })} options={groups.map((group) => ({ value: group, label: group }))} emptyLabel="כל הקבוצות" />
          </div>
          <div className="space-y-1.5">
            <span aria-hidden className="block text-[13px] text-muted-foreground">ללא קשר מתועד</span>
            <NativeSelect
              label="ללא קשר מתועד"
              value={advanced.dormancy}
              onChange={(dormancy) => onAdvancedChange({ dormancy: dormancy as SalesDashboardAdvancedFilterState["dormancy"] })}
              options={[{ value: "90", label: "3 חודשים ומעלה" }, { value: "180", label: "6 חודשים ומעלה" }]}
              emptyLabel="כל הלקוחות"
            />
          </div>
          <p className="text-[12px] text-ink-3">אזור וכיסוי היסטורי מלא יתווספו כשנתוני העבר מ-BINA יושלמו.</p>
        </FilterSheet>
        {refreshing ? <RefreshingHint /> : null}
      </div>
      {showChips ? <SalesLogActiveChips value={value} advanced={advanced} onChange={onChange} onAdvancedChange={onAdvancedChange} onClearAll={onClearAll} /> : null}
    </div>
  );
}
