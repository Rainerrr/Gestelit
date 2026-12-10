"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { SalesApiError, useSalesResource } from "@/lib/sales/fetcher";
import { EVENT_TYPES, type EventTypeKey } from "@/lib/sales/labels";
import { listActivities, type ActivityFilters, type ActivityView } from "@/lib/sales/data/activity";
import { getClientProfile } from "@/lib/sales/data/clients";
import { ActivityList } from "@/components/sales/ui/activity-row";
import { Section } from "@/components/sales/ui/section";
import { EmptyState } from "@/components/sales/ui/states";
import { tokens } from "@/components/sales/ui/tokens";

/**
 * היסטוריה (spec §4.7, A1/RP5): every entry on the customer, whoever logged it, newest first, 20 per page with
 * "טען עוד". Each row shows "רשם/ה: X"; edit only on rows the viewer logged.
 * Filters: type ("כל הסוגים") and "רק שלי". Unfiltered history pages through the profile endpoint (the only one
 * that returns other reps' entries to a rep in limited mode). Filtered history uses the activity feed where the
 * viewer's scope allows it (רק שלי → mine; manager → team; owner → my customers); a limited-mode type filter is
 * applied to the profile pages already loaded.
 */

export const HISTORY_PAGE_SIZE = 20;
const TYPE_ORDER: EventTypeKey[] = ["call", "meeting", "email", "follow_up", "sale", "lead"];
const ALL = "all";

type Source = "profile" | "feed" | "profile-filtered";
type Extra = { key: string; rows: ActivityView[]; loading: boolean; error: string | null };

const dedupe = (rows: ActivityView[]) => {
  const seen = new Set<string>();
  return rows.filter((row) => (seen.has(row.id) ? false : (seen.add(row.id), true)));
};

