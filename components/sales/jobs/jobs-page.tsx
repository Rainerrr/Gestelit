"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { AppPage } from "@/components/sales/ui/app-page";
import { PageHeader } from "@/components/sales/ui/page-header";
import { Section } from "@/components/sales/ui/section";
import { DataTable } from "@/components/sales/ui/data-table";
import { ActiveFilterChips } from "@/components/sales/ui/active-filter-chips";
import { JobRow } from "@/components/sales/ui/job-row";
import { ScopeSwitch } from "@/components/sales/ui/scope-switch";
import { EmptyState, Footnote } from "@/components/sales/ui/states";
import { tokens } from "@/components/sales/ui/tokens";
import { useIsDesktop } from "@/components/sales/ui/use-breakpoint";
import { cn } from "@/lib/utils";
import { salesFetch, useSalesResource, withQuery, type SalesApiError } from "@/lib/sales/fetcher";
import { useSalesSession } from "@/lib/sales/use-sales-session";
import { useUrlFilters, type FilterSchema } from "@/lib/sales/url-state";
import { listJobs, type JobScope } from "@/lib/sales/data/jobs";
import { searchCustomers } from "@/lib/sales/data/search";
import { israelDate } from "@/lib/sales/dates";
import { filterJobsByDue, isDueThisWeek, jobHref, jobsColumns, sortJobs, type JobsDue } from "./jobs-columns";

/**
 * עבודות (spec §4.9): "איפה העבודה?" while the customer is on the line. Read-only page: no filled button.
 * Search (desktop autofocus) → due chips (client-side via classifyDue, counts on chips) → the job list.
 * Reps get their own customers' jobs (server-enforced); managers default to הכל with a שלי switch.
 */

const JOBS_SCHEMA = {
  q: { kind: "string" },
  due: { kind: "enum", values: ["open", "late", "today", "week"], default: "open" },
  shipped: { kind: "boolean" },
  scope: { kind: "enum", values: ["all", "mine"], default: "all" },
  /** Exact customer code (the customer page's "כל העבודות ←"); a name search would mix in similarly named customers. */
  customer: { kind: "number" },
} as const satisfies FilterSchema;

/** Server cap of the jobs endpoint; client-side chip counts are exact below it. */
const JOBS_LIMIT = 200;

const SCOPE_OPTIONS: { value: "all" | "mine"; label: string }[] = [
  { value: "all", label: "הכל" },
  { value: "mine", label: "שלי" },
];

const DUE_CHIPS: { value: JobsDue; label: string; counted: boolean }[] = [
  { value: "open", label: "פתוחות", counted: false },
  { value: "late", label: "באיחור", counted: true },
  { value: "today", label: "היום", counted: true },
  { value: "week", label: "השבוע", counted: false },
];

const isDigits = (value: string) => /^\d+$/.test(value.trim());

/** List title per due chip (the chip narrows the list, so the title must not claim "all open jobs"). */
const DUE_TITLES: Record<Exclude<JobsDue, "open">, string> = {
  late: "עבודות באיחור",
  today: "עבודות להיום",
  week: "עבודות השבוע",
};

/**
 * A rep's pk"a search that found nothing: does that job exist on another rep's customer? The jobs endpoint answers
 * with a bare flag (no row data) for an exact number outside the rep's scope.
 */
async function jobNumberOwnedElsewhere(q: string, signal: AbortSignal): Promise<boolean> {
  const json = await salesFetch<{ otherOwner?: boolean }>(withQuery("/api/sales/jobs", { q, open: 0, limit: 1 }), { signal });
  return Boolean(json.otherOwner);
}

function errorText(error: SalesApiError) {
  if (error.status === 0) return error.message;
  if (error.status >= 500) return "נתוני BINA לא זמינים כרגע.";
  return "לא הצלחנו לטעון.";
}

