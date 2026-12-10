import type { FieldSpec, FilterValues } from "@/lib/sales/url-state";
import type { ActivityFilters } from "@/lib/sales/data/activity";
import {
  DEFAULT_PERIOD_PRESETS,
  DUE,
  EVENT_TYPES,
  MANAGER_DEFAULT_ACTIVITY_SCOPE,
  OUTCOME_KEYS,
  PERIODS,
  REP_DEFAULT_ACTIVITY_SCOPE,
  STATUS,
  STATUS_KEYS,
  type ActivityScope,
  type Due,
  type EventTypeKey,
  type OutcomeKey,
  type Period,
  type StatusKey,
} from "@/lib/sales/labels";
import { shortDate } from "@/lib/sales/format";

/**
 * URL schema and role defaults of /sales/activity (spec §4.5, §2.2). Every filter lives in the URL; values equal to
 * the role default are not written, so "/sales/activity" alone is the role's default view.
 *
 * Inbound links this page must understand (P2 Today, P5 team cells, P6 "פתיחה בטבלה", customer ⋯):
 * period (incl. `quarter` from the team page), from/to, scope, client, type, status, outcome,
 * due=overdue|today|upcoming ("late" accepted too), logger (comma list), owner, q, from_ai, page, sort.
 */

/** Periods the URL accepts. `quarter` comes from team links; its chip only appears while it is selected. */
const PERIOD_VALUES: readonly Period[] = ["today", "yesterday", "week", "month", "90d", "quarter", "year", "custom"];
const TYPE_VALUES: readonly EventTypeKey[] = ["call", "meeting", "email", "follow_up", "sale", "lead"];
/** URL spelling of `due`: team links use "overdue" (contract §4.4); "late" is the adapter's spelling. */
export type DueParam = "overdue" | "late" | "today" | "upcoming";
const DUE_VALUES: readonly DueParam[] = ["overdue", "late", "today", "upcoming"];
const SORT_VALUES = ["newest", "oldest"] as const;
type SortParam = (typeof SORT_VALUES)[number];

export type ActivitySchema = {
  period: { kind: "enum"; values: readonly Period[]; default: Period };
  from: { kind: "string" };
  to: { kind: "string" };
  scope: { kind: "enum"; values: readonly ActivityScope[]; default: ActivityScope };
  client: { kind: "string" };
  type: { kind: "enum"; values: readonly EventTypeKey[] };
  status: { kind: "enum"; values: readonly StatusKey[] };
  outcome: { kind: "enum"; values: readonly OutcomeKey[] };
  due: { kind: "enum"; values: readonly DueParam[] };
  logger: { kind: "list" };
  owner: { kind: "string" };
  q: { kind: "string" };
  from_ai: { kind: "boolean" };
  sort: { kind: "enum"; values: readonly SortParam[]; default: SortParam };
  page: { kind: "number"; default: number };
};

export type ActivityValues = FilterValues<ActivitySchema>;

const common = {
  period: { kind: "enum", values: PERIOD_VALUES, default: "week" },
  from: { kind: "string" },
  to: { kind: "string" },
  client: { kind: "string" },
  type: { kind: "enum", values: TYPE_VALUES },
  status: { kind: "enum", values: STATUS_KEYS },
  outcome: { kind: "enum", values: OUTCOME_KEYS },
  due: { kind: "enum", values: DUE_VALUES },
  logger: { kind: "list" },
  owner: { kind: "string" },
  q: { kind: "string" },
  from_ai: { kind: "boolean" },
  sort: { kind: "enum", values: SORT_VALUES, default: "newest" },
  page: { kind: "number", default: 1 },
} as const satisfies Omit<ActivitySchema, "scope"> & Record<string, FieldSpec>;

/** Rep: "הלקוחות שלי" by default, never "team" (a team link falls back to the default). */
export const REP_SCHEMA: ActivitySchema = {
  ...common,
  scope: { kind: "enum", values: ["my-customers", "mine"], default: REP_DEFAULT_ACTIVITY_SCOPE },
};

/** Manager / owner: "הצוות" by default. */
export const MANAGER_SCHEMA: ActivitySchema = {
  ...common,
  scope: { kind: "enum", values: ["team", "my-customers", "mine"], default: MANAGER_DEFAULT_ACTIVITY_SCOPE },
};

export const activitySchema = (isManager: boolean) => (isManager ? MANAGER_SCHEMA : REP_SCHEMA);

export const PAGE_SIZE = 50;

