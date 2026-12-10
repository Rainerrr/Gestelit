"use client";

import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { relative } from "@/lib/format/display";
import { tokens } from "@/components/kit/tokens";
import { EmptyLine, InlineError, SkeletonRows } from "@/components/kit/data/states";
import { loadHistoryPage, type HistoryRow } from "@/components/ai/assistant-transport";
import { NAV_ITEMS, PAGE_ENTRIES } from "@/lib/nav/app-nav";

/**
 * ✦ dock › היסטוריה (admin spec §4.9): a search field, the chips עם טבלה · השבוע · במסך הזה, and rows
 * "{label} · מסך {screen} · {relative date} · ⤓" (⤓ downloads the conversation's newest table, re-run for its owner).
 * Empty "שיחה חדשה" rows are hidden; there is no cap: 30 conversations per page, "עוד שיחות ›" loads the next page.
 */
export type AssistantHistoryProps = {
  /** Open a past conversation in the שיחה tab. */
  onOpen: (id: string) => void;
  /** The current screen label (for the "במסך הזה" chip). */
  screen?: string | null;
};

type Chip = "table" | "week" | "screen";
const CHIPS: Array<{ id: Chip; label: string }> = [
  { id: "table", label: "עם טבלה" },
  { id: "week", label: "השבוע" },
  { id: "screen", label: "במסך הזה" },
];
const WEEK_MS = 7 * 86_400_000;

/** Older rows stored a route slug or a retired screen name: map them to today's nav label (never a slug). */
const LEGACY_SCREEN_LABELS: Record<string, string> = {
  "sales-daily-log": "יומן מכירות",
  "ask-table": "שאלו",
  alerts: "התראות",
  account: "החשבון שלי",
  overview: "עבודות",
  manufacturing: "עבודות",
  history: "עבודות",
  session: "משמרת",
  bina: "שחרור מ-BINA",
  operations: "רכש",
  "ניהול עבודות": "עבודות",
  "סקירת ייצור": "עבודות",
  "סקירה": "היום",
};

/** The screen name for a history row: the nav label for a NavKey or old slug, null for an unknown slug. */
export function historyScreenLabel(screen: string | null | undefined): string | null {
  const value = screen?.trim();
  if (!value) return null;
  const item = NAV_ITEMS.find((entry) => entry.key === value || entry.label === value);
  if (item) return item.label;
  if (LEGACY_SCREEN_LABELS[value]) return LEGACY_SCREEN_LABELS[value];
  const camel = value.replace(/[-_](\w)/g, (_, letter: string) => letter.toUpperCase());
  const byCamel = NAV_ITEMS.find((entry) => entry.key === camel);
  if (byCamel) return byCamel.label;
  if (PAGE_ENTRIES.some((entry) => entry.label === value)) return value;
  // An unknown English slug is never shown.
  return /^[a-z0-9_-]+$/i.test(value) ? null : value;
}

/** Row titles never carry the chip glyphs ("✦ 3 ימי עבודה…", "⤓ …") or a stray trailing "›". */
const cleanLabel = (label: string) => label.replace(/^[\s✦⤓]+/, "").replace(/\s*›\s*$/, "").trim();

export function filterHistory(rows: HistoryRow[], options: { q: string; chips: Set<Chip>; screen?: string | null; now?: number }) {
  const q = options.q.trim().toLocaleLowerCase("he");
  const now = options.now ?? Date.now();
  return rows
    .map((row) => ({ ...row, label: row.label ? cleanLabel(row.label) : row.label, screen: historyScreenLabel(row.screen) }))
    .filter((row) => {
      if (!row.label || row.label === "שיחה חדשה") return false;
      if (q && !`${row.label} ${row.screen ?? ""}`.toLocaleLowerCase("he").includes(q)) return false;
      if (options.chips.has("table") && !row.hasTable) return false;
      if (options.chips.has("week") && !(row.startedAt && now - Date.parse(row.startedAt) <= WEEK_MS)) return false;
      if (options.chips.has("screen") && options.screen && row.screen !== options.screen) return false;
      return true;
    });
}

