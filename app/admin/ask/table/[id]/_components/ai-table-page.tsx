"use client";

import { useMemo, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { DataTable, type DataColumn } from "@/components/kit/data/data-table";
import { ExportButton } from "@/components/kit/data/export-button";
import { GroupBySwitch } from "@/components/kit/data/group-by-switch";
import { EmptyLine, InlineError, RefreshingHint } from "@/components/kit/data/states";
import { useToast } from "@/components/kit/feedback/toast";
import { formatAiCell } from "@/components/ai/table-artifact";
import { saveTableReport } from "@/components/ai/assistant-saved";
import { dateTime, int, isCurrencyCode } from "@/lib/format/display";
import { cn } from "@/lib/utils";
import type { AiTableView } from "@/lib/ai/tables/view";
import type { AiTableCell, AiTableColumn } from "@/lib/ai/tables/types";

/**
 * The table page of a ✦ answer (admin spec §5.25): PageHeader "{title}", back "שאלו", context
 * "נבנה מתשובה · {question} · {generated at}"; the kit DataTable (compact, sticky first column, totals) with a
 * group-by switch (?group=, client-side over the rows) and the server Excel (all rows, summary sheets, פרטים).
 * "רענון" re-runs the stored spec on the server.
 */
type Row = Record<string, AiTableCell> & { __key: string };

const NUMERIC = new Set(["integer", "decimal", "money", "unit_price", "percent", "hours", "number"]);
const isNumeric = (column: AiTableColumn) => NUMERIC.has(column.type ?? "text");
/** Columns worth grouping by, in preference order (identity-like text columns). */
const GROUPABLE = ["supplier", "supplier_name", "party_name", "customer_name", "item_name", "station_name", "worker_name", "salesperson", "family", "finish", "aging_bucket", "report_type", "event_type", "currency", "year"];
const GROUP_LABEL_MAX = 3;

/** A column that holds ISO currency codes ("currency", "מטבע"), as in the dock's table (table-artifact.tsx). */
const isCurrencyColumn = (column: Pick<AiTableColumn, "key" | "label">) => column.key === "currency" || column.key.endsWith("_currency") || column.label === "מטבע";

/** The row's own currency when it has one (a USD line is "2,689.50 $", never "₪"); else the column's, then the table's. */
export function rowCurrency(columns: AiTableColumn[], row: Record<string, AiTableCell>, fallback: string) {
  for (const column of columns) {
    if (!isCurrencyColumn(column)) continue;
    const value = row[column.key];
    if (isCurrencyCode(value)) return value.trim().toUpperCase();
  }
  return fallback;
}

export function groupRows(rows: Array<Record<string, AiTableCell>>, by: AiTableColumn, sums: AiTableColumn[]): Row[] {
  const groups = new Map<string, Row>();
  for (const row of rows) {
    const value = row[by.key];
    const id = value === null || value === undefined || value === "" ? "—" : String(value);
    const group = groups.get(id) ?? ({ __key: id, [by.key]: id, __count: 0, ...Object.fromEntries(sums.map((column) => [column.key, null])) } as Row);
    group.__count = Number(group.__count) + 1;
    for (const column of sums) {
      const cell = row[column.key];
      if (typeof cell === "number") group[column.key] = Math.round(((Number(group[column.key]) || 0) + cell) * 100) / 100;
    }
    groups.set(id, group);
  }
  const first = sums[0]?.key;
  return [...groups.values()].sort((a, b) => (first ? (Number(b[first]) || 0) - (Number(a[first]) || 0) : Number(b.__count) - Number(a.__count)));
}

export function AiTablePage({ id, view }: { id: string; view: AiTableView }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();
  const [saving, setSaving] = useState(false);

  const ok = view.status === "ok" ? view : null;
  const currency = ok?.currency ?? "ILS";
  // A column is summed only when the server could total it (one currency / unit, R7).
  const summable = useMemo(() => (ok ? ok.columns.filter((column) => column.sum && isNumeric(column) && ok.totals && ok.totals[column.key] !== undefined) : []), [ok]);
  const groupOptions = useMemo(() => {
    if (!ok) return [];
    const byKey = new Map(ok.columns.map((column) => [column.key, column]));
    return GROUPABLE.flatMap((key) => (byKey.get(key) && !isNumeric(byKey.get(key)!) ? [byKey.get(key)!] : [])).slice(0, GROUP_LABEL_MAX);
  }, [ok]);
  const groupKey = params?.get("group") ?? "rows";
  const groupColumn = groupOptions.find((column) => column.key === groupKey) ?? null;

  const refresh = () => startTransition(() => router.refresh());
  const setGroup = (value: string) => {
    const next = new URLSearchParams(params?.toString() ?? "");
    if (value === "rows") next.delete("group");
    else next.set("group", value);
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  if (!ok) {
    const text = view.status === "forbidden"
      ? "אין לך גישה לנתונים של הטבלה הזו בתפקיד שלך."
      : view.status === "not_found"
        ? "הטבלה לא נמצאה. אפשר לשאול שוב כדי לבנות אותה."
        : null;
    return (
      <AppPage variant="fluid">
        <PageHeader title="טבלה משאלו" back={{ href: "?ask=1", label: "שאלו" }} screen={{ screen: "ask-table", title: "טבלה משאלו", filters: {}, counts: {} }} />
        <div className="rounded-lg border bg-card">
          {text ? <EmptyLine text={text} /> : <InlineError onRetry={refresh} />}
        </div>
      </AppPage>
    );
  }

  const tableColumns: DataColumn<Row>[] = groupColumn
    ? [
        { key: groupColumn.key, header: groupColumn.label, cell: (row) => <bdi>{String(row[groupColumn.key] ?? "—")}</bdi>, exportLabel: groupColumn.label },
        { key: "__count", header: "שורות", numeric: true, sum: true, value: (row) => Number(row.__count), cell: (row) => int(row.__count), exportLabel: "שורות", exportType: "integer" },
        ...summable.map((column): DataColumn<Row> => ({
          key: column.key,
          header: column.label,
          numeric: true,
          sum: true,
          value: (row) => (typeof row[column.key] === "number" ? (row[column.key] as number) : null),
          cell: (row) => <bdi dir="ltr">{formatAiCell(column, row[column.key], column.currency ?? currency)}</bdi>,
          formatTotal: (total) => <bdi dir="ltr">{formatAiCell(column, total, column.currency ?? currency)}</bdi>,
          exportLabel: column.label,
          exportType: column.type === "number" ? "decimal" : column.type,
        })),
      ]
    : ok.columns.map((column): DataColumn<Row> => {
        const numeric = isNumeric(column);
        const sum = summable.some((item) => item.key === column.key);
        return {
          key: column.key,
          header: column.derived ? `${column.label} *` : column.label,
          numeric,
          ...(sum ? { sum: true, formatTotal: (total: number) => <bdi dir="ltr">{formatAiCell(column, total, column.currency ?? currency)}</bdi> } : {}),
          value: numeric ? (row) => (typeof row[column.key] === "number" ? (row[column.key] as number) : null) : undefined,
          cell: (row) => {
            const text = formatAiCell(column, row[column.key], rowCurrency(ok.columns, row, column.currency ?? currency));
            return numeric ? <bdi dir="ltr">{text}</bdi> : <bdi title={typeof row[column.key] === "string" ? String(row[column.key]) : undefined} className={cn(text === "—" && "text-ink-3")}>{text}</bdi>;
          },
          exportLabel: column.label,
          exportType: column.type === "number" ? "decimal" : column.type,
        };
      });

  const rows: Row[] = groupColumn
    ? groupRows(ok.rows, groupColumn, summable)
    : ok.rows.map((row, index) => ({ ...row, __key: String(index) }));

  const context = ["נבנה מתשובה", ok.questionLabel, dateTime(ok.generatedAt)].filter(Boolean).join(" · ");

  return (
    <AppPage variant="fluid">
      <PageHeader
        title={ok.title}
        back={{ href: "?ask=1", label: "שאלו" }}
        context={<><bdi>{context}</bdi>{pending ? <RefreshingHint className="ms-2 inline-flex" /> : null}</>}
        actions={[
          <Button key="refresh" variant="ghost" size="sm" onClick={refresh} disabled={pending}>רענון</Button>,
          <Button
            key="save"
            variant="outline"
            size="sm"
            disabled={saving}
            onClick={async () => {
              setSaving(true);
              const saved = await saveTableReport({ tableId: id, name: ok.title, prompt: ok.questionLabel ?? ok.title }).catch(() => false);
              setSaving(false);
              toast({ text: saved ? "נשמר בשמורים של ✦ שאלו" : "לא הצלחנו לשמור. נסו שוב.", tone: saved ? undefined : "danger" });
            }}
          >
            ☆ שמירה
          </Button>,
        ]}
        exportSlot={<ExportButton filename={ok.title} href={ok.downloadUrl} />}
        screen={{ screen: "ask-table", title: ok.title, filters: groupColumn ? { "קיבוץ": groupColumn.label } : {}, counts: { rows: ok.rows.length } }}
      />
      {groupOptions.length ? (
        <GroupBySwitch
          options={[{ value: "rows", label: "שורות" }, ...groupOptions.map((column) => ({ value: column.key, label: column.label }))]}
          value={groupColumn ? groupColumn.key : "rows"}
          onChange={setGroup}
        />
      ) : null}
      <DataTable<Row>
        columns={tableColumns}
        rows={rows}
        rowKey={(row) => row.__key}
        density="compact"
        scrollX
        refreshing={pending}
        totals={summable.length || groupColumn ? { label: `סה״כ (${int(ok.rows.length)} שורות)` } : false}
        caption={ok.title}
        empty={<EmptyLine text="לא נמצאו שורות לטבלה הזו בטווח שנשמר. אפשר לשאול שוב עם טווח רחב יותר." />}
        screenContext={{ kind: ok.kind, params: { id, group: groupColumn?.key ?? null } }}
      />
      <p className="text-[12px] text-ink-3">
        {ok.truncated ? "הטבלה מוגבלת לשורות הראשונות; צמצמו טווח או חיפוש לקבלת הכול. " : ""}
        {ok.columns.some((column) => column.derived) ? "עמודות עם * נגזרו מתיאור הפריט. " : ""}
        הנתונים מתעדכנים בכל הורדה.
      </p>
    </AppPage>
  );
}
