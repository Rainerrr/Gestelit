"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { fetchBinaSyncStatusApi } from "@/lib/api/bina";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { Section } from "@/components/kit/page/section";
import { DataTable, type DataColumn } from "@/components/kit/data/data-table";
import { ExportButton } from "@/components/kit/data/export-button";
import { EmptyLine, InlineError, RefreshingHint, SkeletonRows } from "@/components/kit/data/states";
import { Num } from "@/components/kit/data/cells";
import { StatusMark } from "@/components/kit/data/status-mark";
import { usePortal } from "@/contexts/PortalContext";
import { int, toneTextClass } from "@/lib/format/display";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import type { XlsxSheet } from "@/lib/export/xlsx";
import { kit } from "@/components/kit/tokens";
import { cn } from "@/lib/utils";
import {
  DOMAIN_LABELS,
  contextLine,
  dockVerdict,
  labelFor,
  notSynced,
  runAt,
  trustNoteHe,
  runFailures,
  runRows,
  syncStatus,
  tableState,
  techRows,
  when,
  type DataQualityIssue,
  type SyncLog,
  type SyncPayload,
  type SyncTable,
} from "./sync-model";

/**
 * סנכרון BINA `/admin/settings/sync` (admin spec §5.17). One business-language status line, "מה לא מסונכרן" in the
 * owner's words, and a collapsed technical section (raw BINA table names, mono allowed only here) with a link to
 * /status. Data: GET /api/admin/bina/sync-status only. Read-only: this page never writes to BINA or anywhere else.
 */

const TITLE = "סנכרון BINA";

const errorText = (error: unknown) => {
  const message = error instanceof Error ? error.message : "";
  if (/denied|forbidden|Module access/i.test(message)) return "אין הרשאה למצב הסנכרון.";
  return "לא הצלחנו לטעון את מצב הסנכרון.";
};

