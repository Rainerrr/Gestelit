/**
 * The header nudge line (admin spec §4.4): at most one muted sentence per screen, shown only past a threshold,
 * built from the same ScreenContext counts as the chips. Never an LLM call; one tap runs the question.
 * Dismissable per screen per day (per viewer, browser storage with try/catch). Client-safe.
 *
 * Usage in a page:
 *   const nudge = nudgeForScreen("jobs", { role, counts: { late: 3, stuck: 1 } });
 *   <PageHeader nudge={nudge && !isNudgeDismissed(nudge, userId) ? <AskChip variant="nudge" label={nudge.text} prompt={nudge.prompt} requires={nudge.requires} /> : null} />
 */

import type { NavKey } from "@/lib/nav/app-nav";
import { canUseAiTool, type PortalRole } from "@/lib/auth/portal-policy";

export type ScreenNudge = {
  /** "{screen}:{id}", the dismissal key. */
  id: string;
  /** The muted line, without the ✦ glyph and with a trailing "›". */
  text: string;
  /** Sent to the model when tapped; the thread shows `label`. */
  prompt: string;
  label: string;
  requires: string;
};

type NudgeContext = { role: PortalRole; counts: Record<string, number>; filters?: Record<string, string> };
type NudgeDef = {
  requires: string;
  roles?: PortalRole[];
  /** Shown only when this returns a sentence (the threshold is inside). */
  build: (counts: Record<string, number>, filters: Record<string, string>) => { text: string; prompt: string; label: string } | null;
};

const n = (value: number) => new Intl.NumberFormat("he-IL").format(value);
const money = (value: number) => `${new Intl.NumberFormat("he-IL", { maximumFractionDigits: 0 }).format(value)} ₪`;

const NUDGES: Partial<Record<NavKey, NudgeDef>> = {
  today: {
    requires: "get_production_table",
    build: (c) => (c.late > 0 ? {
      text: `${n(c.late)} עבודות באיחור${c.noShift > 0 ? `, ${n(c.noShift)} בלי משמרת` : ""}. להציג למה? ›`,
      label: `${n(c.late)} עבודות באיחור: למה`,
      prompt: "טבלה של העבודות באיחור: לכל אחת התחנה הנוכחית, התחנה הבאה, תקינות מול יעד, ולמה היא תקועה.",
    } : null),
  },
  weekly: {
    requires: "get_bina_weekly_snapshot",
    build: (c, f) => (c.incoming > 0 ? {
      text: `${n(c.incoming)} עבודות נכנסו השבוע${c.peakDayCount > 0 && f.peakDay ? `, ${n(c.peakDayCount)} ב-${f.peakDay.slice(0, 20)}` : ""}. מה להכין? ›`,
      label: "מה נכנס השבוע ומה להכין",
      prompt: "אילו עבודות נכנסו מ-BINA השבוע, ומה צריך להכין להן (קבצים, חומרים, תחנות)? טבלה.",
    } : null),
  },
  jobs: {
    requires: "get_production_table",
    build: (c) => (c.late > 0 ? {
      text: `${n(c.late)} באיחור${c.stuck > 0 ? `, ${n(c.stuck)} תקועות באותה תחנה יותר מיום` : ""} ›`,
      label: "איפה עומדת כל עבודה באיחור",
      prompt: "טבלה של העבודות באיחור: תחנה נוכחית, מיקום במסלול, התחנה הבאה, תקינות מול יעד ותקלה פתוחה אם יש.",
    } : null),
  },
  release: {
    requires: "get_new_bina_job_candidates",
    build: (c) => (c.ready > 0 || c.blocked > 0 ? {
      text: `${n(c.ready ?? 0)} פק״עות מוכנות לשחרור${c.blocked > 0 ? `, ${n(c.blocked)} חסרות הגדרה` : ""} ›`,
      label: "מה מוכן לשחרור היום",
      prompt: "אילו פק״עות חדשות מ-BINA מוכנות לשחרור לרצפה היום, ומה חוסם את השאר? טבלה.",
    } : null),
  },
  reports: {
    requires: "get_production_table",
    build: (c) => (c.repeat > 0 ? {
      text: `${n(c.repeat)} תקלות חזרו השבוע באותה תחנה ›`,
      label: "תקלות שחזרו השבוע",
      prompt: "טבלה של התקלות מהשבוע האחרון, ואילו חזרו באותה תחנה יותר מפעם אחת.",
    } : null),
  },
  purchasing: {
    requires: "build_purchase_table",
    build: (c) => (c.missingUnit > 0 ? {
      text: `${c.missingUnit === 1 ? "שורה אחת" : `${n(c.missingUnit)} שורות`} בלי יחידה · לייצא לבדיקה ›`,
      label: "שורות רכש בלי יחידה לאקסל",
      prompt: "טבלה של שורות הרכש מתחילת השנה שאין להן יחידה, עם ספק, פריט, כמות וסכום, לאקסל לבדיקה.",
    } : null),
  },
  suppliers: {
    requires: "get_procurement_analysis",
    build: (c) => (c.unclassified > 0 ? {
      text: `${c.unclassified === 1 ? "ספק אחד" : `${n(c.unclassified)} ספקים`} בלי סיווג ›`,
      label: "ספקים בלי סיווג",
      prompt: "אילו ספקים עדיין לא מסווגים (חומר גלם, קבלן משנה, שילוח), ומה ההוצאה אצל כל אחד השנה? טבלה.",
    } : null),
  },
  finance: {
    requires: "get_open_debts",
    build: (c) => (c.overdue > 0 ? {
      text: `${n(c.overdue)} חשבוניות עברו פירעון${c.overdueSum > 0 ? ` · ${money(c.overdueSum)}` : ""} · רשימה לגבייה באקסל ›`,
      label: "רשימה לגבייה לפי לקוח (הערכה)",
      prompt: "רשימה לגבייה: חשבוניות לקוח פתוחות שעברו פירעון, לפי לקוח, עם ימי איחור ויתרה. טבלה לאקסל.",
    } : null),
  },
  attendance: {
    requires: "get_labour_table",
    roles: ["admin"],
    build: (c) => (c.flagged > 0 ? {
      text: `${n(c.flagged)} משמרות לבדיקה מאתמול ›`,
      label: "משמרות לבדיקה",
      prompt: "טבלה של ימי העבודה מאתמול שסומנו לבדיקה, חסרה בהם יציאה או שעברו 12 שעות.",
    } : null),
  },
};

/** The nudge for a screen, or null below its threshold, outside the role, or without the tool (A6). */
export function nudgeForScreen(screen: NavKey | null, context: NudgeContext): ScreenNudge | null {
  if (!screen) return null;
  const def = NUDGES[screen];
  if (!def || (def.roles && !def.roles.includes(context.role)) || !canUseAiTool(context.role, def.requires)) return null;
  const built = def.build(context.counts, context.filters ?? {});
  return built ? { id: `${screen}:${def.requires}`, requires: def.requires, ...built } : null;
}

const day = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(now);
const key = (nudge: Pick<ScreenNudge, "id">, viewer: string, now?: Date) => `gestelit:nudge:${viewer}:${nudge.id}:${day(now)}`;

export function isNudgeDismissed(nudge: Pick<ScreenNudge, "id">, viewer: string, now?: Date): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(key(nudge, viewer, now)) === "1";
  } catch {
    return false;
  }
}

export function dismissNudge(nudge: Pick<ScreenNudge, "id">, viewer: string, now?: Date) {
  try {
    window.localStorage.setItem(key(nudge, viewer, now), "1");
  } catch {
    // Storage blocked: the nudge comes back on the next view, which is harmless.
  }
}
