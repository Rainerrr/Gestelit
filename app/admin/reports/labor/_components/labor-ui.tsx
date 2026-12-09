"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { format, subDays } from "date-fns";
import type { DateRange } from "react-day-picker";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import { hebrewDate, hebrewDateRange } from "@/lib/format/hebrew";
import { cn } from "@/lib/utils";

export type TabOption<T extends string> = { id: T; label: string };

/** Neutral page header: icon and title, optional tabs and actions. No brand colour. */
export const LaborHeader = <T extends string>({
  icon: Icon,
  title,
  tabs,
  activeTab,
  onTabChange,
  actions,
}: {
  icon: LucideIcon;
  title: string;
  tabs?: TabOption<T>[];
  activeTab?: T;
  onTabChange?: (id: T) => void;
  actions?: ReactNode;
}) => (
  <div className="flex flex-wrap items-center justify-between gap-3">
    <div className="flex items-center gap-2.5">
      <Icon className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
      <h1 className="text-lg font-semibold text-foreground sm:text-xl">{title}</h1>
    </div>
    {tabs && onTabChange && (
      <div role="tablist" aria-label={title} className="flex max-w-full flex-wrap items-center gap-1 rounded-lg border border-border bg-muted/50 p-1">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            role="tab"
            type="button"
            aria-selected={tab.id === activeTab}
            onClick={() => onTabChange(tab.id)}
            className={cn(
              "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
              tab.id === activeTab
                ? "border border-border bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:bg-background/60 hover:text-foreground",
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>
    )}
    {actions && <div className="flex items-center gap-2">{actions}</div>}
  </div>
);

export const toDateKey = (date: Date) => format(date, "yyyy-MM-dd");

export const defaultRange = (days = 7): DateRange => ({ from: subDays(new Date(), days - 1), to: new Date() });

export const rangeKeys = (range: DateRange | undefined) => {
  if (!range?.from) return null;
  return { from: toDateKey(range.from), to: toDateKey(range.to ?? range.from) };
};

export const RangeBar = ({
  value,
  onChange,
  children,
}: {
  value: DateRange | undefined;
  onChange: (range: DateRange | undefined) => void;
  children?: ReactNode;
}) => {
  const keys = rangeKeys(value);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <DateRangePicker value={value} onChange={onChange} className="w-full max-w-xs" />
      <span className="text-sm text-muted-foreground">
        {keys ? `טווח: ${keys.from === keys.to ? hebrewDate(keys.from) : hebrewDateRange(keys.from, keys.to)}` : "בחרו טווח תאריכים"}
      </span>
      {children}
    </div>
  );
};

const DOT_CLASS = {
  ok: "bg-emerald-500",
  watch: "bg-amber-500",
  alert: "bg-red-500",
  muted: "bg-muted-foreground/40",
} as const;

export const StatusDot = ({ tone, label }: { tone: keyof typeof DOT_CLASS; label: string }) => (
  <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-sm">
    <span className={cn("inline-block h-2 w-2 shrink-0 rounded-full", DOT_CLASS[tone])} aria-hidden />
    {label}
  </span>
);

export const Th = ({ children, className }: { children?: ReactNode; className?: string }) => (
  <th scope="col" className={cn("whitespace-nowrap border-b border-border px-3 py-2 text-start text-xs font-medium text-muted-foreground", className)}>
    {children}
  </th>
);

export const Td = ({ children, className }: { children?: ReactNode; className?: string }) => (
  <td className={cn("whitespace-nowrap border-b border-border/60 px-3 py-2 text-sm tabular-nums", className)}>{children}</td>
);

export const DataGrid = ({ children, label }: { children: ReactNode; label: string }) => (
  <div className="w-full min-w-0 max-w-full overflow-x-auto rounded-lg border border-border bg-card">
    <table className="w-full text-sm" aria-label={label}>
      {children}
    </table>
  </div>
);

export const EmptyState = ({ children }: { children: ReactNode }) => (
  <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{children}</p>
);

/** Small fetch hook with abort and Hebrew error text. Keeps the last data while a new request loads. */
export const useLaborData = <T,>(url: string | null, revision = 0) => {
  const requestKey = url ? `${url}#${revision}` : null;
  const [state, setState] = useState<{ key: string | null; data: T | null; error: string | null }>({
    key: null,
    data: null,
    error: null,
  });
  useEffect(() => {
    if (!url || !requestKey) return;
    const controller = new AbortController();
    fetch(url, { credentials: "include", signal: controller.signal })
      .then(async (response) => {
        if (response.status === 403) throw new Error("אין לך הרשאה לנתונים האלה.");
        if (!response.ok) throw new Error("לא הצלחנו לטעון את הנתונים. נסו שוב.");
        const data = (await response.json()) as T;
        setState({ key: requestKey, data, error: null });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setState((prev) => ({
          key: requestKey,
          data: prev.data,
          error: err instanceof Error ? err.message : "לא הצלחנו לטעון את הנתונים.",
        }));
      });
    return () => controller.abort();
  }, [url, requestKey]);
  const loading = requestKey !== null && state.key !== requestKey;
  return { data: state.data, loading, error: state.key === requestKey ? state.error : null };
};

export const formatNumberHe = (value: number | null | undefined, digits = 0) =>
  value === null || value === undefined || !Number.isFinite(value)
    ? "—"
    : value.toLocaleString("he-IL", { maximumFractionDigits: digits, minimumFractionDigits: 0 });

export const formatCurrencyHe = (value: number) =>
  value.toLocaleString("he-IL", { style: "currency", currency: "ILS", maximumFractionDigits: 0 });

export const GROSS_SOURCE_LABELS: Record<string, string> = {
  app: "כניסה באפליקציה",
  connecteam: "קונקטים",
  csv: "קובץ נוכחות",
};