function useSyncStatus() {
  const [data, setData] = useState<SyncPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const hasData = useRef(false);

  const request = useCallback(() => {
    if (hasData.current) setRefreshing(true);
    else setLoading(true);
    setTick((value) => value + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchBinaSyncStatusApi()
      .then((payload) => {
        if (cancelled) return;
        setData(payload as SyncPayload);
        setError(null);
        hasData.current = true;
      })
      .catch((caught) => {
        if (!cancelled) setError(errorText(caught));
      })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
        setRefreshing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tick]);

  useEffect(() => {
    const timer = setInterval(request, 5 * 60_000);
    return () => clearInterval(timer);
  }, [request]);

  return { data, loading, refreshing, error, reload: request };
}

export function SyncPage() {
  const { user } = usePortal();
  const isAdmin = user?.portal_role === "admin";
  const { data, loading, refreshing, error, reload } = useSyncStatus();
  const [techOpen, setTechOpen] = useState(false);
  const handleShowTech = () => {
    setTechOpen(true);
    requestAnimationFrame(() => document.getElementById("sync-tech")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  const payload = data ?? {};
  const status = data ? syncStatus(payload) : null;
  const context = data ? contextLine(payload) : null;
  const gaps = notSynced(payload);
  const tables = techRows(payload);
  const logs = (payload.logs ?? []).slice(0, 10);
  const quality = (payload.dataQuality ?? []).filter((issue) => issue.affected_count > 0);
  // Tables with a state (stale / no data / failing): context for the AI, never a "late" count (they are not items).
  const tablesWithState = tables.filter((table) => tableState(table)).length;
  const verdict = data ? dockVerdict(payload) : null;

  /* ---------- Technical tables ---------- */
  const tableColumns: DataColumn<SyncTable>[] = [
    { key: "label", header: "נתון", cell: (row) => labelFor(row.source_table) },
    { key: "source", header: "טבלה ב-BINA", width: 168, hideBelow: "md", cell: (row) => <bdi dir="ltr" className="font-mono text-[12px] text-muted-foreground">{row.source_table}</bdi> },
    { key: "domain", header: "תחום", width: 112, hideBelow: "xl", cell: (row) => (row.domain ? DOMAIN_LABELS[row.domain] ?? row.domain : null) },
    { key: "rows", header: "שורות בריצה", numeric: true, width: 104, value: (row) => row.row_count, cell: (row) => <Num value={row.row_count} /> },
    { key: "last", header: "עדכון אחרון", width: 136, cell: (row) => <span className="num">{when(row.last_row_synced_at)}</span> },
    {
      key: "state",
      header: "מצב",
      width: 96,
      cell: (row) => {
        const state = tableState(row);
        return state ? <StatusMark text={state.text} tone={state.tone === "late" ? "late" : "due"} /> : null;
      },
    },
    { key: "note", header: "הערה", hideBelow: "lg", cell: (row) => (row.trust_note ? <bdi dir="ltr" className="block truncate font-mono text-[12px] text-ink-3" title={row.trust_note}>{row.trust_note}</bdi> : null) },
  ];

  const logColumns: DataColumn<SyncLog>[] = [
    { key: "at", header: "ריצה", width: 150, cell: (log) => <span className="num">{when(runAt(log))}</span> },
    { key: "tables", header: "טבלאות", numeric: true, width: 88, cell: (log) => <Num value={Object.keys(log.results ?? {}).length} /> },
    { key: "rows", header: "שורות שנקלטו", numeric: true, width: 120, cell: (log) => <Num value={runRows(log)} /> },
    {
      key: "failures",
      header: "שגיאות",
      cell: (log) => {
        const failures = runFailures(log);
        if (!failures.length) return null;
        return (
          <span className="block truncate text-late" title={failures.map((failure) => `${failure.table}: ${failure.error}`).join("\n")}>
            {int(failures.length)} · <bdi dir="ltr" className="font-mono text-[12px]">{failures.slice(0, 3).map((failure) => failure.table).join(", ")}</bdi>
          </span>
        );
      },
    },
  ];

  const qualityColumns: DataColumn<DataQualityIssue>[] = [
    { key: "issue", header: "בעיה", cell: (issue) => issue.issue_label_he || issue.issue_type },
    { key: "source", header: "מקור", width: 168, hideBelow: "md", cell: (issue) => <bdi dir="ltr" className="font-mono text-[12px] text-muted-foreground">{issue.source_name}</bdi> },
    { key: "count", header: "שורות", numeric: true, width: 96, cell: (issue) => <Num value={issue.affected_count} /> },
    { key: "severity", header: "חומרה", width: 88, cell: (issue) => (issue.severity === "high" ? <StatusMark text="גבוהה" tone="late" /> : null) },
  ];

  /* ---------- Export: the per-table status ---------- */
  const sheets: XlsxSheet[] = [
    {
      name: "טבלאות",
      columns: [
        { key: "label", label: "נתון", type: "text" },
        { key: "source", label: "טבלה ב-BINA", type: "text" },
        { key: "domain", label: "תחום", type: "text" },
        { key: "rows", label: "שורות בריצה", type: "integer" },
        { key: "last", label: "עדכון אחרון", type: "datetime" },
        { key: "state", label: "מצב", type: "text" },
        { key: "note", label: "הערה", type: "text" },
      ],
      rows: tables.map((row) => ({
        label: labelFor(row.source_table),
        source: row.source_table,
        domain: row.domain ? DOMAIN_LABELS[row.domain] ?? row.domain : null,
        rows: row.row_count,
        last: row.last_row_synced_at,
        state: tableState(row)?.text ?? null,
        note: trustNoteHe(row.trust_note),
      })),
    },
    // No runs in the log: no header-only sheet (the פרטים sheet says why).
    ...((payload.logs ?? []).length ? [{
      name: "ריצות",
      columns: [
        { key: "at", label: "ריצה", type: "datetime" },
        { key: "tables", label: "טבלאות", type: "integer" },
        { key: "rows", label: "שורות שנקלטו", type: "integer" },
        { key: "failures", label: "שגיאות", type: "text" },
      ],
      rows: (payload.logs ?? []).map((log) => ({
        at: runAt(log),
        tables: Object.keys(log.results ?? {}).length,
        rows: runRows(log),
        failures: runFailures(log).map((failure) => `${failure.table}: ${failure.error}`).join("; ") || null,
      })),
    } satisfies XlsxSheet] : []),
  ];
  const exportButton = (
    <ExportButton
      filename={xlsxFilename(TITLE, { to: new Date() })}
      sheets={sheets}
      details={{ title: TITLE, generatedAt: new Date(), generatedBy: user?.full_name ?? null, source: "BINA · יומן הסנכרון", freshness: status?.headline.text ?? null, caveats: (payload.logs ?? []).length ? undefined : ["יומן הריצות ריק: לא נשמרו ריצות סנכרון בטווח שנטען."] }}
      disabled={!data}
    />
  );

  return (
    <AppPage variant="reading">
      <PageHeader
        title={TITLE}
        context={context ? <span className={cn(context.tone !== "neutral" && toneTextClass[context.tone])}>{context.text}</span> : loading ? "טוען…" : null}
        exportSlot={exportButton}
        overflow={[{ label: "רענון", onSelect: reload }]}
        screen={{
          screen: "sync",
          // The dock header shows filter values: "סנכרון BINA · מאחר 4 שע׳", in the page's own words.
          filters: verdict ? { "מצב BINA": verdict } : {},
          counts: { tablesWithState, notSynced: gaps.length, failedLastRun: runFailures((payload.logs ?? [])[0]).length },
          freshness: status?.headline.text,
        }}
      />

      {error && !data ? (
        <InlineError text={error} onRetry={reload} />
      ) : (
        <>
          {/* The one status line (plus at most two follow-ups), not a card. */}
          <div role="status" aria-live="polite" className="space-y-1 border-b pb-4">
            {loading && !data ? (
              <SkeletonRows count={2} variant="line" className="max-w-md" />
            ) : status ? (
              <>
                <p className={cn("text-[15px] font-semibold leading-[22px]", toneTextClass[status.headline.tone])}>{status.headline.text}</p>
                {status.details.map((line) => (
                  <p key={line.text} className={cn("text-[13px] leading-5", toneTextClass[line.tone])}>{line.text}</p>
                ))}
              </>
            ) : null}
            {error ? <InlineError text={error} onRetry={reload} className="py-1" /> : null}
            {refreshing ? <RefreshingHint /> : null}
          </div>

          <Section title="מה לא מסונכרן" count={gaps.length}>
            <ul className="divide-y divide-border">
              {gaps.map((gap) => (
                <li key={gap.key} className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:items-baseline sm:gap-4">
                  <span className="shrink-0 text-[14px] font-medium sm:w-44">{gap.what}</span>
                  <span className="min-w-0 flex-1 text-[13px] leading-5 text-muted-foreground">
                    {gap.meaning}
                    {gap.href ? <> <Link href={gap.href} className="text-primary hover:underline">{gap.hrefLabel} ›</Link></> : null}
                    {gap.tech && isAdmin ? <> <button type="button" onClick={handleShowTech} className="text-primary hover:underline">פירוט טכני ›</button></> : null}
                  </span>
                </li>
              ))}
            </ul>
          </Section>

          {isAdmin ? (
            <Section
              id="sync-tech"
              title="טכני"
              count={tables.length || null}
              collapsible
              open={techOpen}
              onOpenChange={setTechOpen}
              action={{ label: "בדיקת מערכת ›", href: "/status" }}
            >
              <div className="space-y-6">
                <div className="space-y-2">
                  <h3 className={kit.sectionTitle}>טבלאות <span className="text-[13px] font-normal text-muted-foreground">({int(tables.length)})</span></h3>
                  <DataTable<SyncTable>
                    caption="מצב הטבלאות מ-BINA"
                    density="compact"
                    columns={tableColumns}
                    rows={tables}
                    rowKey={(row) => row.source_table}
                    loading={loading}
                    empty={<EmptyLine text="BINA עוד לא דיווח על אף טבלה." />}
                  />
                </div>
                <div className="space-y-2">
                  <h3 className={kit.sectionTitle}>ריצות אחרונות <span className="text-[13px] font-normal text-muted-foreground">({int(logs.length)})</span></h3>
                  <DataTable<SyncLog>
                    caption="ריצות סנכרון אחרונות"
                    density="compact"
                    columns={logColumns}
                    rows={logs}
                    rowKey={(log) => log.id}
                    loading={loading}
                    empty={<EmptyLine text="אין ריצות ביומן הסנכרון." />}
                  />
                </div>
                {quality.length ? (
                  <div className="space-y-2">
                    <h3 className={kit.sectionTitle}>בעיות איכות נתונים <span className="text-[13px] font-normal text-muted-foreground">({int(quality.length)})</span></h3>
                    <DataTable<DataQualityIssue>
                      caption="בעיות איכות נתונים"
                      density="compact"
                      columns={qualityColumns}
                      rows={quality}
                      rowKey={(issue) => `${issue.source_name}:${issue.issue_type}`}
                      empty={null}
                    />
                  </div>
                ) : null}
              </div>
            </Section>
          ) : null}
        </>
      )}
    </AppPage>
  );
}
