"use client";

import { useMemo, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { count as formatCount, since, date as formatDate } from "@/lib/sales/format";
import { invalidateSales } from "@/lib/sales/fetcher";
import { DataTable, type DataColumn } from "@/components/kit/data/data-table";
import { IdCell, Money, UnavailableValue } from "@/components/kit/data/cells";
import { InCellBar } from "@/components/kit/data/in-cell-bar";
import { useToast } from "@/components/kit/feedback/toast";
import { tokens } from "@/components/kit/tokens";
import {
  ASSIGN_PAGE_SIZE, assignMany, type AssignableRow, type AssignablePage, type AssignResult, type AssignUser,
} from "./assign-api";
import { clientHref } from "./clients-columns";

/**
 * לקוחות › ממתינים לשיוך (admin spec §5.22, replaces /admin/sales-customers): one table of the customers no rep
 * can see yet, start → end: לקוח · קוד · נציג ב-BINA (the hint) · חשבוניות 12 ח׳ (₪ + in-cell bar) · פעילות
 * אחרונה. The last two render only once the route returns them (the directory has neither today).
 * Desktop: checkboxes → SelectionBar "נבחרו n · [בחירת נציג] [שיוך n נבחרים]" (the page's one filled button).
 * Phone: each row ends in a native picker ("שיוך…"); choosing a rep assigns that customer.
 */

const NO_REP = "לא צוין";

/** "שויכו 12 לקוחות לאבי מזרחי · 2 השתנו בינתיים". */
export function assignSummary(results: Record<AssignResult, number>, user: AssignUser) {
  const parts: string[] = [];
  if (results.ok) parts.push(results.ok === 1 ? `לקוח אחד שויך ל${user.full_name}` : `${formatCount(results.ok)} לקוחות שויכו ל${user.full_name}`);
  if (results.conflict) parts.push(results.conflict === 1 ? "לקוח אחד השתנה בינתיים, לא נשמר" : `${formatCount(results.conflict)} השתנו בינתיים, לא נשמרו`);
  if (results.failed) parts.push(results.failed === 1 ? "שיוך אחד נכשל" : `${formatCount(results.failed)} שיוכים נכשלו`);
  return { text: parts.join(" · ") || "לא נשמר דבר", tone: results.conflict || results.failed ? ("warning" as const) : ("neutral" as const) };
}

/** Selection-bar action: pick a rep, then "שיוך n נבחרים" (filled, the one primary). */
export function AssignAction({ count, users, busy, onAssign }: {
  count: number;
  users: AssignUser[];
  busy: string | null;
  onAssign: (user: AssignUser) => void;
}) {
  const [userId, setUserId] = useState("");
  const user = users.find((item) => item.id === userId) ?? null;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Select value={userId} onValueChange={setUserId} disabled={Boolean(busy)} dir="rtl">
        <SelectTrigger aria-label="נציג לשיוך" className="h-8 w-44 bg-card text-[13px]">
          <SelectValue placeholder="בחירת נציג" />
        </SelectTrigger>
        <SelectContent dir="rtl">
          {users.map((item) => <SelectItem key={item.id} value={item.id}>{item.full_name}</SelectItem>)}
        </SelectContent>
      </Select>
      <Button size="sm" disabled={!user || Boolean(busy)} onClick={() => user && onAssign(user)}>
        {busy ?? (count === 1 ? "שיוך הלקוח" : `שיוך ${formatCount(count)} נבחרים`)}
      </Button>
    </span>
  );
}

/** Runs a bulk assignment with progress, a toast, and a refresh of every sales list. */
export function useBulkAssign(onDone: () => void) {
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (items: { clientRef: string; expectedOwner: string | null }[], user: AssignUser) => {
    if (!items.length || busy) return;
    setBusy(`משייך 0/${formatCount(items.length)}…`);
    const results = await assignMany(items, user.id, (done) => setBusy(`משייך ${formatCount(done)}/${formatCount(items.length)}…`));
    setBusy(null);
    toast(assignSummary(results, user));
    onDone();
    invalidateSales();
  };
  return { busy, run };
}

function PhoneAssign({ row, users, onAssign, disabled }: { row: AssignableRow; users: AssignUser[]; onAssign: (row: AssignableRow, user: AssignUser) => void; disabled: boolean }) {
  return (
    <label className="relative shrink-0">
      <span className="sr-only">שיוך {row.name}</span>
      <select
        value=""
        disabled={disabled}
        onChange={(event) => {
          const user = users.find((item) => item.id === event.target.value);
          if (user) onAssign(row, user);
        }}
        className={cn("h-11 w-24 appearance-none rounded-md border border-input bg-card px-3 text-[16px] text-foreground", tokens.focusRing)}
      >
        <option value="" disabled>שיוך…</option>
        {users.map((user) => <option key={user.id} value={user.id}>{user.full_name}</option>)}
      </select>
    </label>
  );
}

