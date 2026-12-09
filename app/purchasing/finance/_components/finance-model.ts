/**
 * חשבוניות פתוחות (admin spec §5.16, §6.7): pure model for the open-invoices screen.
 *
 * Source: GET /api/admin/bina/finance?kind=customer_invoice&openOnly=true (the one finance route the purchasing role
 * may read). Everything on the screen, figures, aging strip, the by-customer table and the documents list, is
 * computed here from the same rows, so every figure opens a list with the same total.
 *
 * Customer debt is an ESTIMATE (B7): BINA's "שולם" flag is the only payment signal; receipts live in Hashavshevet.
 * Aging follows the database view (mart_bina_finance_transactions): a document is current until its due moment,
 * then 1–30 / 31–60 / 61–90 / 90+ days past due. Rows with a suspicious or missing date are kept out of the
 * money (as the view's summary does) and counted in a footnote.
 */

export type FinanceDoc = {
  kind: string;
  bina_id: string;
  document_no: string | null;
  party_code: number | null;
  party_name: string | null;
  document_at: string | null;
  due_at: string | null;
  total_amount: number | null;
  open_amount: number | null;
  currency_group: string;
  date_quality: "valid" | "missing" | "suspicious" | string;
  related_work_order_id: number | null;
  related_delivery_no: number | null;
  salesperson: string | null;
  paid_status?: string | null;
  synced_at: string | null;
};

export const AGING_KEYS = ["current", "1-30", "31-60", "61-90", "90+"] as const;
export type AgingKey = (typeof AGING_KEYS)[number];
export const AGING_LABEL: Record<AgingKey, string> = {
  current: "שוטף",
  "1-30": "1–30",
  "31-60": "31–60",
  "61-90": "61–90",
  "90+": "90+",
};

export type StatusFilter = "overdue" | "week";
export const STATUS_LABEL: Record<StatusFilter, string> = { overdue: "באיחור", week: "לפירעון השבוע" };

export type FinanceFilters = {
  status: StatusFilter | null;
  aging: AgingKey | null;
  customer: number | null;
  q: string;
};

const DAY = 86_400_000;

export const toNumber = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
};

const time = (value: string | null | undefined) => {
  if (!value) return null;
  const at = new Date(value).getTime();
  return Number.isFinite(at) ? at : null;
};

/** Mirrors the view's date_quality check (years outside 2000–2035 are suspicious). */
export function isValidDates(doc: FinanceDoc) {
  return doc.date_quality === "valid";
}

export const openAmount = (doc: FinanceDoc) => Math.max(0, toNumber(doc.open_amount) ?? 0);

/** Whole days past due (0 on the due day), null when not past due or not datable. */
export function daysLate(doc: FinanceDoc, now: number = Date.now()): number | null {
  const dueAt = time(doc.due_at);
  if (dueAt === null || !isValidDates(doc) || openAmount(doc) <= 0 || dueAt >= now) return null;
  return Math.max(0, Math.floor((now - dueAt) / DAY));
}

/** Aging bucket of an open, datable document; null when it has no due date or no valid date. */
export function agingOf(doc: FinanceDoc, now: number = Date.now()): AgingKey | null {
  const dueAt = time(doc.due_at);
  if (dueAt === null || !isValidDates(doc) || openAmount(doc) <= 0) return null;
  if (dueAt >= now) return "current";
  if (dueAt >= now - 30 * DAY) return "1-30";
  if (dueAt >= now - 60 * DAY) return "31-60";
  if (dueAt >= now - 90 * DAY) return "61-90";
  return "90+";
}

export const isOverdue = (doc: FinanceDoc, now: number = Date.now()) => {
  const bucket = agingOf(doc, now);
  return bucket !== null && bucket !== "current";
};

export function isDueThisWeek(doc: FinanceDoc, now: number = Date.now()) {
  const dueAt = time(doc.due_at);
  return dueAt !== null && isValidDates(doc) && openAmount(doc) > 0 && dueAt >= now && dueAt <= now + 7 * DAY;
}