/** Filters that narrow the set (period and scope are not "filters" for the empty state and "נקה סינון"). */
export const NARROWING_KEYS = ["client", "type", "status", "outcome", "due", "logger", "owner", "q"] as const satisfies readonly (keyof ActivitySchema)[];
/** What the "סינון (n)" sheet holds. */
export const SHEET_KEYS = ["type", "status", "outcome", "due", "logger", "owner"] as const satisfies readonly (keyof ActivitySchema)[];

export const dueOf = (value: DueParam | undefined): Due | null =>
  value === "overdue" || value === "late" ? "late" : value === "today" ? "today" : value === "upcoming" ? "upcoming" : null;

/**
 * The period to apply. A custom period without a start date means nothing was picked: treat it as the default week.
 * A `due` link without a period (Today "בצוות" and the team "באיחור" cell) means no date window at all: "באיחור" is
 * relative to now, and those counts are not bounded by a period. `periodInUrl` says whether the URL named a period.
 */
export function effectivePeriod(values: Pick<ActivityValues, "period" | "from" | "due">, periodInUrl = true): Period | null {
  if (values.due && !periodInUrl) return null;
  const period = values.period ?? "week";
  return period === "custom" && !values.from ? "week" : period;
}

/** `q` is a text search, except on an AI deep link, where it carries the question (shown on the chip only). */
export const searchText = (values: Pick<ActivityValues, "q" | "from_ai">) => (values.from_ai ? null : values.q?.trim() || null);

/** URL values → adapter filters. `logger` is ignored for "רשמתי אני"; `owner` is sent only with team scope. */
export function toAdapterFilters(values: ActivityValues, scope: ActivityScope, periodInUrl = true): ActivityFilters {
  const period = effectivePeriod(values, periodInUrl);
  return {
    period,
    from: period === "custom" ? values.from ?? null : null,
    to: period === "custom" ? values.to ?? null : null,
    scope,
    client: values.client || null,
    type: values.type ?? null,
    status: values.status ?? null,
    outcome: values.outcome ?? null,
    due: dueOf(values.due),
    logger: scope === "mine" ? null : values.logger,
    owner: scope === "team" ? values.owner || null : null,
    q: searchText(values),
    sort: values.sort === "oldest" ? "oldest" : null,
  };
}

/** Period chips for this page: the default set, plus "רבעון" while a team link selected it. */
export function periodPresets(period: Period | null): readonly Period[] {
  if (period !== "quarter") return DEFAULT_PERIOD_PRESETS;
  const out = [...DEFAULT_PERIOD_PRESETS];
  out.splice(out.indexOf("90d"), 0, "quarter");
  return out;
}

/** "שבוע" · "1.11–30.11" (chip and AI-chip label). */
export function periodLabel(period: Period | null, from?: string | null, to?: string | null) {
  if (!period) return null;
  if (period === "custom" && from) return `${shortDate(from)}–${shortDate(to ?? from)}`;
  return PERIODS[period];
}

/** When the period is, in the empty-state sentence: "היום" · "אתמול" · "השבוע" · "החודש" … else "בתקופה הזו". */
const PERIOD_WHEN: Partial<Record<Period, string>> = {
  today: "היום",
  yesterday: "אתמול",
  week: "השבוע",
  month: "החודש",
  "90d": "ב-90 הימים האחרונים",
  quarter: "ברבעון הזה",
  year: "השנה",
};

/** Rep / own-scope empty state, following the period chip: "עדיין לא דווח היום על הלקוחות שלך." */
export function emptyReportText(period: Period | null, scope: ActivityScope) {
  const when = (period && PERIOD_WHEN[period]) || "בתקופה הזו";
  // "עדיין" only while the period is still running; yesterday and custom ranges are over (or may be).
  const still = period !== null && period !== "yesterday" && period !== "custom" ? "עדיין " : "";
  return scope === "mine" ? `${still}לא דיווחת ${when}.` : `${still}לא דווח ${when} על הלקוחות שלך.`;
}

export const typeLabel = (type: EventTypeKey) => EVENT_TYPES[type].label;
export const statusText = (status: StatusKey) => STATUS[status].label;
export const dueText = (due: Due) => DUE[due].label;

/** Types offered in the filter sheet (spec §4.5): שיחה / פגישה / מייל / חזרה. Legacy sale/lead still parse from links. */
export const SHEET_TYPES: readonly EventTypeKey[] = ["call", "meeting", "email", "follow_up"];
