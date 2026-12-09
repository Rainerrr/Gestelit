"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { tokens } from "@/components/kit/tokens";
import { Button } from "@/components/ui/button";
import { EmptyLine, InlineError, RefreshingHint, SkeletonRows } from "@/components/kit/data/states";
import type { MemoryKind } from "@/lib/ai/memory/core";
import {
  flattenMemory,
  MEMORY_GROUP_LABELS,
  MEMORY_GROUP_ORDER,
  removeMemoryLine,
  replaceMemoryLine,
  type FlatMemoryItem,
} from "@/lib/ai/memory/flat";

/**
 * The flat memory list (admin spec §4.9 / §5.24): "{text} · נשמר 9.12.2026 · [עריכה] [מחיקה]", grouped
 * עליי · העדפות טבלה · מונחים. Reads and writes through the existing /api/account/memory routes (own memory only):
 * an edit or a removal rewrites that line in its page; a page left empty is deleted. No map, no [[links]] UI.
 * `limit` shows the newest lines only (the ✦ dock tab), with a link to the full page.
 */
type PageBody = { id: string; title: string; kind: MemoryKind; body: string };

const API = "/api/account/memory";
const BATCH = 8;

async function loadPages(signal: AbortSignal): Promise<PageBody[]> {
  const index = await fetch(API, { credentials: "include", cache: "no-store", signal });
  if (!index.ok) throw new Error("MEMORY_UNAVAILABLE");
  const { pages = [] } = (await index.json()) as { pages?: Array<{ id: string; title: string; kind: MemoryKind }> };
  const out: PageBody[] = [];
  for (let start = 0; start < pages.length; start += BATCH) {
    const chunk = await Promise.all(pages.slice(start, start + BATCH).map(async (page) => {
      const response = await fetch(`${API}/${encodeURIComponent(page.id)}`, { credentials: "include", cache: "no-store", signal });
      if (!response.ok) throw new Error("MEMORY_UNAVAILABLE");
      const data = (await response.json()) as { page?: { body?: string } };
      return { id: page.id, title: page.title, kind: page.kind, body: data.page?.body ?? "" };
    }));
    out.push(...chunk);
  }
  return out;
}

/** "09.12.2026" → "9.12.2026". */
const shortDay = (value: string) => value.split(".").map((part, index) => (index < 2 ? String(Number(part)) : part)).join(".");

