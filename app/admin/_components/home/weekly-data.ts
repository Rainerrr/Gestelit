/**
 * השבוע (admin spec §5.3 / §6.8): week arithmetic and the figures behind the weekly review. Pure, unit-tested.
 * A week runs Sunday → Saturday (Israel). The current week is partial, so it is compared with the same number of
 * days of the previous week ("מול שבוע שעבר עד יום ה׳"), never with a full week.
 */

import type { WeeklyOrder, WeeklyPurchase, WeeklySnapshot } from "@/lib/bina/weekly";
import { addIsraelDays, israelDayOf } from "./today-data";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Sunday of the Israel week that contains `day`. */
export const weekStartOf = (day: string) => {
  const at = new Date(`${day}T12:00:00Z`);
  return addIsraelDays(day, -at.getUTCDay());
};

/** A valid Sunday from the URL, else the current week. */
export const parseWeekParam = (value: string | null | undefined, today: string) => {
  if (!value || !ISO_DAY.test(value)) return weekStartOf(today);
  const at = new Date(`${value}T12:00:00Z`);
  if (Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== value) return weekStartOf(today);
  const start = weekStartOf(value);
  return start > weekStartOf(today) ? weekStartOf(today) : start;
};

/** Days of the week that have started (1–7): partial for the current week, 7 for past weeks. */
export const elapsedDays = (start: string, today: string) => {
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
  return Math.max(1, Math.min(7, days));
};

