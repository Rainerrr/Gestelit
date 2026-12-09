"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppPage } from "@/components/sales/ui/app-page";
import { PageHeader } from "@/components/sales/ui/page-header";
import { Section } from "@/components/sales/ui/section";
import { KpiStrip, type KpiItem } from "@/components/sales/ui/kpi-strip";
import { FilterBar, FilterMoreButton } from "@/components/sales/ui/filter-bar";
import { PeriodChips } from "@/components/sales/ui/period-chips";
import { ScopeSwitch } from "@/components/sales/ui/scope-switch";
import { ActiveFilterChips } from "@/components/sales/ui/active-filter-chips";
import { FilterSheet } from "@/components/sales/ui/filter-sheet";
import { DataTable, type DataColumn, type SortState } from "@/components/sales/ui/data-table";
import { CustomerCombobox } from "@/components/sales/ui/customer-combobox";
import { GlobalSearch } from "@/components/sales/ui/global-search";
import { RecentCustomerChips } from "@/components/sales/ui/recent-customer-chips";
import { ActivityList, ActivityRow } from "@/components/sales/ui/activity-row";
import { DormancyPill, DueDot, OutcomePill, OwnerBadge, StatusPill, TouchPill } from "@/components/sales/ui/pills";
import { TaskRow } from "@/components/sales/ui/task-row";
import { QuoteActions } from "@/components/sales/ui/quote-actions";
import { JobRow } from "@/components/sales/ui/job-row";
import { CodeChip, DateCell, JobNumber, MoneyCell } from "@/components/sales/ui/cells";
import { EmptyState, Footnote, InlineError, RefreshingHint, SkeletonRows } from "@/components/sales/ui/states";
import { useToast } from "@/components/sales/ui/toast";
import { tokens } from "@/components/sales/ui/tokens";
import { activityScopeOptions, OUTCOME_KEYS, STATUS_KEYS, type ActivityScope, type Period } from "@/lib/sales/labels";
import { dayHeader, dayKey } from "@/lib/sales/format";
import { useOverlay } from "@/lib/sales/overlay-links";
import type { ActivityView } from "@/lib/sales/data/activity";
import type { FollowUpItem } from "@/lib/sales/data/followups";
import type { QuoteView } from "@/lib/sales/data/quotes";
import type { JobView } from "@/lib/sales/data/jobs";
import type { Hit } from "@/lib/sales/data/search";

