import type { AiTableArtifact } from "@/lib/ai/tables/types";
import type { AttachedTable } from "@/lib/ai/tables/attach";

/**
 * One table per answer (admin spec §4.5, A3): the model may read several tools on the way to an answer (the week's
 * jobs, then every release candidate, then readiness job by job). The user sees the table that answers the question,
 * not every list read on the way. Pure: no server imports, so the rules are unit-tested with fakes.
 */
export type TurnTable = { artifact: AiTableArtifact; attached?: AttachedTable; order: number };

/** "שתי טבלאות", "טבלה נפרדת ל…", "וגם טבלה של …": the question asks for more than one table. */
const SEVERAL = /(?:שתי|שלוש|כמה|\d+)\s+טבלאות|טבלאות\s+נפרדות|טבלה\s+נפרדת|וטבלה|וגם\s+טבלה|טבלה\s+לכל/;
export const asksSeveralTables = (question: string) => SEVERAL.test(question);

/**
 * Arguments that only name WHICH entity a call reads (a PKA, a customer, a search word): two calls that differ only
 * in these read the same list for different entities, so their rows belong in one table.
 */
const ENTITY_KEYS = new Set(["work_order_id", "search", "customer", "salesperson", "supplier_code", "job_number", "q", "limit"]);
const shape = (args: Record<string, unknown>) => JSON.stringify(Object.keys(args).filter((key) => !ENTITY_KEYS.has(key)).sort().map((key) => [key, args[key]]));

/** Same tool and kind, same filters apart from the entity: merge into one table. */
export function sameQueryShape(a: AttachedTable, b: AttachedTable) {
  return a.tool === b.tool && a.built.kind === b.built.kind && shape(a.args) === shape(b.args);
}

const words = (text: string) => text.replace(/[^\p{L}\p{N}]+/gu, " ").split(" ").filter((word) => word.length >= 3);
/** Share of the title's words that appear in the question (prefix match: "לקוחות" ~ "ללקוחות" is not attempted). */
export function titleOverlap(question: string, title: string) {
  const asked = words(question);
  const own = words(title.split(" · ")[0] ?? title);
  if (!own.length) return 0;
  return own.filter((word) => asked.some((candidate) => candidate.includes(word) || word.includes(candidate))).length / own.length;
}

const score = (table: TurnTable, question: string) => {
  const rank = table.attached?.built.rank ?? (table.artifact.kind === "analytics" ? 0 : 2);
  const rows = table.artifact.totalRows > 0 ? 1 : 0;
  return rank * 10 + titleOverlap(question, table.artifact.title) * 4 + rows;
};

/**
 * The tables the answer shows: the best one, or (when the question asks for several) up to three in the order they
 * were built. On a tie the later table wins: the model's last call is its refined read of the question.
 */
export function pickTables(tables: TurnTable[], question: string): TurnTable[] {
  if (tables.length <= 1) return tables;
  const ranked = [...tables].sort((a, b) => score(b, question) - score(a, question) || b.order - a.order);
  if (!asksSeveralTables(question)) return [ranked[0]];
  return ranked.slice(0, 3).sort((a, b) => a.order - b.order);
}
