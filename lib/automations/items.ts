import type { PortalRole } from "@/lib/auth/portal-policy";
import {
  defaultContent,
  type Content,
  type SectionKey,
  type TopicKey,
} from "./content";

// Stable identifiers shared with get_daily_briefing. The model chooses identifiers only.
export const catalog = {
  overdueCallbacks: ["sales", "tasks", "לקוחות שלי לחזרה באיחור"],
  todayCallbacks: ["sales", "tasks", "לקוחות שלי לחזרה היום"],
  salesCount: ["sales", "metrics", "מספר דיווחי מכירות אתמול"],
  meetings: ["sales", "metrics", "מספר פגישות אתמול"],
  calls: ["sales", "metrics", "מספר שיחות אתמול"],
  interactions: [
    "sales",
    "highlights",
    "דיווחי מכירות אחרונים מאתמול ושמות לקוחות",
  ],
  lateJobs: ["production", "tasks", "עבודות ייצור באיחור"],
  todayJobs: ["production", "tasks", "עבודות ייצור להיום"],
  jobsCount: ["production", "metrics", "מספר עבודות עם דיווח ייצור אתמול"],
  goodUnits: ["production", "metrics", "יחידות תקינות שדווחו אתמול בתחנות"],
  jobDetails: [
    "production",
    "highlights",
    "עבודות בולטות מאתמול וכמויות תקינות",
  ],
  invoiceGaps: ["purchasing", "tasks", "חשבוניות רכש מאתמול עם נתונים חסרים"],
  invoiceCount: ["purchasing", "metrics", "מספר חשבוניות רכש מאתמול"],
  invoiceDetails: ["purchasing", "highlights", "חשבוניות רכש וספקים מאתמול"],
} as const satisfies Record<string, readonly [TopicKey, SectionKey, string]>;
export type Item = keyof typeof catalog;
export const itemKeys = Object.keys(catalog) as Item[];
export function itemsFor(content: Content) {
  return itemKeys.filter(
    (id) =>
      content.topics.includes(catalog[id][0]) &&
      content.sections.includes(catalog[id][1]),
  );
}
export function allowedItems(role: PortalRole) {
  return itemsFor(defaultContent(role));
}
export function contentFor(items: Item[]): Content {
  return {
    topics: [...new Set(items.map((id) => catalog[id][0]))],
    sections: [...new Set(items.map((id) => catalog[id][1]))],
  };
}
export type ReportPlan = { items: Item[]; time: string; enabled: boolean };

// Leave ordinary analytics questions and sales activity entry in the normal chat.
export function isReportRequest(input: string) {
  const text = input
    .trim()
    .toLowerCase()
    .replace(/[״"]/g, "")
    .replace(/מדי (בוקר|יום|ערב)/g, "כל $1");
  const daily =
    /כל (?:יום|בוקר|ערב)|יומי|daily|every (?:morning|day|evening)/.test(text);
  const report =
    /דוח|דו׳ח|דח (?:ה?יומי|במייל)|סיכום|דיוור|מייל|\b(report|digest|briefing|email|summary)\b/.test(
      text,
    );
  const edit =
    /תוסיף|הוסף|להוסיף|תוריד|הסר|תסיר|ללא|בלי|רק |לשנות|תשנה|עדכ[ןנ]|תעדכן|תכלול|שיכלול|שיכיל|שיופיע|תגדיר|הגדר|אוטומטי|תשלח|שלח|לקבל|לשלוח|תכין|אני רוצה|במייל|\b(add|include|only|remove|exclude|without|change|update|want|send|schedule|configure|set up|customize|create|prepare|show me|email me)\b/.test(
      text,
    );
  const recurring = /every (?:morning|day|evening)|כל (?:יום|בוקר|ערב)/.test(
    text,
  );
  const explicit = /דוח|דח יומי|מייל|\b(?:report|digest|briefing|email)\b/.test(
    text,
  );
  return (
    (daily &&
      (report ||
        edit ||
        (recurring && /[0-9]|אתמול|yesterday|דחוף/.test(text)))) ||
    (explicit && edit)
  );
}