export function AssistantHistory({ onOpen, screen }: AssistantHistoryProps) {
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [q, setQ] = useState("");
  const [chips, setChips] = useState<Set<Chip>>(() => new Set());

  useEffect(() => {
    const controller = new AbortController();
    loadHistoryPage(null, controller.signal)
      .then((page) => {
        setRows(page.rows);
        setNext(page.next);
        setError(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [attempt]);

  const handleMore = async () => {
    if (!next || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await loadHistoryPage(next);
      setRows((previous) => [...(previous ?? []), ...page.rows.filter((row) => !previous?.some((known) => known.id === row.id))]);
      setNext(page.next);
    } catch {
      setError(true);
    } finally {
      setLoadingMore(false);
    }
  };

  const shown = useMemo(() => (rows ? filterHistory(rows, { q, chips, screen }) : []), [rows, q, chips, screen]);
  const toggle = (chip: Chip) => setChips((previous) => {
    const next = new Set(previous);
    if (next.has(chip)) next.delete(chip);
    else next.add(chip);
    return next;
  });

  return (
    <div className="flex min-h-0 flex-col">
      <div className="space-y-2 border-b px-4 py-3">
        <input
          type="search"
          value={q}
          onChange={(event) => setQ(event.target.value)}
          placeholder="חיפוש בשיחות"
          aria-label="חיפוש בשיחות"
          className={cn("h-9 w-full rounded-md border bg-background px-3 text-[16px] lg:text-[14px]", tokens.focusRing)}
        />
        <div className="flex flex-wrap gap-2" role="group" aria-label="סינון שיחות">
          {CHIPS.filter((chip) => chip.id !== "screen" || screen).map((chip) => (
            <button
              key={chip.id}
              type="button"
              aria-pressed={chips.has(chip.id)}
              onClick={() => toggle(chip.id)}
              className={cn("h-8 rounded-md border px-2.5 text-[13px]", chips.has(chip.id) ? "border-primary bg-primary-tint text-foreground" : "text-muted-foreground hover:bg-sunken", tokens.focusRing)}
            >
              {chip.label}
            </button>
          ))}
        </div>
      </div>
      {error ? (
        <InlineError className="px-4" onRetry={() => { setError(false); setAttempt((value) => value + 1); }} />
      ) : !rows ? (
        <SkeletonRows count={6} variant="compact" />
      ) : !shown.length ? (
        <EmptyLine text={rows.some((row) => row.label && row.label !== "שיחה חדשה") ? "אין שיחות שמתאימות לסינון." : "עדיין אין שיחות שמורות. כל שאלה נשמרת כאן."} />
      ) : (
        <ul className="divide-y">
          {shown.map((row) => (
            <li key={row.id} className="flex items-center hover:bg-sunken">
              <button
                type="button"
                onClick={() => onOpen(row.id)}
                className={cn("flex min-h-11 min-w-0 flex-1 items-center gap-2 py-1.5 ps-4 text-start text-[13px]", row.tableUrl ? "pe-1" : "pe-4", tokens.focusRing)}
              >
                <span className="min-w-0 flex-1 truncate" title={row.label}>{row.label}</span>
                {/* "מסך היום", so the screen never reads as the relative date "היום 01:30" beside it. */}
                {row.screen ? <span className="max-w-[8rem] shrink-0 truncate text-[12px] text-muted-foreground">מסך {row.screen}</span> : null}
                {row.startedAt ? <span className="shrink-0 num text-[12px] text-ink-3">{relative(row.startedAt)}</span> : null}
              </button>
              {/* ⤓ only when the conversation built a table: its newest table, as Excel (re-run for the owner). */}
              {row.tableUrl ? (
                <a href={row.tableUrl} download aria-label={`הורדה ל-Excel: ${row.label}`} title="הורדה ל-Excel" className={cn("me-2 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded text-[14px] text-ink-2 hover:bg-card", tokens.focusRing)}>⤓</a>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {rows && next && !error ? (
        <button type="button" onClick={() => void handleMore()} disabled={loadingMore} className={cn("mx-4 my-2 h-8 self-start rounded px-2 text-[13px] text-primary hover:underline disabled:opacity-50", tokens.focusRing)}>
          {loadingMore ? "טוען…" : "עוד שיחות ›"}
        </button>
      ) : null}
    </div>
  );
}