export function JobsPage() {
  const session = useSalesSession();
  const isManager = session.isManager;
  const isDesktop = useIsDesktop();
  const filters = useUrlFilters(JOBS_SCHEMA);
  const { values } = filters;
  const urlQ = values.q?.trim() ?? "";
  const due: JobsDue = values.due ?? "open";
  const shipped = values.shipped;
  const scopeValue = values.scope === "mine" ? "mine" : "all";
  const scope: JobScope | null = isManager ? scopeValue : null;

  /* ---------- Search field (debounced into ?q=) ---------- */
  const [text, setText] = useState(urlQ);
  const [syncedQ, setSyncedQ] = useState(urlQ);
  if (urlQ !== syncedQ) {
    // The URL changed from outside (back button, a link): follow it unless it is what we typed.
    setSyncedQ(urlQ);
    if (urlQ !== text.trim()) setText(urlQ);
  }
  const { set } = filters;
  useEffect(() => {
    const next = text.trim();
    if (next === urlQ) return;
    const timer = window.setTimeout(() => set({ q: next || null }), 300);
    return () => window.clearTimeout(timer);
  }, [text, urlQ, set]);

  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (isDesktop) inputRef.current?.focus();
  }, [isDesktop]);

  const handleSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const next = text.trim();
    if (next !== urlQ) set({ q: next || null });
    if (isDesktop === false) inputRef.current?.blur();
  };

  const handleClear = () => {
    setText("");
    set({ q: null });
    inputRef.current?.focus();
  };

  /* ---------- Data ---------- */
  const customerCode = values.customer ?? null;
  const jobsKey = session.loading ? null : `jobs|${urlQ}|${shipped ? 1 : 0}|${scope ?? "-"}|${customerCode ?? "-"}`;
  const jobs = useSalesResource(jobsKey, (signal) => listJobs({ q: urlQ || null, customerCode, open: !shipped, scope, limit: JOBS_LIMIT }, signal));

  // A rep whose search found nothing: is it another rep's customer? (The jobs endpoint returns own customers only.)
  const noRows = jobs.data !== undefined && jobs.data.rows.length === 0;
  // Names go through the customer directory; pk"a numbers through the jobs endpoint's other-owner flag.
  const ownerCheckKey = !isManager && !session.loading && urlQ && noRows ? `jobs-owner|${urlQ}` : null;
  const ownerCheck = useSalesResource(ownerCheckKey, async (signal) => (isDigits(urlQ)
    ? jobNumberOwnedElsewhere(urlQ, signal)
    : searchCustomers(urlQ, { limit: 10, signal }).then((hits) => hits.mine.length === 0 && hits.others.length > 0)));
  const othersOnly = Boolean(ownerCheckKey && ownerCheck.data);

  const today = israelDate();
  const sorted = useMemo(() => sortJobs(jobs.data?.rows ?? []), [jobs.data]);
  const counts = useMemo(() => ({
    late: sorted.filter((job) => job.due === "late").length,
    today: sorted.filter((job) => job.due === "today").length,
    week: sorted.filter((job) => isDueThisWeek(job, today)).length,
  }), [sorted, today]);
  const rows = useMemo(() => filterJobsByDue(sorted, due, today), [sorted, due, today]);

  /* ---------- Copy ---------- */
  const title = due !== "open"
    ? DUE_TITLES[due]
    : urlQ || shipped || customerCode !== null
      ? "עבודות"
      : isManager && scopeValue === "all" ? "כל העבודות הפתוחות" : "העבודות הפתוחות שלך";

  const includeShippedButton = !shipped ? (
    <Button variant="outline" className="h-11 lg:h-9" onClick={() => set({ shipped: true })}>כולל שנשלחו</Button>
  ) : null;

  let empty;
  if (urlQ && othersOnly) {
    empty = <EmptyState text="העבודות של הלקוח מוצגות למנהל/ת הלקוח" />;
  } else if (urlQ && sorted.length === 0) {
    empty = <EmptyState text={`לא נמצאה עבודה עבור '${urlQ}'.`} action={includeShippedButton} />;
  } else if (sorted.length > 0) {
    // A due chip filtered everything out.
    empty = (
      <EmptyState
        text="אין עבודות בסינון הזה."
        action={<Button variant="outline" className="h-11 lg:h-9" onClick={() => set({ due: null })}>{shipped ? "הצגת הכל" : "הצגת כל הפתוחות"}</Button>}
      />
    );
  } else {
    empty = <EmptyState text={shipped ? "אין עבודות להצגה." : "אין עבודות פתוחות כרגע."} action={includeShippedButton} />;
  }

  const truncated = jobs.data?.truncated ?? false;
  const loading = jobs.loading || (noRows && ownerCheck.loading);

  return (
    <AppPage>
      <PageHeader title="עבודות" context="איפה העבודה?" />

      <div className="space-y-3">
        <div className="relative">
          <Search className="pointer-events-none absolute start-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input
            ref={inputRef}
            type="search"
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={handleSearchKey}
            inputMode={text && isDigits(text) ? "numeric" : "search"}
            enterKeyHint="search"
            autoComplete="off"
            placeholder="שם לקוח או מספר פק״ע"
            aria-label="שם לקוח או מספר פק״ע"
            className={cn(
              "h-12 w-full rounded-lg border border-input bg-background pe-12 ps-11 shadow-sm placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden",
              tokens.input,
              tokens.focusRing,
            )}
          />
          {text ? (
            <button
              type="button"
              onClick={handleClear}
              aria-label="ניקוי החיפוש"
              className={cn("absolute end-0.5 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:text-foreground", tokens.focusRing)}
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>

        {/* Scope first (H12), then due chips, then "כולל שנשלחו". Scrolls sideways on phone. */}
        <div className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 pb-0.5 [scrollbar-width:none] lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0 [&::-webkit-scrollbar]:hidden">
          {isManager ? (
            <ScopeSwitch
              ariaLabel="היקף העבודות"
              options={SCOPE_OPTIONS}
              value={scopeValue}
              onChange={(value) => set({ scope: value === "all" ? null : value })}
            />
          ) : null}
          <div role="group" aria-label="אספקה" className="flex shrink-0 items-center gap-2">
            {DUE_CHIPS.map((chip) => {
              const selected = due === chip.value;
              const n = chip.value === "late" ? counts.late : chip.value === "today" ? counts.today : null;
              // With shipped included the default chip filters nothing, so it reads "כל המועדים", not "פתוחות"
              // (and not "הכל", which the manager's scope switch already uses in the same row).
              const label = chip.value === "open" && shipped ? "כל המועדים" : chip.label;
              return (
                <button
                  key={chip.value}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => set({ due: chip.value === "open" ? null : chip.value })}
                  className={cn(tokens.chip, tokens.focusRing, selected ? tokens.chipSelected : tokens.chipIdle)}
                >
                  {label}
                  {chip.counted && n !== null && jobs.data ? <span className="tabular-nums">({n})</span> : null}
                </button>
              );
            })}
          </div>
          <label className={cn(tokens.chip, tokens.chipIdle, "cursor-pointer", shipped && "border-primary/50")}>
            <Checkbox
              checked={shipped}
              onCheckedChange={(checked) => set({ shipped: checked === true ? true : null })}
              aria-label="כולל שנשלחו"
            />
            <span aria-hidden>כולל שנשלחו</span>
          </label>
        </div>
        {customerCode !== null ? (
          <ActiveFilterChips
            chips={[{
              key: "customer",
              label: `לקוח: ${jobs.data?.rows[0]?.customer_name ?? customerCode}`,
              onRemove: () => set({ customer: null }),
            }]}
            onClearAll={() => set({ customer: null })}
          />
        ) : null}
      </div>

      <Section
        title={title}
        count={jobs.data ? rows.length : null}
        refreshing={jobs.refreshing}
        error={jobs.error && !jobs.data ? errorText(jobs.error) : null}
        onRetry={jobs.refetch}
        footnote={truncated ? <Footnote>{`מוצגות ${jobs.data?.rows.length ?? JOBS_LIMIT} עבודות ראשונות; צמצמו בחיפוש.`}</Footnote> : null}
      >
        <DataTable
          caption="עבודות"
          columns={jobsColumns}
          rows={rows}
          rowKey={(job) => job.bina_id}
          rowHref={jobHref}
          mobileRow={(job) => <JobRow job={job} variant="item" />}
          loading={loading}
          refreshing={jobs.refreshing}
          error={jobs.error && jobs.data ? errorText(jobs.error) : null}
          onRetry={jobs.refetch}
          empty={empty}
        />
      </Section>

      <Footnote>שלב ברצפה מגיע מהייצור ומתעדכן כל כמה דקות.</Footnote>
    </AppPage>
  );
}