/** The rows that carry money on this screen: open, ILS, valid dates (as the finance summary view counts them). */
export function inMoney(doc: FinanceDoc) {
  return openAmount(doc) > 0 && isValidDates(doc) && (doc.currency_group || "ILS") === "ILS";
}

const normalize = (text: string) => text.replace(/["'״׳]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

export function matchesSearch(doc: FinanceDoc, q: string) {
  const needle = normalize(q);
  if (!needle) return true;
  const hay = [doc.party_name, doc.document_no, doc.related_work_order_id, doc.party_code, doc.salesperson, doc.related_delivery_no]
    .filter((value) => value !== null && value !== undefined && value !== "")
    .map((value) => normalize(String(value)))
    .join(" ");
  return needle.split(" ").every((part) => hay.includes(part));
}

/** Rows after the URL filters (status, aging bucket, customer, search). */
export function applyFilters(docs: FinanceDoc[], filters: FinanceFilters, now: number = Date.now()) {
  return docs.filter((doc) => {
    if (filters.customer !== null && doc.party_code !== filters.customer) return false;
    // Money filters list exactly the rows their figure sums (ILS only, R7).
    if ((filters.status || filters.aging) && !inMoney(doc)) return false;
    if (filters.status === "overdue" && !isOverdue(doc, now)) return false;
    if (filters.status === "week" && !isDueThisWeek(doc, now)) return false;
    if (filters.aging && agingOf(doc, now) !== filters.aging) return false;
    return matchesSearch(doc, filters.q);
  });
}

export type Figures = {
  total: number;
  overdue: number;
  overdueCount: number;
  week: number;
  weekCount: number;
  docCount: number;
  customerCount: number;
  aging: Record<AgingKey, number>;
  /** Open amount of documents without a due date (in the total, outside the buckets). */
  undated: number;
  undatedCount: number;
  /** Documents left out of the money: suspicious or missing dates. */
  badDateCount: number;
  /** Documents in another currency (kept out of the ₪ sums, R7). */
  otherCurrencyCount: number;
};

export function computeFigures(docs: FinanceDoc[], now: number = Date.now()): Figures {
  const aging = Object.fromEntries(AGING_KEYS.map((key) => [key, 0])) as Record<AgingKey, number>;
  const out: Figures = { total: 0, overdue: 0, overdueCount: 0, week: 0, weekCount: 0, docCount: 0, customerCount: 0, aging, undated: 0, undatedCount: 0, badDateCount: 0, otherCurrencyCount: 0 };
  const customers = new Set<string>();
  for (const doc of docs) {
    if (openAmount(doc) <= 0) continue;
    if (!isValidDates(doc)) {
      out.badDateCount += 1;
      continue;
    }
    if ((doc.currency_group || "ILS") !== "ILS") {
      out.otherCurrencyCount += 1;
      continue;
    }
    const amount = openAmount(doc);
    out.total += amount;
    out.docCount += 1;
    customers.add(customerKey(doc));
    const bucket = agingOf(doc, now);
    if (bucket) aging[bucket] += amount;
    else {
      out.undated += amount;
      out.undatedCount += 1;
    }
    if (bucket && bucket !== "current") {
      out.overdue += amount;
      out.overdueCount += 1;
    }
    if (isDueThisWeek(doc, now)) {
      out.week += amount;
      out.weekCount += 1;
    }
  }
  out.customerCount = customers.size;
  return out;
}

export const customerKey = (doc: Pick<FinanceDoc, "party_code" | "party_name">) =>
  doc.party_code !== null && doc.party_code !== undefined ? `c:${doc.party_code}` : `n:${doc.party_name ?? ""}`;

export type CustomerAging = {
  key: string;
  code: number | null;
  name: string;
  buckets: Record<AgingKey, number>;
  /** All open money of the customer (buckets + undated). */
  total: number;
  overdue: number;
  maxDaysLate: number | null;
  lastDocAt: string | null;
  docCount: number;
};

/** The Hashavshevet-style aging table: one row per customer, ILS money only. */
export function agingByCustomer(docs: FinanceDoc[], now: number = Date.now()): CustomerAging[] {
  const map = new Map<string, CustomerAging>();
  for (const doc of docs) {
    if (!inMoney(doc)) continue;
    const key = customerKey(doc);
    let row = map.get(key);
    if (!row) {
      row = {
        key,
        code: doc.party_code ?? null,
        name: doc.party_name?.trim() || "לקוח ללא שם",
        buckets: Object.fromEntries(AGING_KEYS.map((bucket) => [bucket, 0])) as Record<AgingKey, number>,
        total: 0,
        overdue: 0,
        maxDaysLate: null,
        lastDocAt: null,
        docCount: 0,
      };
      map.set(key, row);
    }
    const amount = openAmount(doc);
    const bucket = agingOf(doc, now);
    if (bucket) row.buckets[bucket] += amount;
    if (bucket && bucket !== "current") row.overdue += amount;
    row.total += amount;
    row.docCount += 1;
    const late = daysLate(doc, now);
    if (late !== null && (row.maxDaysLate === null || late > row.maxDaysLate)) row.maxDaysLate = late;
    if (doc.document_at && (!row.lastDocAt || doc.document_at > row.lastDocAt)) row.lastDocAt = doc.document_at;
  }
  return Array.from(map.values());
}

export type SortDir = "asc" | "desc";

const compareValues = (a: number | string | null, b: number | string | null, dir: SortDir) => {
  // Unknowns always sort last.
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const result = typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), "he");
  return dir === "asc" ? result : -result;
};