/* ---------- Sample data (never sent anywhere) ---------- */

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const isoDay = (offset: number) => {
  const d = new Date(Date.now() + offset * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const base: Omit<ActivityView, "id" | "at" | "type" | "status" | "outcome" | "customerName" | "note" | "loggerName" | "ownerName"> = {
  clientRef: "bina:7016", customerCode: 7016, localClientId: null, customerGroup: "דפוס", aiSummary: null, nextStep: null,
  callbackDate: null, contactPerson: null, contactReason: null, contactOccurred: true, loggerId: "u1", ownerId: "u1",
  touchNo: 3, touchLabel: null, loggedByViewer: true, isOwnCustomer: true, canEdit: true, estimatedRevenue: null,
  actualRevenue: null, currency: "ILS", attachments: [],
};

const ACTIVITIES: ActivityView[] = [
  { ...base, id: "a1", at: hoursAgo(1), type: "call", status: "follow_up", outcome: "no_answer", customerName: "גליל דפוס", note: "ניסיתי להשיג, לא ענה.", callbackDate: isoDay(1), loggerName: "רוני כהן", ownerName: "רוני כהן" },
  { ...base, id: "a2", at: hoursAgo(3), type: "email", status: "follow_up", outcome: "quote_sent", customerName: "תג פרסום", note: "נשלחה הצעת מחיר. שרה ביקשה דוגמה של הנייר החדש לפני שהיא מאשרת, וגם שאלה על זמני אספקה לקראת החגים.", touchNo: 2, loggerName: "רוני כהן", ownerName: "שרה לוי", ownerId: "u2", isOwnCustomer: false, clientRef: "bina:7011", customerCode: 7011 },
  { ...base, id: "a3", at: hoursAgo(26), type: "meeting", status: "follow_up", outcome: "meeting_set", customerName: "אלון שיווק", note: "נקבעה פגישה ליום א׳.", touchNo: 1, loggerName: "שרה לוי", loggerId: "u2", loggedByViewer: false, canEdit: false, ownerName: "שרה לוי", ownerId: "u2", isOwnCustomer: false, clientRef: "bina:7120", customerCode: 7120 },
  { ...base, id: "a4", at: hoursAgo(30), type: "call", status: "won", outcome: "won", customerName: "סטודיו נוי", note: "הלקוח אישר. נכנסה עבודה.", touchNo: 5, loggerName: "רוני כהן", ownerName: "רוני כהן", clientRef: "bina:6034", customerCode: 6034 },
  { ...base, id: "a5", at: hoursAgo(80), type: "follow_up", status: "done", outcome: null, customerName: "אור הדפסות", note: "פולואפ ישן (סוג מורשת).", touchNo: null, loggerName: "משה בן דוד", loggerId: "u3", loggedByViewer: false, canEdit: false, ownerName: "רוני כהן", clientRef: "bina:8120", customerCode: 8120 },
];

const FOLLOW_UP: FollowUpItem = {
  id: "f1", clientRef: "bina:7016", customerName: "גליל דפוס", customerCode: 7016, localClientId: null, dueDate: isoDay(-1),
  due: "late", note: "לשלוח דוגמה", type: "call", status: "follow_up", loggedAt: hoursAgo(48), loggerId: "u1", loggerName: "רוני כהן",
};

const QUOTE: QuoteView = {
  id: "q1", sales_user_id: "u1", client_ref: "bina:7120", customer_code: 7120, customer_name: "אלון שיווק", quote_no: "1182",
  description: "ברושור A4", amount: 12400, currency: "ILS", sent_on: isoDay(-3), status: "sent", status_changed_at: hoursAgo(72),
  lost_reason: null, snooze_until: null, last_reminded_on: null, note: null, source: "manual", created_at: hoursAgo(72),
  days_waiting: 3, is_stale: true, owner_name: "יוסי לוי", is_mine: true,
};

const job = (id: string, no: number, due: JobView["due"], dueDate: string, state: string, title: string, qty: number): JobView => ({
  bina_id: id, work_order_id: no, customer_code: 7016, customer_name: "גליל דפוס", title, received_at: hoursAgo(200),
  due_at: null, due_date: dueDate, status_text: "17 . בתהליך", quantity: qty, account_manager: "רוני כהן", floor_state: state,
  floor_station: "כריכה", planned_quantity: qty, completed_good: Math.round(qty / 3), last_delivery_no: null, last_delivery_at: null,
  is_open: true, is_late: due === "late", is_due_today: due === "today", synced_at: null, due,
});
const JOBS: JobView[] = [
  job("j1", 91040, "late", isoDay(-2), "in_production", "ברושור A4", 2000),
  job("j2", 91077, "today", isoDay(0), "released", "תוויות", 500),
  job("j3", 91102, "upcoming", isoDay(4), "scheduled", "קטלוג 2027", 1200),
];

/* ---------- Demo ---------- */

export function PrimitivesDemo() {
  const { toast } = useToast();
  const overlay = useOverlay();
  const [period, setPeriod] = useState<{ period: Period; from?: string | null; to?: string | null }>({ period: "week" });
  const [scope, setScope] = useState<ActivityScope>("my-customers");
  const [customer, setCustomer] = useState<Hit | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string | null>("follow_up");
  const [activeTile, setActiveTile] = useState<string | null>("calls");
  const [sort, setSort] = useState<SortState>({ key: "date", dir: "desc" });
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<string>("open");

  const kpis: KpiItem[] = [
    { key: "all", label: "פעילויות", value: 142, onSelect: () => setActiveTile("all"), active: activeTile === "all" },
    { key: "calls", label: "שיחות", value: 38, onSelect: () => setActiveTile("calls"), active: activeTile === "calls" },
    { key: "meetings", label: "פגישות שנקבעו", value: 9, href: "/sales/activity?outcome=meeting_set" },
    { key: "late", label: "עבודות באיחור", value: 1, tone: "danger", info: "עבודות שתאריך האספקה שלהן עבר" },
    { key: "money", label: "חשבוניות החודש", value: "48K ₪", sub: "הלקוחות שלך" },
  ];

  const columns = useMemo<DataColumn<ActivityView>[]>(() => [
    { key: "date", header: "תאריך", width: 112, sortable: true, cell: (row) => <DateCell value={row.at} relative /> },
    { key: "customer", header: "לקוח", width: 180, sortable: true, cell: (row) => <span className="font-medium">{row.customerName}</span> },
    { key: "touch", header: "מהות", width: 88, cell: (row) => <TouchPill type={row.type} seq={row.touchNo} /> },
    { key: "status", header: "מצב", width: 120, cell: (row) => (row.outcome ? <OutcomePill outcome={row.outcome} type={row.type} /> : <StatusPill status={row.status} />) },
    { key: "note", header: "הערה", cell: (row) => row.note },
    { key: "callback", header: "חזרה", width: 80, hideBelow: "xl", cell: (row) => <DateCell value={row.callbackDate} /> },
    { key: "logger", header: "רושם", width: 104, cell: (row) => row.loggerName },
  ], []);

  return (
    <AppPage>
      <PageHeader
        title="רכיבי בסיס"
        context="דף פיתוח זמני: כל רכיב במצביו. לא מוצג בייצור."
        primary={<Button onClick={() => overlay.open("report", { client: "bina:7016" })}>פתיחת דיווח</Button>}
        actions={[
          <Button key="ask" variant="outline" onClick={() => overlay.open("ask", { q: "מה רשמתי החודש?" })}>שאלו</Button>,
          <Button key="export" variant="ghost" className="gap-1.5"><Download aria-hidden />ייצוא</Button>,
        ]}
        overflow={[{ label: "לקוח חדש", onSelect: () => overlay.open("newClient", { name: "דפוס חדש" }) }, { label: "פעילות", href: "/sales/activity" }]}
      />

      <Section title="חיפוש ובחירת לקוח">
        <div className="space-y-4">
          <GlobalSearch variant="hero" />
          <RecentCustomerChips
            label="דווח על:"
            onPick={(hit) => overlay.open("report", { client: hit.client_ref })}
            trailing={<button type="button" className={`${tokens.chip} ${tokens.chipIdle}`} onClick={() => overlay.open("report", { voice: 1 })}>קולי</button>}
          />
          <div className="grid gap-3 md:grid-cols-2">
            <CustomerCombobox mode="pick" value={customer} onChange={setCustomer} allowCreate showRecent />
            <CustomerCombobox mode="filter" value={null} onChange={(hit) => toast({ text: `סינון: ${hit?.name ?? "הכל"}` })} />
          </div>
        </div>
      </Section>

      <Section title="סינון">
        <FilterBar
          period={<PeriodChips value={period.period} from={period.from} to={period.to} onChange={setPeriod} />}
          scope={<ScopeSwitch options={activityScopeOptions(true)} value={scope} onChange={setScope} />}
          customer={<CustomerCombobox mode="filter" value={customer} onChange={setCustomer} />}
          moreSlot={(
            <FilterSheet
              open={filterOpen}
              onOpenChange={setFilterOpen}
              title="סינון"
              resultCount={12}
              onClear={() => setStatusFilter(null)}
              trigger={<FilterMoreButton count={statusFilter ? 1 : 0} />}
            >
              <div className="flex flex-wrap gap-2">
                {STATUS_KEYS.map((key) => (
                  <button key={key} type="button" onClick={() => setStatusFilter(key)} className={`${tokens.chip} ${statusFilter === key ? tokens.chipSelected : tokens.chipIdle}`}>
                    <StatusPill status={key} />
                  </button>
                ))}
              </div>
            </FilterSheet>
          )}
          refreshing
        />
        <ActiveFilterChips
          className="mt-3"
          chips={statusFilter ? [{ key: "status", label: `מצב: ${statusFilter}`, onRemove: () => setStatusFilter(null) }] : []}
          onClearAll={() => setStatusFilter(null)}
        />
      </Section>

      <Section title="KPI">
        <div className="space-y-4">
          <KpiStrip items={kpis.slice(0, 4)} />
          <KpiStrip items={kpis.slice(0, 4)} variant="grid" />
          <KpiStrip items={kpis.slice(0, 3)} variant="line" />
          <KpiStrip items={kpis.slice(0, 3)} loading />
        </div>
      </Section>

      <Section title="טבלה (מחשב) ורשימה (טלפון) עם קיבוץ לפי יום" count={ACTIVITIES.length} refreshing footnote={<Footnote>מוצגת רק פעילות שדווחה באפליקציה.</Footnote>}>
        <DataTable
          caption="פעילות לדוגמה"
          columns={columns}
          rows={ACTIVITIES}
          rowKey={(row) => row.id}
          expandable={(row) => <div className="space-y-1 text-[14px]"><p>{row.note}</p><Link className="text-primary" href={`/sales/clients/${row.clientRef}`}>פתיחת הלקוח</Link></div>}
          mobileRow={(row) => <ActivityRow row={row} variant="item" showLogger />}
          groupBy={(row) => (dayKey(row.at) ? dayHeader(row.at) : "")}
          sort={sort}
          onSortChange={setSort}
          paging={{ mode: "pager", page, pageSize: 5, total: 142, onPage: setPage }}
          empty={<EmptyState text="אין פעילות שמתאימה לסינון." />}
        />
      </Section>

      <Section title="מצבי טבלה">
        <div className="space-y-4">
          <DataTable columns={columns} rows={[]} rowKey={(row) => row.id} mobileRow={() => null} loading empty={null} />
          <DataTable columns={columns} rows={[]} rowKey={(row) => row.id} mobileRow={() => null} empty={<EmptyState icon={<CheckCircle2 />} text="אין משימות פתוחות להיום" action={<Button variant="outline">לכל הפעילות</Button>} />} />
          <DataTable columns={columns} rows={[]} rowKey={(row) => row.id} mobileRow={() => null} error="לא הצלחנו לטעון את הפעילות." onRetry={() => toast({ text: "נסה שוב" })} empty={null} />
        </div>
      </Section>

      <Section title="פריטי פעילות">
        <div className="space-y-4">
          <ActivityList rows={ACTIVITIES.slice(0, 3)} variant="compact" showLogger />
          <ActivityList rows={ACTIVITIES.slice(0, 3)} variant="timeline" onEdit={() => toast({ text: "עריכה" })} onStatus={(_, next) => toast({ text: `מצב: ${next}` })} />
          <div className={`${tokens.surface} hidden px-3 lg:block`}><ActivityRow row={ACTIVITIES[1]} variant="table" showLogger /></div>
        </div>
      </Section>

      <Section title="תגיות">
        <div className="flex flex-wrap items-center gap-2">
          {STATUS_KEYS.map((key) => <StatusPill key={key} status={key} />)}
          <StatusPill status={status} menu onChange={setStatus} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {OUTCOME_KEYS.map((key) => <OutcomePill key={key} outcome={key} type="call" />)}
          <OutcomePill outcome="talked" type="meeting" />
          <OutcomePill outcome="talked" type="email" />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <TouchPill type="call" seq={3} />
          <TouchPill type="meeting" />
          <OwnerBadge mine />
          <OwnerBadge mine={false} name="שרה לוי" />
          <DormancyPill bucket="attention" />
          <DormancyPill bucket="dormant" />
          <DormancyPill bucket="unknown" />
          <DueDot due="late" />
          <DueDot due="today" />
          <DueDot due="upcoming" label="מחר" />
        </div>
      </Section>

      <Section title="משימות">
        <div className={`${tokens.surface} ${tokens.rowDivider} px-3`}>
          <TaskRow kind="followup" item={FOLLOW_UP} />
          <TaskRow kind="followup" item={{ ...FOLLOW_UP, id: "f2", due: "today", dueDate: isoDay(0), customerName: "תג פרסום", note: "לחכות לאישור עיצוב" }} showRep />
          <TaskRow kind="quote" item={QUOTE} showRep />
        </div>
        <QuoteActions quoteId="demo" size="sm" />
      </Section>

      <Section title="עבודות">
        <div className={`${tokens.surface} ${tokens.rowDivider} px-3`}>
          {JOBS.map((item) => <JobRow key={item.bina_id} job={item} variant="compact" />)}
        </div>
        <div className={`${tokens.surface} ${tokens.rowDivider} px-3 py-1 lg:hidden`}>
          {JOBS.map((item) => <div key={item.bina_id} className="py-2"><JobRow job={item} variant="item" /></div>)}
        </div>
        <div className={`${tokens.surface} ${tokens.rowDivider} hidden px-3 lg:block`}>
          {JOBS.map((item) => <JobRow key={item.bina_id} job={item} variant="table" />)}
        </div>
      </Section>

      <Section title="תאים">
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <MoneyCell value={12400} />
          <MoneyCell value={8300} currency="USD" />
          <MoneyCell value={null} />
          <MoneyCell value={84300} locked />
          <DateCell value={hoursAgo(2)} relative />
          <DateCell value={isoDay(-12)} />
          <JobNumber n={91040} />
          <CodeChip code={7016} />
        </div>
      </Section>

      <Section title="מצבים" refreshing>
        <div className="space-y-4">
          <EmptyState text="עדיין לא דווח השבוע על הלקוחות שלך." action={<Button variant="outline">דיווח מהיר</Button>} />
          <InlineError onRetry={() => toast({ text: "נסה שוב" })} />
          <div className={tokens.surface}><SkeletonRows count={3} variant="item" /></div>
          <RefreshingHint />
          <Footnote info="חשבוניות שהופקו החודש ללקוחות שלך (BINA)">חשבוניות החודש (הלקוחות שלך)</Footnote>
        </div>
      </Section>

      <Section title="הודעות" collapsible defaultOpen id="toasts">
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => toast({ text: "סומן: נכנסה עבודה", actions: [{ label: "ביטול", onClick: () => toast({ text: "בוטל" }) }] })}>הודעה עם ביטול</Button>
          <Button variant="outline" onClick={() => toast({ text: "אין הרשאה לעדכן", tone: "danger" })}>הודעת שגיאה</Button>
          <Button variant="outline" onClick={() => toast({ text: "נשמר · שיחה 3 עם גליל דפוס", actions: [{ label: "עריכה", onClick: () => undefined }, { label: "פתיחת הלקוח", onClick: () => undefined }] })}>אחרי שליחה</Button>
        </div>
      </Section>

      <Section title="מקטע מקופל" collapsible count={4} action={{ label: "הכל ←", href: "/sales/activity" }}>
        <p className={tokens.meta}>תוכן שנפתח בלחיצה.</p>
      </Section>
    </AppPage>
  );
}
