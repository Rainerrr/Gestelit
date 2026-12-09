import { dateTime, daysFromToday, freshness, int, time, type DisplayTone } from "@/lib/format/display";

/**
 * סנכרון BINA (admin spec §5.17): pure model. Turns GET /api/admin/bina/sync-status into one business-language
 * status sentence, a "what is not synced" list, and the technical rows (raw BINA table names stay in the
 * collapsed technical section only).
 */

export type SyncTable = {
  source_table: string;
  storage_table?: string;
  row_count: number;
  last_row_synced_at: string | null;
  age_seconds?: number | null;
  freshness_status: string;
  domain?: string | null;
  trust_note?: string | null;
  coverage_note?: string | null;
  sync_scope?: string | null;
};

export type SyncLog = {
  id: string;
  synced_at: string | null;
  created_at: string | null;
  results: Record<string, { upserted?: number; error?: string } | null> | null;
};

export type DataQualityIssue = {
  domain: string;
  source_name: string;
  issue_type: string;
  issue_label_he: string;
  affected_count: number;
  latest_synced_at: string | null;
  severity: "low" | "medium" | "high" | string;
};

export type SyncPayload = {
  tables?: SyncTable[];
  coverage?: SyncTable[];
  dataQuality?: DataQualityIssue[];
  logs?: SyncLog[];
  summary?: { latest?: string | null; staleCount?: number; emptyCount?: number; healthy?: boolean };
};

/** BINA source table → what the business calls it. */
export const SOURCE_LABELS: Record<string, string> = {
  DFHazmRashi: "פק״עות",
  DFHazmMontage: "שלבי עבודה: מונטאז׳",
  DFHazmNigrar: "שלבי עבודה בפק״ע",
  DFHazmGimur: "שלבי עבודה: גימור",
  DFHazmGrafika: "שלבי עבודה: גרפיקה",
  DFHazmKirkia: "שלבי עבודה: קדם דפוס",
  DFHazmKedam: "שלבי עבודה: הכנה",
  DFHazmGlyonot: "גיליונות בפק״ע",
  DFShelita: "בקרת ייצור",
  BakashaNigrar: "בקשות רכש",
  TovinRashi: "קבלות טובין",
  TovinNigrar: "שורות קבלות טובין",
  DFMlay: "מלאי",
  TnuotMlay: "תנועות מלאי",
  HeshSapakRashi: "חשבוניות ספקים",
  HeshSapakNigrar: "שורות חשבוניות ספקים",
  TMSapakNigrar: "ספקי משנה",
  Hovot: "חובות ויתרות",
  HeshbonitRashi: "חשבוניות לקוחות",
  HeshbonitNigrar: "שורות חשבוניות לקוחות",
  MishloahRashi: "משלוחים",
  MishloahNigrar: "שורות משלוחים",
  Mismahim: "מסמכים",
  SqlLogins: "כניסות למערכת BINA",
};

export const DOMAIN_LABELS: Record<string, string> = {
  production: "ייצור",
  purchasing: "רכש",
  inventory: "מלאי",
  finance: "כספים",
  sales_finance: "מכירות וחשבוניות",
  suppliers: "ספקים",
  deliveries: "משלוחים",
  documents: "מסמכים",
  ops: "תפעול",
};

/** "20:52" today, "8.12.2026 20:52" before. */
export const when = (at: string | null | undefined, now: Date = new Date()) => (at ? (daysFromToday(at, now) === 0 ? time(at) : dateTime(at)) : "—");

export const labelFor = (sourceTable: string) => SOURCE_LABELS[sourceTable] ?? sourceTable;

/** Exceptions only (R4): nothing for a fresh table. */
export function tableState(table: Pick<SyncTable, "freshness_status">): { text: string; tone: DisplayTone } | null {
  switch (table.freshness_status) {
    case "stale": return { text: "מאחר", tone: "due" };
    case "empty": return { text: "אין נתונים", tone: "late" };
    case "blocked": return { text: "נכשל", tone: "late" };
    default: return null;
  }
}

/** Distinct business labels, in first-seen order, joined for a sentence ("משלוחים, מלאי ועוד 2"). */
export function labelList(sources: string[], max = 3) {
  const labels = Array.from(new Set(sources.map(labelFor)));
  if (labels.length <= max) return labels.join(", ");
  return `${labels.slice(0, max).join(", ")} ועוד ${int(labels.length - max)}`;
}

export const runAt = (log: SyncLog | undefined | null) => log?.synced_at ?? log?.created_at ?? null;

export function runFailures(log: SyncLog | undefined | null) {
  return Object.entries(log?.results ?? {}).filter(([, result]) => Boolean(result?.error)).map(([table, result]) => ({ table, error: String(result?.error ?? "") }));
}

export function runRows(log: SyncLog | undefined | null) {
  return Object.values(log?.results ?? {}).reduce((sum, result) => sum + Number(result?.upserted ?? 0), 0);
}