export function CustomerHistory({ clientRef, full, isManager, baseRows, baseCount, baseLoading, baseRefreshing, baseError, onRetryBase, reportHref, onEdit, className }: {
  clientRef: string;
  full: boolean;
  isManager: boolean;
  /** First profile page (newest 20, every logger). */
  baseRows: ActivityView[];
  baseCount: number;
  baseLoading: boolean;
  baseRefreshing: boolean;
  baseError: string | null;
  onRetryBase: () => void;
  reportHref: string | null;
  /** Opens the report sheet in edit mode (rows the viewer logged). */
  onEdit: (row: ActivityView) => void;
  className?: string;
}) {
  const [type, setType] = useState<string>(ALL);
  const [mineOnly, setMineOnly] = useState(false);
  const filtered = type !== ALL || mineOnly;
  const source: Source = !filtered ? "profile" : mineOnly || full ? "feed" : "profile-filtered";

  /* ---------- Feed (filtered, server side) ---------- */
  const feedFilters: ActivityFilters = useMemo(() => ({
    scope: mineOnly ? "mine" : isManager ? "team" : "my-customers",
    client: clientRef,
    type: type === ALL ? null : type,
    pageSize: HISTORY_PAGE_SIZE,
    summary: false,
  }), [clientRef, isManager, mineOnly, type]);
  const feed = useSalesResource(source === "feed" ? `client-history:${JSON.stringify(feedFilters)}` : null, (signal) => listActivities(feedFilters, signal));

  /* ---------- Extra pages ("טען עוד") ---------- */
  const extraKey = source === "feed" ? `feed:${JSON.stringify(feedFilters)}` : `profile:${clientRef}`;
  const [extra, setExtra] = useState<Extra>({ key: extraKey, rows: [], loading: false, error: null });
  const extraRows = extra.key === extraKey ? extra.rows : [];

  const firstRows = source === "feed" ? feed.data?.rows ?? [] : baseRows;
  const loadedRows = dedupe([...firstRows, ...extraRows]);
  const total = source === "feed" ? feed.data?.total ?? 0 : baseCount;
  const rows = source === "profile-filtered" ? loadedRows.filter((row) => row.type === type) : loadedRows;
  const hasMore = loadedRows.length < total;

  const handleLoadMore = useCallback(async () => {
    const key = extraKey;
    const offset = loadedRows.length;
    setExtra((prev) => ({ key, rows: prev.key === key ? prev.rows : [], loading: true, error: null }));
    try {
      const next = source === "feed"
        ? (await listActivities({ ...feedFilters, offset, limit: HISTORY_PAGE_SIZE })).rows
        : (await getClientProfile(clientRef, { limit: HISTORY_PAGE_SIZE, offset })).activities.rows;
      setExtra((prev) => (prev.key === key ? { ...prev, rows: [...prev.rows, ...next], loading: false } : prev));
    } catch (error) {
      setExtra((prev) => (prev.key === key ? { ...prev, loading: false, error: error instanceof SalesApiError ? error.message : "לא הצלחנו לטעון." } : prev));
    }
  }, [clientRef, extraKey, feedFilters, loadedRows.length, source]);

  const loading = source === "feed" ? feed.loading : baseLoading;
  const refreshing = (source === "feed" ? feed.refreshing : baseRefreshing) || (extra.key === extraKey && extra.loading);
  const error = source === "feed" ? feed.error?.message ?? null : baseError;
  const extraError = extra.key === extraKey ? extra.error : null;

  const handleClearFilters = () => {
    setType(ALL);
    setMineOnly(false);
  };

  // No entries at all: nothing to narrow, so the type select and "רק שלי" are not shown.
  const noHistory = !filtered && !baseLoading && baseCount === 0 && baseRows.length === 0;

  const empty = filtered ? (
    <EmptyState text="אין דיווחים שמתאימים לסינון." action={<Button variant="ghost" className="h-11 lg:h-9" onClick={handleClearFilters}>ניקוי הכל</Button>} />
  ) : (
    <EmptyState
      text="עוד לא דווח על הלקוח הזה."
      action={reportHref ? (
        <Button asChild variant="outline" className="h-11 lg:h-9"><Link href={reportHref} scroll={false}>דווח</Link></Button>
      ) : null}
    />
  );

  return (
    <Section
      id="history"
      title="היסטוריה"
      count={source === "profile-filtered" ? (hasMore ? null : rows.length) : loading ? null : total}
      refreshing={refreshing}
      error={error}
      onRetry={source === "feed" ? feed.refetch : onRetryBase}
      className={className}
    >
      <div className="space-y-3">
        {noHistory ? null : <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Select value={type} onValueChange={setType}>
            <SelectTrigger aria-label="סוג פעילות" className={cn("h-10 w-40 lg:h-9", tokens.input)}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent dir="rtl">
              <SelectItem value={ALL}>כל הסוגים</SelectItem>
              {TYPE_ORDER.map((key) => <SelectItem key={key} value={key}>{EVENT_TYPES[key].label}</SelectItem>)}
            </SelectContent>
          </Select>
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-[14px] lg:min-h-9 lg:text-[13px]">
            <Checkbox checked={mineOnly} onCheckedChange={(value) => setMineOnly(value === true)} />
            רק שלי
          </label>
        </div>}

        <ActivityList
          rows={rows}
          variant="timeline"
          loading={loading}
          empty={empty}
          showCustomer={false}
          showLogger
          onEdit={onEdit}
        />

        {extraError ? <p role="alert" className="text-[14px]">{extraError} <button type="button" className="text-primary underline-offset-2 hover:underline" onClick={() => void handleLoadMore()}>נסה שוב</button></p> : null}
        {!loading && hasMore && (rows.length > 0 || source === "profile-filtered") ? (
          <Button variant="outline" className="h-11 w-full lg:h-9 lg:w-auto" disabled={refreshing} onClick={() => void handleLoadMore()}>טען עוד</Button>
        ) : null}
      </div>
    </Section>
  );
}
