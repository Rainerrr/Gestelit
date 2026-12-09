import { salesFetch } from "@/lib/sales/fetcher";
import { addDays, israelDate } from "@/lib/sales/dates";
import type { OutcomeKey } from "@/lib/sales/labels";
import { weekdayOf } from "./report-model";

/**
 * Package-local adapters for the report's AI helpers (contract §4.7 transcribe, §4.8 summarize) and the
 * suggestion parsing behind "זיהינו: …" (spec §4.4 Voice step 3). Nothing here sends a report.
 */

export type TranscribeResult = { text: string } | { unavailable: true };

/** POST /api/sales/transcribe (multipart "audio"). `unavailable` = no key or provider failure: use browser speech. */
export async function transcribeAudio(blob: Blob, signal?: AbortSignal): Promise<TranscribeResult> {
  const type = blob.type || "audio/webm";
  const extension = type.includes("mp4") ? "mp4" : type.includes("ogg") ? "ogg" : "webm";
  const form = new FormData();
  form.set("audio", new File([blob], `voice-note.${extension}`, { type }));
  const json = await salesFetch<{ text?: string; unavailable?: boolean }>("/api/sales/transcribe", { method: "POST", body: form, signal });
  if (json.unavailable) return { unavailable: true };
  return { text: typeof json.text === "string" ? json.text : "" };
}

export type NoteSummary = {
  summary: string | null;
  nextActionDate: string | null;
  suggestedStatus: "new" | "open" | "follow_up" | "won" | "lost" | null;
};

/** POST /api/sales/summarize (needs sales_ai_query). */
export async function summarizeNote(input: { rawNote: string; eventType?: string; customerName?: string }, signal?: AbortSignal): Promise<NoteSummary> {
  const json = await salesFetch<{ summary?: unknown; nextActionDate?: unknown; suggestedStatus?: unknown }>("/api/sales/summarize", {
    method: "POST", json: input, signal,
  });
  const status = json.suggestedStatus;
  return {
    summary: typeof json.summary === "string" && json.summary.trim() ? json.summary.trim() : null,
    nextActionDate: typeof json.nextActionDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(json.nextActionDate) ? json.nextActionDate : null,
    suggestedStatus: status === "new" || status === "open" || status === "follow_up" || status === "won" || status === "lost" ? status : null,
  };
}

/* ---------- Suggestions from a transcript ---------- */

export type ReportHints = { outcome: OutcomeKey | null; callbackDate: string | null };

const OUTCOME_PATTERNS: [OutcomeKey, RegExp][] = [
  ["no_answer", /לא\s+ענ[הת]|לא\s+עונ[הת]|אין\s+מענה|לא\s+היה\s+מענה/],
  ["meeting_set", /(נקבע[הו]?|קבענו|תיאמנו|תאמנו)\s+(לנו\s+)?פגיש[הת]|ניפגש|נפגש\s+ב/],
  ["quote_sent", /(שלחתי|שלחנו|נשלחה)\s+(לו\s+|לה\s+|להם\s+)?הצע[הת]|הצעת\s+מחיר\s+נשלחה/],
  ["lost", /לא\s+נסגר|לא\s+מעוניי?נ|הלך\s+לספק\s+אחר|ויתר/],
  ["won", /סגרנו|סגרתי|נכנסה\s+עבודה|אישר\s+(את\s+)?ה(הזמנה|הצעה)/],
];

const WEEKDAYS: [number, RegExp][] = [
  [0, /(ביום|יום)\s+(ראשון|א['׳])/],
  [1, /(ביום|יום)\s+(שני|ב['׳])/],
  [2, /(ביום|יום)\s+(שלישי|ג['׳])/],
  [3, /(ביום|יום)\s+(רביעי|ד['׳])/],
  [4, /(ביום|יום)\s+(חמישי|ה['׳])/],
  [5, /(ביום|יום)\s+(שישי|ו['׳])/],
];

/** Callback date the text names (מחר, מחרתיים, שבוע הבא, ביום א׳ …), or null. */
export function dateFromText(text: string, today = israelDate()): string | null {
  if (/מחרתיים/.test(text)) return addDays(today, 2);
  if (/(^|\s)מחר(\s|$|[.,])/.test(text)) return addDays(today, 1);
  if (/שבוע\s+הבא|בעוד\s+שבוע/.test(text)) return addDays(today, 7);
  const days = /בעוד\s+(\d+)\s+ימים/.exec(text);
  if (days) return addDays(today, Math.min(60, Number(days[1])));
  for (const [weekday, pattern] of WEEKDAYS) {
    if (!pattern.test(text)) continue;
    const diff = (weekday - weekdayOf(today) + 7) % 7 || 7;
    return addDays(today, diff);
  }
  return null;
}

/** Local suggestion pass: keyword rules first, so hints appear even without sales_ai_query. */
export function hintsFromText(text: string, today = israelDate()): ReportHints {
  const outcome = OUTCOME_PATTERNS.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
  return { outcome, callbackDate: dateFromText(text, today) };
}

/** Merges the AI summary's suggestions under the keyword rules (the rules win; the AI fills gaps). */
export function mergeHints(local: ReportHints, ai: NoteSummary | null, today = israelDate()): ReportHints {
  if (!ai) return local;
  const aiOutcome: OutcomeKey | null = ai.suggestedStatus === "won" ? "won" : ai.suggestedStatus === "lost" ? "lost" : null;
  const aiDate = ai.nextActionDate && ai.nextActionDate > today ? ai.nextActionDate : null;
  return { outcome: local.outcome ?? aiOutcome, callbackDate: local.callbackDate ?? aiDate };
}
