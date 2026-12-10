"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Check, Download, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { tokens } from "@/components/kit/tokens";
import * as display from "@/lib/format/display";

/**
 * "הורדה לאקסל", unmistakable (owner feedback 10 Dec 2026): every table and chart in an answer ends in this card —
 * the Excel mark, the Hebrew file name, the dataset size (rows × columns) and one filled button. The button is a
 * real `<a href download>` (works without script); with script the download is fetched here so it can show
 * progress, then success ("הורד ✓") or failure ("לא הורד · נסו שוב"). The file name shown after a download is the
 * one the server sent (Content-Disposition), so the card never claims a name the file does not have.
 */

export function ExcelMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("h-8 w-8 shrink-0", className)}>
      <rect x="1" y="1" width="22" height="22" rx="5" className="fill-[#107C41] dark:fill-[#2F9E62]" />
      <path d="M7.2 7h2.6l2.2 3.6L14.2 7h2.6l-3.5 5 3.6 5h-2.6L12 13.4 9.7 17H7.1l3.6-5z" className="fill-white" />
    </svg>
  );
}

/** "שיחות לפי נציג 4–10.12.2026.xlsx": the dates and ".xlsx" in one LTR isolate, so they never split or flip. */
function FileName({ name }: { name: string }) {
  const match = /^(.*?)\s*([\d.–-]+(?:\s*[\d.–-]+)*\.xlsx)$/.exec(name);
  if (!match) return <bdi>{name}</bdi>;
  return <>{match[1]} <bdi dir="ltr" className="[overflow-wrap:anywhere]">{match[2]}</bdi></>;
}

type State = { status: "idle" | "downloading" | "done" | "error"; progress: number | null; savedAs?: string };

/** The server's file name from Content-Disposition (filename* first: it carries the Hebrew). */
export function filenameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim());
    } catch {
      // fall through to the plain name
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain ? plain[1].trim() : null;
}

async function fetchWithProgress(href: string, onProgress: (fraction: number | null) => void, signal: AbortSignal) {
  const response = await fetch(href, { credentials: "include", signal, cache: "no-store" });
  if (!response.ok) throw new Error(String(response.status));
  const total = Number(response.headers.get("content-length")) || null;
  const name = filenameFromDisposition(response.headers.get("content-disposition"));
  const reader = response.body?.getReader();
  if (!reader) return { blob: await response.blob(), name };
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    onProgress(total ? Math.min(1, received / total) : null);
  }
  return { blob: new Blob(chunks as BlobPart[], { type: response.headers.get("content-type") ?? "application/octet-stream" }), name };
}

export function ExportCard({ href, filename, rows, columns, note, className, compact }: {
  href: string;
  /** The Hebrew file name the server will send (shown before the download). */
  filename: string;
  rows: number;
  columns: number;
  /** One muted line under the size ("מתעדכן בכל הורדה"). */
  note?: string | null;
  className?: string;
  /** Phone / narrow: the button drops its long label. */
  compact?: boolean;
}) {
  const [state, setState] = useState<State>({ status: "idle", progress: null });
  const controller = useRef<AbortController | null>(null);
  const reset = useRef<number | null>(null);
  useEffect(() => () => {
    controller.current?.abort();
    if (reset.current) window.clearTimeout(reset.current);
  }, []);

  const handleClick = async (event: MouseEvent<HTMLAnchorElement>) => {
    // Modified clicks (new tab, save as) keep the browser's own behaviour.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || typeof fetch !== "function") return;
    event.preventDefault();
    if (state.status === "downloading") return;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setState({ status: "downloading", progress: null });
    try {
      const { blob, name } = await fetchWithProgress(href, (progress) => setState((previous) => (previous.status === "downloading" ? { ...previous, progress } : previous)), abort.signal);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = name ?? filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      setState({ status: "done", progress: 1, savedAs: name ?? filename });
      if (reset.current) window.clearTimeout(reset.current);
      reset.current = window.setTimeout(() => setState((previous) => (previous.status === "done" ? { ...previous, status: "idle" } : previous)), 4000);
    } catch {
      if (abort.signal.aborted) return;
      setState({ status: "error", progress: null });
    }
  };

  const size = `${display.countNoun(rows, "שורה אחת", "שורות")} × ${display.countNoun(columns, "עמודה אחת", "עמודות")}`;
  const shownName = state.savedAs ?? filename;
  const busy = state.status === "downloading";
  const label = state.status === "downloading"
    ? state.progress === null ? "מוריד…" : `מוריד… ${Math.round(state.progress * 100)}%`
    : state.status === "done" ? "הורד" : state.status === "error" ? "לא הורד · נסו שוב" : compact ? "אקסל" : "הורדה לאקסל";

  return (
    <div className={cn("relative flex items-center gap-3 overflow-hidden rounded-md border bg-sunken/60 px-3 py-2", className)} data-export-card>
      <ExcelMark />
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 break-words text-[13px] font-medium leading-5" title={shownName}><FileName name={shownName} /></p>
        <p className="num text-[12px] leading-4 text-muted-foreground">
          {size}
          {note ? <> · {note}</> : null}
        </p>
      </div>
      <a
        href={href}
        download={filename}
        onClick={(event) => void handleClick(event)}
        aria-label="הורדה ל-Excel"
        aria-busy={busy || undefined}
        aria-live="polite"
        className={cn(
          "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium transition-colors duration-150",
          state.status === "done" ? "bg-ok-tint text-ok" : state.status === "error" ? "border border-late/40 bg-card text-late" : "bg-primary-fill text-primary-fill-foreground hover:bg-primary-fill/90",
          busy && "cursor-progress",
          tokens.focusRing,
        )}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden /> : state.status === "done" ? <Check className="h-4 w-4" aria-hidden /> : <Download className="h-4 w-4" aria-hidden />}
        <span>{label}</span>
      </a>
      {busy ? (
        <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 bg-primary/15">
          <span
            className={cn("block h-full bg-primary transition-[width] duration-200", state.progress === null && "w-1/3 animate-pulse")}
            style={state.progress === null ? undefined : { width: `${Math.max(4, state.progress * 100)}%` }}
          />
        </span>
      ) : null}
    </div>
  );
}
