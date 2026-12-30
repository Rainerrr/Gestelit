/**
 * ✦ chips per screen (admin spec §4.4) and stage labels (§4.8). Computed in code from ScreenContext.counts /
 * filters, never by an LLM call (A5). Rules:
 *  - `{n}` comes from counts; a chip whose count is 0 (or missing) is hidden;
 *  - a chip whose `requires` tool is not in the role's tool set is hidden (A6, canUseAiTool), as is one whose
 *    `roles` exclude the viewer;
 *  - at most 3 live chips + 1 export chip ("⤓": `kind: "export"`, the screen's table to Excel);
 *  - no fallback "סכם לי מה כדאי לבדוק במסך הזה": a screen without chips shows only the export chip, when a table exists.
 * Labels carry no glyph (the dock and AskChip add ✦ / ⤓). Prompts are explicit for the model; the thread shows
 * the label (A7). Client-safe: no server imports.
 */

import type { NavKey } from "@/lib/nav/app-nav";
import { canUseAiTool, type PortalRole } from "@/lib/auth/portal-policy";

export type ScreenChip = {
  id: string;
  /** What the chip and the user turn show ("חריגות כספיות · הערכה"), A7. */
  label: string;
  /** What is sent to the model. Empty for export chips. */
  prompt: string;
  /**
   * ask = sends to the model · export = the page's table to Excel (no AI) · digest = a deterministic list the page
   * publishes in ScreenContext.digests[digest], shown in the dock without a model call (§4.4 "מה השתנה מאתמול").
   */
  kind?: "ask" | "export" | "digest";
  /** digest chips: the ScreenContext.digests key. */
  digest?: string;
  /** The tool the answer needs (A6). */
  requires?: string;
  roles?: PortalRole[];
};

export type ScreenChipContext = {
  role: PortalRole;
  counts: Record<string, number>;
  filters: Record<string, string>;
  /** The page search text, when the page has one (e.g. רכש "q"). */
  q?: string | null;
  /**
   * Digest keys the page published with at least one line. Undefined = unknown (the chip shows); the dock and search
   * pass the real list, so a digest chip never shows on a page that has nothing to list.
   */
  digests?: string[];
};

type ChipDef = {
  id: string;
  label: string | ((context: ScreenChipContext) => string | null);
  prompt: string | ((context: ScreenChipContext) => string);
  requires?: string;
  roles?: PortalRole[];
  /** Hidden unless counts[count] > 0; `{n}` in the label is that count. */
  count?: string;
  /** Hidden when counts[hideWhenZero] is exactly 0 (a known-empty list). */
  hideWhenZero?: string;
  /** Only with / without a page search. */
  search?: "with" | "without";
  kind?: "ask" | "export" | "digest";
  digest?: string;
};

const ADMIN: PortalRole[] = ["admin"];

/** The היום board's "מה השתנה מאתמול" list: ScreenContext.digests["sinceYesterday"]. */
export const SINCE_YESTERDAY_DIGEST = "sinceYesterday";

/** "✦ מה מזה דחוף?" after a digest: the list goes to the model as context. */
export function urgentFromDigest(title: string, lines: Array<{ text: string }>): { label: string; prompt: string } {
  return {
    label: "מה מזה דחוף?",
    prompt: `מה מזה דחוף ולמה? אלה השורות של "${title}" כפי שהן במסך:\n${lines.slice(0, 5).map((line) => `- ${line.text}`).join("\n")}\nתשובה קצרה: מה לטפל בו קודם, בשורה אחת לכל דבר.`,
  };
}
const int = (value: number) => new Intl.NumberFormat("he-IL").format(value);
const fill = (text: string, counts: Record<string, number>, key?: string) => (key ? text.replace(/\{n\}/g, int(counts[key] ?? 0)) : text);
/**
 * The page search in a published filter set: `q` / `search`, or a Hebrew label that starts with "חיפוש"
 * (רכש publishes { "חיפוש בפריט": "קרטון" }). Empty when the page has no search.
 */