export function MemoryList({ limit, onNavigate }: { limit?: number; onNavigate?: () => void }) {
  const [pages, setPages] = useState<PageBody[] | null>(null);
  const [error, setError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState<{ key: string; text: string } | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setRefreshing(true);
    loadPages(controller.signal)
      .then((list) => {
        setPages(list);
        setError(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setRefreshing(false);
      });
    return () => controller.abort();
  }, [attempt]);

  const items = useMemo(() => (pages ? flattenMemory(pages) : []), [pages]);
  const shown = limit ? [...items].sort((a, b) => (b.savedOn ?? "").split(".").reverse().join("").localeCompare((a.savedOn ?? "").split(".").reverse().join(""))).slice(0, limit) : items;

  const writeBody = useCallback(async (item: FlatMemoryItem, nextBody: string) => {
    setBusy(item.key);
    setFailure(null);
    try {
      const response = nextBody
        ? await fetch(`${API}/${encodeURIComponent(item.pageId)}`, { method: "PATCH", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ body: nextBody }) })
        : await fetch(`${API}/${encodeURIComponent(item.pageId)}`, { method: "DELETE", credentials: "include" });
      if (!response.ok) throw new Error("MEMORY_WRITE_FAILED");
      setPages((current) => (nextBody ? current?.map((page) => (page.id === item.pageId ? { ...page, body: nextBody } : page)) : current?.filter((page) => page.id !== item.pageId)) ?? null);
      setEditing(null);
      setConfirming(null);
    } catch {
      setFailure(item.key);
    } finally {
      setBusy(null);
    }
  }, []);

  const bodyOf = (item: FlatMemoryItem) => pages?.find((page) => page.id === item.pageId)?.body ?? "";

  if (error) return <InlineError onRetry={() => { setError(false); setAttempt((value) => value + 1); }} />;
  if (!pages) return <SkeletonRows count={limit ? 4 : 8} variant="compact" />;
  if (!items.length) return <EmptyLine text={'העוזר עוד לא שמר דבר. כשתגידו לו "תזכור…" זה יופיע כאן.'} />;

  const groups = limit ? [{ group: null, rows: shown }] : MEMORY_GROUP_ORDER.map((group) => ({ group, rows: shown.filter((item) => item.group === group) })).filter((entry) => entry.rows.length);

  return (
    <div className="space-y-4">
      {refreshing ? <RefreshingHint className="px-3" /> : null}
      {groups.map(({ group, rows }) => (
        <section key={group ?? "all"} aria-label={group ? MEMORY_GROUP_LABELS[group] : "נשמר לאחרונה"}>
          {group ? (
            <h2 className="flex items-baseline gap-1.5 border-b px-3 pb-1.5 text-[15px] font-semibold">
              {MEMORY_GROUP_LABELS[group]}
              <span className="num text-[13px] font-normal text-muted-foreground">({rows.length})</span>
            </h2>
          ) : null}
          <ul className="divide-y">
            {rows.map((item) => (
              <li key={item.key} className="px-3 py-2 text-[14px] leading-5">
                {editing?.key === item.key ? (
                  <form
                    className="flex flex-col gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      try {
                        void writeBody(item, replaceMemoryLine(bodyOf(item), item.line, editing.text));
                      } catch {
                        setFailure(item.key);
                      }
                    }}
                  >
                    <textarea
                      value={editing.text}
                      onChange={(event) => setEditing({ key: item.key, text: event.target.value })}
                      aria-label="עריכת הפריט"
                      rows={2}
                      maxLength={800}
                      className={cn("w-full rounded-md border bg-background px-3 py-2 text-[16px] lg:text-[14px]", tokens.focusRing)}
                    />
                    <div className="flex gap-2">
                      <Button type="submit" size="sm" disabled={busy === item.key || !editing.text.trim()}>שמירה</Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}>ביטול</Button>
                    </div>
                  </form>
                ) : (
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <p className="min-w-0 flex-1 basis-60">
                      <bdi>{item.text}</bdi>
                      {item.group === "terms" ? <span className="text-muted-foreground"> · {item.pageTitle}</span> : null}
                    </p>
                    <span className="shrink-0 text-[12px] text-ink-3">
                      {item.savedOn ? <>נשמר <bdi dir="ltr" className="num">{shortDay(item.savedOn)}</bdi></> : null}
                    </span>
                    {confirming === item.key ? (
                      <span className="flex shrink-0 items-center gap-1 text-[13px]">
                        <span className="text-muted-foreground">למחוק?</span>
                        <button type="button" disabled={busy === item.key} onClick={() => void writeBody(item, removeMemoryLine(bodyOf(item), item.line))} className={cn("rounded px-1.5 text-late hover:underline", tokens.focusRing)}>מחיקה</button>
                        <button type="button" onClick={() => setConfirming(null)} className={cn("rounded px-1.5 hover:underline", tokens.focusRing)}>ביטול</button>
                      </span>
                    ) : (
                      <span className="flex shrink-0 items-center gap-1 text-[13px]">
                        <button type="button" onClick={() => { setConfirming(null); setEditing({ key: item.key, text: item.text }); }} className={cn("rounded px-1.5 text-primary hover:underline", tokens.focusRing)}>עריכה</button>
                        <button type="button" onClick={() => { setEditing(null); setConfirming(item.key); }} className={cn("rounded px-1.5 text-muted-foreground hover:text-foreground hover:underline", tokens.focusRing)}>מחיקה</button>
                      </span>
                    )}
                  </div>
                )}
                {failure === item.key ? <p role="alert" className="pt-1 text-[12px] text-late">לא הצלחנו לשמור. נסו שוב.</p> : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {limit && items.length > shown.length ? (
        <p className="px-3 text-[13px]">
          <Link href="/account/memory" onClick={onNavigate} className="text-primary hover:underline">כל מה שהעוזר זוכר ({items.length}) ›</Link>
        </p>
      ) : null}
    </div>
  );
}