export type StatusLine = { text: string; tone: DisplayTone };

/**
 * The one business-language status sentence plus at most two follow-up lines (failures in the last run, tables
 * that stopped updating). "Lior" is Gestelit's IT contact who looks after the BINA PC.
 */
export function syncStatus(payload: SyncPayload, now: Date = new Date()): { headline: StatusLine; details: StatusLine[] } {
  const tables = payload.tables ?? [];
  const latest = payload.summary?.latest ?? null;
  const details: StatusLine[] = [];

  let headline: StatusLine;
  if (!latest) {
    headline = { text: "BINA עוד לא שלח נתונים. לבדוק מול ליאור (IT) שהמחשב של BINA דולק ומחובר.", tone: "late" };
  } else {
    const fresh = freshness(latest, now);
    const hours = fresh.minutes === null ? 0 : Math.floor(fresh.minutes / 60);
    headline = fresh.tone === "neutral"
      ? { text: `BINA עודכן ב-${when(latest, now)} · בזמן`, tone: "neutral" }
      : { text: `BINA מאחר ${int(hours)} שע׳ (עדכון אחרון ${when(latest, now)}) · לבדוק מול ליאור (IT) שהמחשב של BINA דולק ומחובר.`, tone: fresh.tone };
  }

  const lastRun = (payload.logs ?? [])[0];
  const failures = runFailures(lastRun);
  if (failures.length) {
    details.push({ text: `בריצה האחרונה (${when(runAt(lastRun), now)}) ${int(failures.length)} נתונים לא נקלטו: ${labelList(failures.map((failure) => failure.table))}.`, tone: "late" });
  }

  const stale = tables.filter((table) => table.freshness_status === "stale").map((table) => table.source_table);
  if (latest && stale.length && headline.tone === "neutral") {
    details.push({ text: `לא התעדכנו יותר מ-6 שעות: ${labelList(stale)}.`, tone: "due" });
  }

  return { headline, details };
}

/** Context line: "ריצה אחרונה 20:16 · בזמן (כל שעה)". BINA pushes hourly; late after two hours. */
export function contextLine(payload: SyncPayload, now: Date = new Date()) {
  const at = runAt((payload.logs ?? [])[0]) ?? payload.summary?.latest ?? null;
  if (!at) return { text: "עוד לא התקבלה ריצה מ-BINA (אמור לעדכן כל שעה)", tone: "late" as DisplayTone };
  const fresh = freshness(at, now);
  return {
    text: `ריצה אחרונה ${when(at, now)} · ${fresh.tone === "neutral" ? "בזמן" : "מאחר"} (כל שעה)`,
    tone: fresh.tone,
  };
}

export type NotSyncedItem = { key: string; what: string; meaning: string; href?: string; hrefLabel?: string };

/** Known gaps, in the business's words (spec §5.17), then the tables BINA has never sent. */
export const KNOWN_GAPS: NotSyncedItem[] = [
  { key: "receipts", what: "קבלות מחשבשבת", meaning: "חוב הלקוחות הוא הערכה לפי סימון \"שולם\" בבינה, ועלול להיות גבוה מהמציאות.", href: "/purchasing/finance", hrefLabel: "חשבוניות פתוחות" },
  { key: "payables", what: "תשלומים לספקים", meaning: "יתרות לספקים לא מוצגות, כי אין מקור אמין לתשלומים." },
  { key: "orders", what: "הזמנות רכש", meaning: "אין תאריך הזמנה וכמויות שהוזמנו; הרכש מוצג לפי חשבוניות ספקים.", href: "/purchasing", hrefLabel: "רכש" },
  { key: "quotes", what: "הצעות מחיר", meaning: "עוד לא מסונכרנות; אנשי המכירות רושמים הצעות ידנית." },
];

export function notSynced(payload: SyncPayload): NotSyncedItem[] {
  const tables = payload.tables ?? [];
  const missing = tables
    .filter((table) => table.freshness_status === "empty" || table.freshness_status === "blocked")
    .map((table) => ({
      key: `table:${table.source_table}`,
      what: labelFor(table.source_table),
      meaning: table.freshness_status === "blocked" ? "BINA שולח את הנתון אבל הקליטה נכשלת; הנתון לא מתעדכן." : "BINA לא שלח את הנתון הזה; הוא לא מוצג במערכת.",
    }));
  return [...KNOWN_GAPS, ...missing];
}

/** Technical rows: coverage when the API has it (domain + note), else the table list. */
export function techRows(payload: SyncPayload): SyncTable[] {
  const rows = payload.coverage?.length ? payload.coverage : payload.tables ?? [];
  const order = (table: SyncTable) => (table.freshness_status === "blocked" ? 0 : table.freshness_status === "empty" ? 1 : table.freshness_status === "stale" ? 2 : 3);
  return [...rows].sort((a, b) => order(a) - order(b) || labelFor(a.source_table).localeCompare(labelFor(b.source_table), "he"));
}