export function searchFromFilters(filters: Record<string, string> | null | undefined): string {
  if (!filters) return "";
  const direct = filters.q ?? filters.search;
  if (typeof direct === "string" && direct.trim()) return direct.trim();
  for (const [key, value] of Object.entries(filters)) {
    if (key.startsWith("חיפוש") && typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}
const searchText = (context: ScreenChipContext) => (context.q?.trim() || searchFromFilters(context.filters)).slice(0, 60);

const exportChip = (label = "טבלת המסך לאקסל", prompt = "טבלה של הרשומות שבמסך הזה, עם אותם סינונים, לאקסל"): ChipDef => ({ id: "export", label, prompt, kind: "export", hideWhenZero: "rows" });

const REGISTRY: Partial<Record<NavKey, ChipDef[]>> = {
  today: [
    { id: "late-why", count: "late", label: "{n} עבודות באיחור: למה ואיפה תקועות", prompt: "טבלה של העבודות באיחור: לכל אחת התחנה הנוכחית, התחנה הבאה, כמה תקינות מול היעד והדיווח האחרון, ולמה היא תקועה.", requires: "get_production_table" },
    // Deterministic (§4.4): the page's own ≤5 linked lines, no model call. "✦ מה מזה דחוף?" then sends them.
    { id: "since-yesterday", kind: "digest", digest: SINCE_YESTERDAY_DIGEST, label: "מה השתנה מאתמול", prompt: "" },
    { id: "sales-month", label: "מכירות החודש מול חודש שעבר", prompt: "סכום חשבוניות המכירה מתחילת החודש מול אותה תקופה בחודש שעבר (get_sales_period_comparison).", requires: "get_sales_period_comparison" },
    exportChip("תור העבודה לאקסל", "טבלה של כל העבודות הפתוחות (תור העבודה) עם תאריך אספקה, תחנה נוכחית ותקינות מול יעד, לאקסל"),
  ],
  weekly: [
    { id: "week-incoming", label: "מה נכנס השבוע ומה להכין", prompt: "אילו עבודות נכנסו מ-BINA השבוע, ומה צריך להכין להן (חומרים, קבצים)? טבלה אחת של העבודות שנכנסו (get_bina_weekly_snapshot: incomingRows).", requires: "get_bina_weekly_snapshot" },
    { id: "week-vs-last", label: "השבוע מול שבוע שעבר", prompt: "השוואה בין השבוע לשבוע שעבר: עבודות שנכנסו, כמויות ותחנות.", requires: "get_bina_weekly_snapshot" },
    {
      id: "week-stations",
      label: (context) => (context.filters.topStations ? `השוואת תחנות: ${context.filters.topStations.slice(0, 60)}` : null),
      prompt: (context) => `השוואת העומס השבוע בין התחנות ${context.filters.topStations ?? ""}: כמה עבודות לכל תחנה.`,
      requires: "get_bina_weekly_snapshot",
    },
  ],
  jobs: [
    { id: "late-where", count: "late", label: "איפה עומדת כל עבודה באיחור", prompt: "טבלה של העבודות באיחור: לכל אחת התחנה הנוכחית ומיקום במסלול, התחנה הבאה, תקינות מול יעד ותקלה פתוחה אם יש.", requires: "get_production_table" },
    { id: "today-no-shift", count: "todayNoShift", label: "{n} עבודות להיום בלי משמרת", prompt: "אילו עבודות מתוכננות לאספקה היום ואין עליהן משמרת פעילה? טבלה.", requires: "get_production_table" },
    { id: "gross-net", label: "זמן ברוטו מול נטו לפי עבודה החודש", prompt: "טבלה של זמן ברוטו מול זמן נטו (ייצור), הכנה והשבתה לכל עבודה מתחילת החודש, לפי המשמרות (get_production_table view job_time).", requires: "get_production_table" },
    { ...exportChip(), label: "{n} שורות לאקסל", count: "rows" },
  ],
  release: [
    { id: "ready", label: "מה מוכן לשחרור היום", prompt: "אילו פק״עות חדשות מ-BINA מוכנות לשחרור לרצפה היום? טבלה עם לקוח, תיאור, תאריך קבלה ותאריך אספקה.", requires: "get_new_bina_job_candidates" },
    { id: "blocked", count: "blocked", label: "מה חוסם את {n} הפק״עות", prompt: "מה חוסם את הפק״עות שעדיין לא שוחררו: חומרים חסרים, הגדרה חסרה או קבצים? טבלה.", requires: "get_material_blockers" },
    { ...exportChip("{n} פק״עות לאקסל", "טבלה של הפק״עות שבמסך, עם אותו סינון, לאקסל"), count: "rows" },
  ],
  reports: [
    // Hidden while no malfunction came back (§4.4: a chip whose count is 0 is hidden).
    { id: "repeat", count: "repeat", label: "{n} תקלות שחזרו השבוע", prompt: "טבלה של התקלות מהשבוע האחרון, ואילו חזרו באותה תחנה יותר מפעם אחת.", requires: "get_production_table" },
    {
      id: "downtime",
      label: (context) => `זמן השבתה לפי תחנה${context.filters["תקופה"] ? ` · ${context.filters["תקופה"]}` : ""}`,
      // The page's numbers: stoppage time of the closed shifts (not malfunction reports, which may be none).
      prompt: (context) => `זמן ההשבתה לפי תחנה${context.filters["תקופה"] ? ` בתקופה של המסך (${context.filters["תקופה"]}; התאריכים from/to בהקשר המסך)` : ""}, מזמן העצירה במשמרות שנסגרו, כמו טבלת "השבתה לפי תחנה" במסך: get_production_table עם view floor_reports ו-downtime_by_station=true. טבלה + אקסל.`,
      requires: "get_production_table",
    },
    { id: "scrap-station", label: "פסולים לפי תחנה החודש", prompt: "טבלה של תקינות ופסולים לפי תחנה מתחילת החודש, עם אחוז פסולים (get_production_table view scrap).", requires: "get_production_table" },
    // The page export holds the inbox and the analysis sheets: offered whenever either has rows (the inbox is often empty).
    { ...exportChip("דיווחי רצפה לאקסל", "טבלה של דיווחי הרצפה שבמסך, לאקסל"), count: "exportRows", hideWhenZero: undefined },
  ],
  workers: [exportChip("לאקסל")],
  stations: [exportChip("לאקסל")],
  purchasing: [
    {id:"purchase-alerts",search:"without",label:"מה דורש טיפול ברכש?",prompt:"אילו מחירים עלו, איפה יש הזדמנות לחיסכון ואילו פריטים דורשים בדיקת מלאי? צרף מספרי חשבוניות.",requires:"get_purchase_advisor"},
    { id: "q-all", search: "with", label: (context) => `כל הרכש של "${searchText(context)}" + אקסל`, prompt: (context) => `טבלה של כל הרכש של "${searchText(context)}" מתחילת השנה: ספק, תאריך ומס׳ חשבונית, פריט, כמות, מחיר יחידה וסכום, לאקסל.`, requires: "build_purchase_table" },
    { id: "q-when", search: "with", label: (context) => `מתי קנינו "${searchText(context)}" ומאיזה ספק`, prompt: (context) => `מתי קנינו "${searchText(context)}" לאחרונה, מאיזה ספק ובאיזה מחיר יחידה? טבלה לפי ספק עם מחיר אחרון.`, requires: "build_purchase_table" },
    { id: "lamination", search: "without", label: "רכש למינציה מינואר + אקסל", prompt: "טבלה של כל הרכש של למינציה מתחילת השנה: ספק, תאריך ומס׳ חשבונית, פריט, גימור, רוחב, עובי, כמות, מחיר יחידה וסכום, לאקסל.", requires: "build_purchase_table" },
    { id: "price-supplier", search: "without", label: "השוואת מחיר יחידה לפי ספק ברבעון", prompt: "השוואת מחיר יחידה לפי ספק ופריט ברבעון האחרון מול הרבעון הקודם. טבלה.", requires: "get_procurement_analysis" },
    exportChip("לאקסל", "טבלה של שורות הרכש שבמסך, עם אותו חיפוש וטווח, לאקסל"),
  ],
  paper: [
    { id: "paper-family-year", label: "צריכת נייר לפי משפחה ושנה + אקסל", prompt: "טבלה של צריכת הנייר לפי משפחה, גימור, משקל ושנה (כמות וסכום, בנפרד לכל יחידה), לאקסל.", requires: "build_purchase_table" },
    { id: "paper-import-local", label: "מחיר לטון: יבוא מול מקומי", prompt: "השוואת עלות לטון בין תיקי היבוא לבין רכש נייר מקומי השנה.", requires: "get_landed_costs" },
    { id: "paper-5y", label: "5 שנים של מחיר לטון לפי ספק", prompt: "מחיר לטון של נייר לפי ספק וסוג נייר ב-5 השנים האחרונות. טבלה.", requires: "get_paper_analysis" },
  ],
  imports: [
    {id:"import-documents",label:"הזמנות יבוא בבינה",prompt:"אילו הזמנות טובין סומנו כיבוא השנה ומה שווי חשבוניות הסחורה מספקי חו״ל? הפרד בין ההזמנות והחשבוניות.",requires:"get_purchase_advisor"},
    { id: "imports-per-ton", label: "השוואת עלות לטון בין תיקי יבוא", prompt: "טבלה של תיקי היבוא עם עלות לטון בהערכה ובפועל, ספק וסוג נייר.", requires: "get_landed_costs" },
    { id: "imports-vs-local", label: "תיקי יבוא מול רכש מקומי השנה", prompt: "השוואת עלות לטון: תיקי היבוא השנה מול רכש נייר מקומי באותה תקופה.", requires: "get_landed_costs" },
  ],
  suppliers: [
    { id: "spend-supplier", label: "הוצאה לפי ספק השנה + אקסל", prompt: "טבלה של ההוצאה לפי ספק מתחילת השנה (לפי מטבע), לאקסל.", requires: "get_procurement_analysis" },
    { id: "price-up", label: "ספקים שהמחיר שלהם עלה ברבעון", prompt: "אילו ספקים העלו מחיר יחידה ברבעון האחרון מול הרבעון הקודם, לאותו פריט ויחידה? טבלה.", requires: "get_procurement_analysis" },
  ],
  finance: [
    { id: "collection", label: "רשימה לגבייה לפי לקוח (הערכה)", prompt: "רשימה לגבייה: חשבוניות לקוח פתוחות שעברו פירעון, לפי לקוח, עם ימי איחור ויתרה. טבלה לאקסל.", requires: "get_open_debts" },
    { id: "aging", label: "חוב לקוחות לפי גיל חוב", prompt: "חוב הלקוחות הפתוח לפי גיל חוב (שוטף, 1–30, 31–60, 61–90, 90+), בהערכה. טבלה (get_open_debts party_type customer, view aging).", requires: "get_open_debts" },
    exportChip("לאקסל", "טבלה של החשבוניות הפתוחות שבמסך, לאקסל"),
  ],
  sync: [
    { id: "sync-gaps", label: "מה לא מסונכרן ומה זה אומר", prompt: "מה לא מסונכרן מ-BINA כרגע, ומה זה אומר לנתונים שאני רואה במסכים?", requires: "get_bina_sync_health" },
  ],
  attendance: [
    { id: "over", label: "מי חרג השבוע", prompt: "טבלה של ימי העבודה השבוע שסומנו לבדיקה, חסרה בהם יציאה או שעברו 12 שעות.", requires: "get_labour_table", roles: ADMIN },
    { id: "net-month", label: "שעות נטו לפי עובד החודש + אקסל", prompt: "טבלה של שעות ברוטו ונטו לפי עובד ויום מתחילת החודש, עם סיכום לפי עובד, לאקסל.", requires: "get_labour_table", roles: ADMIN },
    exportChip("לאקסל"),
  ],
  labor: [
    { id: "job-cost", label: "עלות עבודה לפי פק״ע מול כמות", prompt: "טבלה של עלות העבודה לפי פק״ע החודש, עם שעות, תקינות ופסולים.", requires: "get_labour_table", roles: ADMIN },
    { id: "under-80", label: "עובדים מתחת ל-80% מהתקן", prompt: "אילו עובדים עבדו החודש מתחת ל-80% מהתקן של התחנה? טבלה.", requires: "get_labour_table", roles: ADMIN },
    exportChip("לאקסל"),
  ],
  // Complaints and users: no AI chips on purpose (§4.4); the page says "העוזר לא קורא תוכן פניות עובדים".
  complaints: [exportChip("לאקסל")],
  users: [],
  salesTeam: [
    { id: "due", count: "due", label: "למי לחזור היום ({n})", prompt: "למי צריך לחזור היום ומי באיחור? טבלה לפי איש מכירות.", requires: "get_sales_followups_due" },
    { id: "by-rep", label: "טבלת פעילות לפי איש מכירות + אקסל", prompt: "טבלת פעילות המכירות לפי איש מכירות ב-30 הימים האחרונים כולל היום (אותה תקופה כמו \"חודש\" בלוח הצוות), לאקסל.", requires: "build_sales_activity_table" },
    { id: "dormant", label: "לקוחות BINA בלי פעילות 60 יום", prompt: "אילו לקוחות BINA לא קיבלו פעילות מכירה ב-60 הימים האחרונים? טבלה (build_sales_activity_table mode inactive_customers, days 60).", requires: "build_sales_activity_table" },
  ],
};
REGISTRY.salesActivity = REGISTRY.salesTeam;
REGISTRY.salesClients = REGISTRY.salesTeam;

const FALLBACK: ChipDef[] = [exportChip()];

function visible(def: ChipDef, context: ScreenChipContext): ScreenChip | null {
  if (def.roles && !def.roles.includes(context.role)) return null;
  if (def.requires && !canUseAiTool(context.role, def.requires)) return null;
  if (def.count && !((context.counts[def.count] ?? 0) > 0)) return null;
  if (def.hideWhenZero && context.counts[def.hideWhenZero] === 0) return null;
  if (def.kind === "export" && !def.count && !(context.counts.rows > 0)) return null;
  if (def.kind === "digest" && context.digests && !(def.digest && context.digests.includes(def.digest))) return null;
  const q = searchText(context);
  if (def.search === "with" && !q) return null;
  if (def.search === "without" && q) return null;
  const rawLabel = typeof def.label === "function" ? def.label(context) : def.label;
  if (!rawLabel) return null;
  const label = fill(rawLabel, context.counts, def.count);
  const prompt = typeof def.prompt === "function" ? def.prompt(context) : def.prompt;
  return {
    id: def.id,
    label,
    prompt: def.kind === "export" || def.kind === "digest" ? prompt : prompt || label,
    kind: def.kind ?? "ask",
    ...(def.digest ? { digest: def.digest } : {}),
    ...(def.requires ? { requires: def.requires } : {}),
    ...(def.roles ? { roles: def.roles } : {}),
  };
}

/** Chips for the dock's empty state and the global-search "במסך הזה" group. */
export function chipsForScreen(screen: NavKey | null, context: ScreenChipContext): ScreenChip[] {
  const defs = (screen && REGISTRY[screen]) || FALLBACK;
  const chips = defs.flatMap((def) => visible(def, context) ?? []);
  const live = chips.filter((chip) => chip.kind !== "export").slice(0, 3);
  const exportOne = chips.find((chip) => chip.kind === "export");
  return exportOne ? [...live, exportOne] : live;
}

/**
 * Page-header chips (admin spec §4.2: the page header carries at most ONE ✦ chip, beside the muted nudge line): the
 * first live ✦ chip the page does not exclude. Every other chip stays in the dock's empty state (chipsForScreen), so
 * the header row never scrolls, overflows or cuts a chip mid-word, also at 1093 with the dock open.
 * `nudge: "only"` = the page keeps the nudge alone (no chip at all).
 */
export function headerChipsForScreen(
  screen: NavKey | null,
  context: ScreenChipContext,
  options: { nudge?: boolean | "only"; exclude?: (chip: ScreenChip) => boolean } = {},
): ScreenChip[] {
  if (options.nudge === "only") return [];
  return chipsForScreen(screen, context).filter((chip) => chip.kind === "ask" && !options.exclude?.(chip)).slice(0, 1);
}

/** "כאן אפשר לבקש: {cap1} · {cap2} · {cap3}" for the first open on a screen; null without capabilities. */
export function discoveryLine(screen: NavKey | null, role: PortalRole): string | null {
  if (!screen) return null;
  const defs = REGISTRY[screen] ?? [];
  const caps = defs
    .filter((def) => def.kind !== "export" && typeof def.label === "string" && !def.search)
    .filter((def) => (!def.roles || def.roles.includes(role)) && (!def.requires || canUseAiTool(role, def.requires)))
    .map((def) => (def.label as string).replace(/\{n\}\s*/g, "").replace(/\s*\(\)\s*$/, "").trim())
    .slice(0, 3);
  if (screen === "purchasing" && canUseAiTool(role, "build_purchase_table")) caps.unshift("כל הרכש של פריט + אקסל");
  return caps.length ? `כאן אפשר לבקש: ${caps.slice(0, 3).join(" · ")}` : null;
}

/** Stage labels (§4.8): what the dock shows while a tool runs ("✓ … · {n} שורות" when done). */
const STAGES: Record<string, string> = {
  get_late_or_risky_work_orders: "קורא עבודות באיחור מ-BINA",
  build_purchase_table: "בונה טבלת רכש",
  get_open_debts: "קורא חשבוניות פתוחות",
  get_sales_period_comparison: "משווה מכירות בין תקופות",
  get_purchase_advisor: "בודק הזמנות וחריגות רכש",
  get_procurement_analysis: "קורא שורות חשבוניות ספק",
  get_procurement_data_check: "בודק את נתוני הרכש",
  get_paper_analysis: "קורא רכש נייר",
  get_landed_costs: "קורא תיקי יבוא",
  get_production_table: "קורא נתוני רצפה",
  get_labour_table: "קורא נוכחות ושעות",
  build_sales_activity_table: "קורא פעילות מכירה",
  get_gestelit_manufacturing_overview: "קורא עבודות פתוחות",
  get_bina_weekly_snapshot: "קורא את השבוע מ-BINA",
  get_new_bina_job_candidates: "קורא פק״עות חדשות מ-BINA",
  search_bina_work_orders: "מחפש פק״עות ב-BINA",
  get_bina_work_order: "קורא פק״ע מ-BINA",
  get_floor_progress_for_bina_order: "קורא התקדמות ברצפה",
  compare_bina_order_to_gestelit_job: "משווה BINA לגסטליט",
  get_material_blockers: "בודק חוסרי חומר",
  get_material_readiness: "בודק מוכנות חומרים",
  get_work_order_operational_profile: "קורא תיק פק״ע",
  get_purchase_flow_for_work_order: "קורא רכש לפק״ע",
  get_open_purchase_requests: "קורא בקשות רכש פתוחות",
  search_purchase_lines: "מחפש שורות רכש",
  get_purchase_kpis: "קורא מדדי רכש",
  get_supplier_summary: "קורא נתוני ספקים",
  get_supplier_aging: "קורא יתרות ספקים",
  get_supplier_late_deliveries: "בודק איחורי ספקים",
  get_supplier_invoice_summary: "קורא חשבוניות ספק",
  get_customer_summary: "קורא נתוני לקוח",
  get_delivery_status: "קורא תעודות משלוח",
  get_sales_invoice_summary: "קורא חשבוניות מכירה",
  get_sales_activity_log: "קורא פעילות מכירה",
  get_sales_followups_due: "קורא חזרות ללקוחות",
  get_sales_client_activity: "קורא פעילות לקוחות",
  get_order_risk_evidence: "בודק סיכון לפק״ע",
  get_supplier_evidence: "קורא תיק ספק",
  get_invoice_evidence: "קורא תיק חשבונית",
  get_bina_sync_health: "בודק את הסנכרון מ-BINA",
  get_metric_trust: "בודק כיסוי נתונים",
  get_bina_dashboard_summary: "קורא סיכום BINA",
  get_operational_overview: "קורא תמונת מצב",
  get_cross_domain_risk_map: "מצליב סיכונים",
  get_operations_workspace: "קורא משימות ניהול",
  get_recent_bina_changes: "קורא שינויים אחרונים מ-BINA",
  query_analytics: "קורא נתונים מ-BINA",
  draft_supplier_escalation_message: "מנסח טיוטה",
  render_chart: "משרטט גרף",
  memory_read: "קורא מהזיכרון",
  memory_write: "שומר בזיכרון",
  memory_forget: "מוחק מהזיכרון",
};

export function stageLabel(tool: string): string {
  return STAGES[tool] ?? "קורא נתונים";
}