export function UnassignedClientsTable({ page, pageNumber, onPage, loading, refreshing, error, onRetry, empty, onAssigned }: {
  page: AssignablePage | undefined;
  pageNumber: number;
  onPage: (page: number) => void;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  onRetry: () => void;
  empty: ReactNode;
  onAssigned: () => void;
}) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const rows = useMemo(() => page?.rows ?? [], [page?.rows]);
  const users = page?.users ?? [];
  const caps = page?.capabilities ?? { invoiced: false, lastActivity: false };
  const maxInvoiced = Math.max(0, ...rows.map((row) => row.invoiced_12m ?? 0));
  const { busy, run } = useBulkAssign(() => {
    setSelected(new Set());
    onAssigned();
  });

  const columns = useMemo(() => {
    const list: DataColumn<AssignableRow>[] = [
      { key: "customer", header: "לקוח", cell: (row) => <span className="truncate font-medium">{row.name}</span>, exportLabel: "לקוח" },
      { key: "code", header: "קוד", width: 96, cell: (row) => (row.code === null ? <span className="text-muted-foreground">מקומי</span> : <IdCell value={row.code} />), exportType: "id", exportValue: (row) => (row.code === null ? null : String(row.code)) },
      { key: "source_rep", header: "נציג ב-BINA", width: 160, cell: (row) => (row.source_rep ? <span className="truncate">{row.source_rep}</span> : <span className="text-muted-foreground">{NO_REP}</span>), exportValue: (row) => row.source_rep },
    ];
    if (caps.invoiced)
      list.push({
        key: "invoiced",
        header: "חשבוניות 12 ח׳ (₪)",
        width: 150,
        numeric: true,
        hideBelow: "lg",
        value: (row) => row.invoiced_12m,
        exportType: "money",
        cell: (row) => (row.invoiced_12m === null ? <UnavailableValue /> : (
          <InCellBar value={row.invoiced_12m} max={maxInvoiced}><Money value={row.invoiced_12m} /></InCellBar>
        )),
      });
    if (caps.lastActivity)
      list.push({
        key: "last_activity",
        header: "פעילות אחרונה",
        width: 130,
        hideBelow: "lg",
        exportType: "date",
        exportValue: (row) => row.last_activity_at,
        cell: (row) => (row.last_activity_at
          ? <time dateTime={row.last_activity_at} title={formatDate(row.last_activity_at)} className="num">{since(row.last_activity_at)}</time>
          : <span className="text-muted-foreground">אין פעילות</span>),
      });
    return list;
  }, [caps.invoiced, caps.lastActivity, maxInvoiced]);

  const selectedRows = rows.filter((row) => selected.has(row.client_ref));
  const assignSelected = (user: AssignUser) => void run(selectedRows.map((row) => ({ clientRef: row.client_ref, expectedOwner: row.owner_id })), user);

  return (
    <DataTable
      caption="לקוחות ממתינים לשיוך"
      columns={columns}
      rows={rows}
      rowKey={(row) => row.client_ref}
      rowHref={clientHref}
      mobileRow={(row) => (
        <div className="flex min-h-10 items-center gap-2">
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="truncate text-[15px] font-medium">{row.name}</p>
            <p className="truncate text-[13px] text-muted-foreground">
              {row.code !== null ? <bdi dir="ltr" className="num">{row.code}</bdi> : "לקוח מקומי"}
              {" · "}נציג ב-BINA: {row.source_rep ?? NO_REP}
            </p>
          </div>
          <PhoneAssign row={row} users={users} disabled={Boolean(busy)} onAssign={(item, user) => void run([{ clientRef: item.client_ref, expectedOwner: item.owner_id }], user)} />
        </div>
      )}
      // One page needs no pager line ("מציג 1–2 מתוך 2"); a second page brings it back.
      paging={(page?.total ?? 0) > ASSIGN_PAGE_SIZE || pageNumber > 1 ? { mode: "pager", page: pageNumber, pageSize: ASSIGN_PAGE_SIZE, total: page?.total ?? 0, onPage } : undefined}
      loading={loading}
      refreshing={refreshing || Boolean(busy)}
      error={error}
      onRetry={onRetry}
      empty={empty}
      selection={{
        selected,
        onChange: setSelected,
        actions: <AssignAction count={selectedRows.length} users={users} busy={busy} onAssign={assignSelected} />,
        label: (key) => {
          const row = rows.find((item) => item.client_ref === key);
          return row ? { type: "customer", label: row.name } : null;
        },
      }}
      screenContext={{ kind: "customers", params: { view: "unassigned" }, rowCount: page?.total }}
    />
  );
}
