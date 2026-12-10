import type { MemoryKind } from "@/lib/ai/memory/core";

/**
 * "מה העוזר זוכר עליך" as a flat list (admin spec §4.9): every remembered line of every memory page, grouped
 * עליי · העדפות טבלה · מונחים, with its own date. The store is unchanged: a line is a page body line, edited or
 * removed by rewriting that page's body. Pure, browser-safe.
 */
export type MemoryGroup = "about" | "prefs" | "terms";
export const MEMORY_GROUP_LABELS: Record<MemoryGroup, string> = { about: "עליי", prefs: "העדפות טבלה", terms: "מונחים" };
export const MEMORY_GROUP_ORDER: MemoryGroup[] = ["about", "prefs", "terms"];

export type FlatMemoryItem = {
  /** `${pageId}:${line}`, stable while the body is unchanged. */
  key: string;
  pageId: string;
  pageTitle: string;
  kind: MemoryKind;
  group: MemoryGroup;
  /** The remembered text, without the bullet and date, [[links]] read as plain names. */
  text: string;
  /** "09.12.2026" when the line carries a date; null for an undated line. */
  savedOn: string | null;
  /** Index of the line in the page body. */
  line: number;
};

const BULLET = /^\s*[-*]\s+(?:(\d{2}\.\d{2}\.\d{4}):\s*)?(.*)$/;
const LINK = /\[\[([^[\]|#\n]{1,120})(?:\|([^\]\n]{0,120}))?\]\]/g;
const plain = (text: string) => text.replace(LINK, (_all, target: string, shown?: string) => (shown?.trim() || target.trim())).replace(/\*\*|__/g, "").trim();

export function memoryGroup(kind: MemoryKind): MemoryGroup {
  if (kind === "about_me") return "about";
  if (kind === "preference" || kind === "rule") return "prefs";
  return "terms";
}

/** A table preference written on the "עליי" page ("תמיד להוסיף שורת סיכום בטבלאות"): it belongs under העדפות טבלה. */
const TABLE_PREF = /טבל[הא]|אקסל|excel|עמוד[הות]|שורת סיכום|סה״כ|מיון|לפי ספק|לפי לקוח/i;

/** One item per non-empty body line. Headings ("# …") are skipped; a page title that is not "עליי" prefixes terms. */
export function flattenMemoryPage(page: { id: string; title: string; kind: MemoryKind; body: string }): FlatMemoryItem[] {
  const group = memoryGroup(page.kind);
  return (page.body ?? "").split("\n").flatMap((raw, line) => {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed === "…") return [];
    const match = BULLET.exec(trimmed);
    // A date the model typed into the note itself ("10.12.2026: …") is not shown twice next to "נשמר 10.12.2026".
    const text = plain(match ? match[2] : trimmed).replace(/^\d{1,2}[./]\d{1,2}[./]\d{2,4}\s*[:\-–·]?\s*/, "");
    if (!text) return [];
    const lineGroup = group === "about" && TABLE_PREF.test(text) ? "prefs" : group;
    return [{ key: `${page.id}:${line}`, pageId: page.id, pageTitle: page.title, kind: page.kind, group: lineGroup, text, savedOn: match?.[1] ?? null, line }];
  });
}

export function flattenMemory(pages: Array<{ id: string; title: string; kind: MemoryKind; body: string }>): FlatMemoryItem[] {
  return pages.flatMap(flattenMemoryPage).sort((a, b) => MEMORY_GROUP_ORDER.indexOf(a.group) - MEMORY_GROUP_ORDER.indexOf(b.group) || dateKey(b.savedOn) - dateKey(a.savedOn));
}

const dateKey = (savedOn: string | null) => {
  if (!savedOn) return 0;
  const [day, month, year] = savedOn.split(".").map(Number);
  return year * 10000 + month * 100 + day;
};

/** The body with line `line` replaced by `text`, keeping its bullet and original date. */
export function replaceMemoryLine(body: string, line: number, text: string): string {
  const lines = (body ?? "").split("\n");
  if (line < 0 || line >= lines.length) throw new Error("MEMORY_LINE_NOT_FOUND");
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) throw new Error("MEMORY_EMPTY_NOTE");
  const match = BULLET.exec(lines[line].trim());
  lines[line] = match ? `- ${match[1] ? `${match[1]}: ` : ""}${clean}` : clean;
  return lines.join("\n");
}

/** The body without line `line`; an empty result means the page holds nothing any more. */
export function removeMemoryLine(body: string, line: number): string {
  const lines = (body ?? "").split("\n");
  if (line < 0 || line >= lines.length) throw new Error("MEMORY_LINE_NOT_FOUND");
  lines.splice(line, 1);
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