/** Week number (ISO week of the Monday of this Sunday-first week). */
export const weekNumber = (start: string) => {
  const monday = new Date(`${addIsraelDays(start, 1)}T00:00:00Z`);
  const thursday = new Date(monday);
  thursday.setUTCDate(monday.getUTCDate() + 3);
  const yearStart = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 1));
  return Math.ceil(((thursday.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
};

export type WeekFigures = { orders: number; customers: number; purchases: number; suppliers: number };

const within = <T extends { received?: string; date?: string }>(rows: T[], start: string, days: number, field: "received" | "date") => {
  const end = addIsraelDays(start, days);
  return rows.filter((row) => {
    const day = row[field];
    return typeof day === "string" && day >= start && day < end;
  });
};

/** The figures of the first `days` days of a snapshot's week. */
export function weekFigures(snapshot: Pick<WeeklySnapshot, "start" | "orders" | "purchases">, days: number): WeekFigures {
  const orders = within<WeeklyOrder>(snapshot.orders, snapshot.start, days, "received");
  const purchases = within<WeeklyPurchase>(snapshot.purchases, snapshot.start, days, "date");
  return {
    orders: orders.length,
    customers: new Set(orders.map((order) => order.customer.trim()).filter(Boolean)).size,
    purchases: purchases.length,
    suppliers: new Set(purchases.map((purchase) => purchase.supplier.trim()).filter(Boolean)).size,
  };
}

/** Percent change; null when there is no base (the cell then shows the absolute difference). */
export const pctChange = (current: number, previous: number) => (previous > 0 ? Math.round(((current - previous) / previous) * 100) : null);

/** BINA statuses that mean the order needs no release or preparation ("נשלח", "בוטל"/"מבוטלת", "הושלם", "סגור"). */
export const isClosedStatus = (status: string | null | undefined) => /(נשלח|בוטל|מבוטל|הושלם|סגור|shipped|sent|complete|cancel)/i.test(status ?? "");

type DueInput = Pick<WeeklyOrder, "due"> & { status?: string | null };

/**
 * Delivery state of an incoming order: "late" when its delivery date has passed, "soon" when it falls within the next
 * 7 days (today included), else null. Closed orders (shipped, cancelled, done) are neither: nothing to prepare.
 */
export const dueState = (order: DueInput, today: string): "late" | "soon" | null => {
  if (!order.due || isClosedStatus(order.status)) return null;
  if (order.due < today) return "late";
  return order.due <= addIsraelDays(today, 7) ? "soon" : null;
};

/** Open incoming orders due within the next 7 days: what to prepare. Past-due orders are late, not "soon". */
export const isDueSoon = (order: DueInput, today: string) => dueState(order, today) === "soon";

/** Open incoming orders whose delivery date has already passed. */
export const isPastDue = (order: DueInput, today: string) => dueState(order, today) === "late";

export type WeeklyFilter = "all" | "late" | "due_soon" | "not_released" | "released" | "invoiced";
export const parseWeeklyFilter = (value: string | null | undefined): WeeklyFilter => (value === "late" || value === "due_soon" || value === "not_released" || value === "released" || value === "invoiced" ? value : "all");

/** Jobs released to the floor (created in Gestelit) in the first `days` days of the week starting `start`. */
export const releasesInWeek = (releasedAt: Iterable<string | null | undefined>, start: string, days: number) => {
  const end = addIsraelDays(start, days);
  let count = 0;
  for (const at of releasedAt) {
    const day = israelDayOf(at);
    if (day && day >= start && day < end) count += 1;
  }
  return count;
};

/** The busiest intake day of the week ("ג׳", 5), for the nudge. */
export const peakDay = (daily: WeeklySnapshot["daily"]) =>
  daily.reduce<{ date: string; orders: number } | null>((best, day) => (day.orders > (best?.orders ?? 0) ? day : best), null);

/* ---------- Floor output per station (finished shifts in the week) ---------- */

export type SessionLite = {
  id: string;
  stationName?: string | null;
  jobNumber?: string | null;
  totalGood?: number | null;
  totalScrap?: number | null;
  stoppageTimeSeconds?: number | null;
};

export type StationWeek = { station: string; shifts: number; jobs: number; good: number; scrap: number; scrapPct: number | null; downtimeMin: number };

export function stationsFromSessions(sessions: SessionLite[]): StationWeek[] {
  const map = new Map<string, { shifts: number; jobs: Set<string>; good: number; scrap: number; stoppage: number }>();
  for (const session of sessions) {
    const name = session.stationName?.trim() || "תחנה לא מצוינת";
    const entry = map.get(name) ?? { shifts: 0, jobs: new Set<string>(), good: 0, scrap: 0, stoppage: 0 };
    entry.shifts += 1;
    if (session.jobNumber) entry.jobs.add(session.jobNumber);
    entry.good += session.totalGood ?? 0;
    entry.scrap += session.totalScrap ?? 0;
    entry.stoppage += session.stoppageTimeSeconds ?? 0;
    map.set(name, entry);
  }
  return [...map.entries()]
    .map(([station, entry]) => ({
      station,
      shifts: entry.shifts,
      jobs: entry.jobs.size,
      good: entry.good,
      scrap: entry.scrap,
      scrapPct: entry.good + entry.scrap > 0 ? (entry.scrap / (entry.good + entry.scrap)) * 100 : null,
      downtimeMin: Math.round(entry.stoppage / 60),
    }))
    .sort((a, b) => b.good - a.good || b.shifts - a.shifts || a.station.localeCompare(b.station, "he"));
}

/* ---------- Customer invoices issued in the week (§5.3 "invoiced ₪ ▼%") ---------- */

export type InvoiceLite = {
  document_at: string | null;
  total_amount: number | string | null;
  currency_group?: string | null;
  date_quality?: string | null;
  /** For the "חשבוניות ללקוח" list (?show=invoiced). */
  bina_id?: string | null;
  document_no?: string | number | null;
  party_name?: string | null;
  related_work_order_id?: string | number | null;
  paid_status?: string | null;
};

/** The invoices `invoicedInWeek` counts, newest first: the figure "חשבוניות ללקוח" opens exactly these rows. */
export function invoicesInWeek(docs: InvoiceLite[], start: string, days: number): InvoiceLite[] {
  const end = addIsraelDays(start, days);
  return docs
    .filter((doc) => {
      if ((doc.currency_group || "ILS") !== "ILS" || (doc.date_quality && doc.date_quality !== "valid")) return false;
      const day = israelDayOf(doc.document_at);
      return Boolean(day && day >= start && day < end && Number.isFinite(Number(doc.total_amount)));
    })
    .sort((a, b) => String(b.document_at ?? "").localeCompare(String(a.document_at ?? "")));
}

/**
 * ₪ invoiced to customers in the first `days` days of the week starting `start` (Israel days, by document date).
 * Shekel invoices with a trustworthy date only, like חשבוניות פתוחות; other currencies and suspicious dates are left out.
 */
export function invoicedInWeek(docs: InvoiceLite[], start: string, days: number): { amount: number; count: number } {
  const end = addIsraelDays(start, days);
  let amount = 0;
  let count = 0;
  for (const doc of docs) {
    if ((doc.currency_group || "ILS") !== "ILS" || (doc.date_quality && doc.date_quality !== "valid")) continue;
    const day = israelDayOf(doc.document_at);
    if (!day || day < start || day >= end) continue;
    const value = Number(doc.total_amount);
    if (!Number.isFinite(value)) continue;
    amount += value;
    count += 1;
  }
  return { amount: Math.round(amount), count };
}