export const CUSTOMER_SORTS = ["name", ...AGING_KEYS, "total", "maxDaysLate", "lastDocAt"] as const;
export type CustomerSort = (typeof CUSTOMER_SORTS)[number];

export function sortCustomers(rows: CustomerAging[], key: CustomerSort, dir: SortDir) {
  const value = (row: CustomerAging): number | string | null => {
    if (key === "name") return row.name;
    if (key === "total") return row.total;
    if (key === "maxDaysLate") return row.maxDaysLate;
    if (key === "lastDocAt") return row.lastDocAt;
    return row.buckets[key];
  };
  return [...rows].sort((a, b) => compareValues(value(a), value(b), dir) || b.total - a.total);
}

export const DOC_SORTS = ["party", "document_no", "document_at", "due_at", "daysLate", "amount", "pka"] as const;
export type DocSort = (typeof DOC_SORTS)[number];

export function sortDocs(rows: FinanceDoc[], key: DocSort, dir: SortDir, now: number = Date.now()) {
  const value = (doc: FinanceDoc): number | string | null => {
    switch (key) {
      case "party": return doc.party_name ?? null;
      case "document_no": return toNumber(doc.document_no) ?? doc.document_no ?? null;
      case "document_at": return time(doc.document_at);
      case "due_at": return time(doc.due_at);
      case "daysLate": return daysLate(doc, now);
      case "amount": return toNumber(doc.open_amount);
      case "pka": return doc.related_work_order_id ?? null;
    }
  };
  return [...rows].sort((a, b) => compareValues(value(a), value(b), dir) || openAmount(b) - openAmount(a));
}

/** Days late are red past 30 (status words: "באיחור N ימ׳ (red > 30)"), amber below. */
export function lateTone(days: number | null): "late" | "due" | "neutral" {
  if (days === null) return "neutral";
  return days > 30 ? "late" : "due";
}

export function latestSync(docs: FinanceDoc[]) {
  let latest: string | null = null;
  for (const doc of docs) if (doc.synced_at && (!latest || doc.synced_at > latest)) latest = doc.synced_at;
  return latest;
}

/** Same document can come back twice across offset pages; keep the first. */
export function dedupe(docs: FinanceDoc[]) {
  const seen = new Set<string>();
  return docs.filter((doc) => {
    const key = `${doc.kind}:${doc.bina_id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function parseFilters(params: URLSearchParams): FinanceFilters {
  const status = params.get("status");
  const aging = params.get("aging");
  const customer = toNumber(params.get("customer"));
  return {
    status: status === "overdue" || status === "week" ? status : null,
    aging: (AGING_KEYS as readonly string[]).includes(aging ?? "") ? (aging as AgingKey) : null,
    customer: customer === null ? null : Math.trunc(customer),
    q: (params.get("q") ?? "").trim(),
  };
}
