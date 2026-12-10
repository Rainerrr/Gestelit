"use client";

import { Children, type ReactNode } from "react";
import Link from "next/link";
import { Info } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { toneText, tokens } from "@/components/kit/tokens";

/**
 * FigureStrip (admin spec §3.1): replaces every KPI card. One surface, 56px, 1px rules between figures:
 * label 12 ink-2 above, value 20/600 below, optional delta and spark. Every figure is a filter link; the active one
 * gets a 2px purple underline. Tone sits on the value text only. At most 6 figures. A structurally unavailable
 * figure is not rendered: pass `note` ("תשלומים לספקים: לא מסונכרן") instead.
 *
 * Variants: `strip` (default) · `grid` (2×N on phone, strip from md) · `line` (one muted text line) ·
 * `board` (owner board only: one row per area, see `areas`). On phone a strip becomes a 2×N grid of 64px cells.
 * `KpiStrip` / `KpiItem` are aliases kept for the sales pages.
 */

export type FigureItem = {
  key: string;
  label: string;
  value: ReactNode;
  /** Small line under the value (sales `sub`, 11px); it wraps, never truncates. */
  sub?: ReactNode;
  /** 11px delta under the value (e.g. <Delta value={8} good="up" />). */
  delta?: ReactNode;
  /** 48×14 spark at the end of the value (<Spark … width={48} height={14} />). */
  spark?: ReactNode;
  tone?: "neutral" | "danger" | "warning" | "late" | "due";
  href?: string;
  onSelect?: () => void;
  active?: boolean;
  info?: ReactNode;
  /** Exact value or explanation shown on hover. */
  title?: string;
};

export type FigureArea = {
  key: string;
  /** 80px area label ("ייצור", "מכירות"). */
  label: string;
  href?: string;
  /** 3–5 inline figures (value 15/600). */
  figures: FigureItem[];
  spark?: ReactNode;
  /** The top exception as a sentence link. */
  exception?: { text: ReactNode; href?: string } | null;
};

export type FigureStripProps = {
  items?: FigureItem[];
  variant?: "strip" | "grid" | "line" | "board";
  /** Board rows (variant="board"). */
  areas?: FigureArea[];
  loading?: boolean;
  /** Muted note at the end of the strip ("תשלומים לספקים: לא מסונכרן"). */
  note?: ReactNode;
  /** "עודכן 20:52" at the end of the strip. */
  updated?: ReactNode;
  className?: string;
  ariaLabel?: string;
};

const TONE_CLASS: Record<NonNullable<FigureItem["tone"]>, string> = {
  neutral: toneText.neutral,
  danger: toneText.danger,
  warning: toneText.warning,
  late: "text-late",
  due: "text-due",
};

function Interactive({ item, className, children }: { item: FigureItem; className: string; children: ReactNode }) {
  const label = typeof item.value === "string" || typeof item.value === "number" ? `${item.value} ${item.label}` : item.label;
  if (item.href)
    return <Link href={item.href} aria-label={label} title={item.title} aria-current={item.active ? "true" : undefined} className={cn(className, tokens.focusRing, "hover:bg-sunken")}>{children}</Link>;
  if (item.onSelect)
    return <button type="button" onClick={item.onSelect} aria-label={label} title={item.title} aria-pressed={item.active} className={cn(className, "text-start", tokens.focusRing, "hover:bg-sunken")}>{children}</button>;
  return <div className={className} title={item.title}>{children}</div>;
}

const isLongValue = (value: ReactNode) => typeof value === "string" && value.length > 9;

export function FigureStrip({ items = [], variant = "strip", areas, loading, note, updated, className, ariaLabel }: FigureStripProps) {
  const shown = items.slice(0, 6);

  if (variant === "board") return <FigureBoard areas={areas ?? []} loading={loading} className={className} ariaLabel={ariaLabel} />;

  if (variant === "line") {
    return (
      <DotSeparated ariaLabel={ariaLabel} className={cn("text-[13px] text-muted-foreground", className)}>
        {shown.map((item) => {
          const content = <><span className={cn("font-medium num", item.tone && item.tone !== "neutral" ? TONE_CLASS[item.tone] : "text-foreground")}>{loading ? "—" : <bdi>{item.value}</bdi>}</span> {item.label}</>;
          return item.href ? (
            <Link key={item.key} href={item.href} className={cn("inline-flex min-h-11 items-center gap-1 underline-offset-2 hover:underline lg:min-h-8", item.active && "text-primary underline", tokens.focusRing)}>{content}</Link>
          ) : item.onSelect ? (
            <button key={item.key} type="button" onClick={item.onSelect} aria-pressed={item.active} className={cn("inline-flex min-h-11 items-center gap-1 underline-offset-2 hover:underline lg:min-h-8", item.active && "text-primary underline", tokens.focusRing)}>{content}</button>
          ) : (
            <span key={item.key} className="inline-flex items-center gap-1">{content}</span>
          );
        })}
      </DotSeparated>
    );
  }

  const columns = shown.length;
  // Phone: always a 2×N grid of 64px cells (an odd last figure spans the row); the note is a muted line under it.
  const phoneGrid = columns > 1;
  const tail = note || updated ? (
    // md+: the tail takes the room left on the strip's row (basis 0) and truncates there, so a long note never wraps
    // onto a second row of the strip; the full text is its title.
    <div className="flex min-w-0 items-center justify-end gap-3 px-4 text-[12px] text-ink-3 max-md:col-span-2 max-md:border-t max-md:py-2 md:min-w-[6rem] md:flex-1 md:basis-0">
      {note ? <span className="min-w-0 truncate" title={typeof note === "string" ? note : undefined}>{note}</span> : null}
      {updated ? <span className="num whitespace-nowrap">{updated}</span> : null}
    </div>
  ) : null;

  return (
    <div
      aria-label={ariaLabel}
      role="group"
      className={cn(
        // figure-strip: a container, so values shrink (never truncate) when the dock or a drawer narrows the page.
        "figure-strip overflow-hidden rounded-lg border bg-card",
        // Phone: a 2×N grid of 64px cells; md+: one 56px row with 1px rules.
        phoneGrid || variant === "grid"
          ? "grid grid-cols-2 max-md:[&>*:nth-child(odd)]:border-e max-md:[&>*:nth-child(n+3)]:border-t md:flex md:flex-wrap md:divide-x md:divide-x-reverse md:divide-border"
          : "flex flex-wrap divide-x divide-x-reverse divide-border",
        className,
      )}
    >
      {shown.map((item, index) => (
        <Interactive
          key={item.key}
          item={item}
          className={cn(
            // md+: a cell never shrinks below its value (min-content), so a narrow strip wraps a figure to a second
            // row instead of letting money overlap the next figure or cutting it with an ellipsis.
            "figure-cell relative flex min-h-16 min-w-0 flex-col justify-center px-4 py-2 md:min-h-14 md:min-w-min md:max-w-[240px] md:py-1.5",
            phoneGrid ? "md:flex-1" : "flex-1",
            phoneGrid && columns % 2 === 1 && index === columns - 1 && "max-md:col-span-2 max-md:!border-e-0",
          )}
        >
          <span className="flex min-w-0 items-center gap-1 text-[12px] leading-4 text-muted-foreground">
            {/* One line, so the strip stays 56px (§3.1): a label that does not fit truncates and keeps its full text
                in the title. On the phone grid (64px cells) it may take two lines. */}
            <span className="min-w-0 max-md:line-clamp-2 md:truncate" title={item.label}>{item.label}</span>
            {item.info ? <FigureInfo info={item.info} /> : null}
          </span>
          <span className="flex min-w-0 items-center gap-2">
            {/* Long text values ("4 ימים · שיחה 2") wrap at a smaller size instead of being cut off on the phone grid. */}
            <span className={cn("figure-value whitespace-nowrap text-[18px] font-semibold leading-[26px] num xl:text-[20px]", TONE_CLASS[item.tone ?? "neutral"], isLongValue(item.value) && "figure-value-long whitespace-normal text-[15px] leading-snug [overflow-wrap:anywhere] xl:text-[17px]")}>
              {/* Its own bidi isolate: "68,128 ₪" never flips to "₪ 68,128" in the RTL strip. */}
              {loading ? "—" : <bdi>{item.value}</bdi>}
            </span>
            {/* The delta sits beside the value, not under it, so a figure with a delta keeps the 56px strip. */}
            {item.delta && !loading ? <span className="shrink-0 whitespace-nowrap text-[11px] leading-4">{item.delta}</span> : null}
            {item.spark && !loading ? <span className="shrink-0" dir="ltr">{item.spark}</span> : null}
          </span>
          {/* The meta line sits under the value (§3.1, 11px). md+: one line, so the strip keeps its 56px row (a wrapped
              second line was clipped by the strip's rounded frame); it truncates and keeps the full text as its title.
              The phone grid (64px cells) lets it wrap. */}
          {item.sub ? <span className="min-w-0 text-[11px] leading-4 text-muted-foreground md:truncate" title={typeof item.sub === "string" ? item.sub : undefined}>{item.sub}</span> : null}
          {item.active ? <span aria-hidden className="absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-primary" /> : null}
        </Interactive>
      ))}
      {tail}
    </div>
  );
}

/** Owner board (variant="board"): one row per area, an 80px label, 3–5 inline figures, a spark, the top exception. */
function FigureBoard({ areas, loading, className, ariaLabel }: { areas: FigureArea[]; loading?: boolean; className?: string; ariaLabel?: string }) {
  return (
    // figure-board: a container. Narrow (dock open at 1093): figures stay on one line and the exception moves to its
    // own line under them, so a row never wraps its numbers or truncates the sentence to a stub.
    <div role="group" aria-label={ariaLabel} className={cn("figure-board divide-y divide-border rounded-lg border bg-card", className)}>
      {areas.map((area) => (
        <div key={area.key} className="figure-board-row flex flex-col gap-1 px-4 py-2.5 md:min-h-14 md:flex-row md:items-center md:gap-4">
          {area.href ? (
            <Link href={area.href} className={cn("w-20 shrink-0 text-[13px] font-semibold hover:underline", tokens.focusRing)}>{area.label}</Link>
          ) : (
            <span className="w-20 shrink-0 text-[13px] font-semibold">{area.label}</span>
          )}
          <div className="figure-board-figures flex min-w-0 flex-wrap items-baseline gap-x-5 gap-y-1">
            {area.figures.slice(0, 5).map((figure) => {
              const body = (
                <>
                  <span className={cn("text-[15px] font-semibold num", TONE_CLASS[figure.tone ?? "neutral"])}>{loading ? "—" : <bdi>{figure.value}</bdi>}</span>
                  <span className="text-[12px] text-muted-foreground">{figure.label}</span>
                </>
              );
              return figure.href ? (
                <Link key={figure.key} href={figure.href} title={figure.title} className={cn("inline-flex items-baseline gap-1.5 whitespace-nowrap rounded hover:underline", figure.active && "underline decoration-primary decoration-2", tokens.focusRing)}>{body}</Link>
              ) : (
                <span key={figure.key} title={figure.title} className="inline-flex items-baseline gap-1.5 whitespace-nowrap">{body}</span>
              );
            })}
          </div>
          {area.spark ? <span className="shrink-0" dir="ltr">{area.spark}</span> : null}
          {area.exception ? (
            area.exception.href ? (
              <Link href={area.exception.href} className={cn("figure-board-exception min-w-0 truncate text-[13px] text-foreground hover:underline md:ms-auto", tokens.focusRing)}>{area.exception.text} ›</Link>
            ) : (
              <span className="figure-board-exception min-w-0 truncate text-[13px] text-muted-foreground md:ms-auto">{area.exception.text}</span>
            )
          ) : null}
        </div>
      ))}
    </div>
  );
}

/**
 * A wrapping inline list with "·" separators drawn in CSS (not characters): a separator is the leading part of each
 * item, and the first item of every line has it clipped off, so no line ever starts or ends with "·".
 */
export function DotSeparated({ children, className, ariaLabel }: { children: ReactNode; className?: string; ariaLabel?: string }) {
  const items = Children.toArray(children).filter(Boolean);
  return (
    <div aria-label={ariaLabel} role={ariaLabel ? "group" : undefined} className={cn("overflow-hidden", className)}>
      <ul className="-ms-4 flex flex-wrap items-center">
        {items.map((child, index) => (
          <li
            key={index}
            className="relative inline-flex min-w-0 items-center ps-4 before:absolute before:start-[7px] before:top-1/2 before:h-[3px] before:w-[3px] before:-translate-y-1/2 before:rounded-full before:bg-current before:opacity-60 before:content-['']"
          >
            {child}
          </li>
        ))}
      </ul>
    </div>
  );
}

function FigureInfo({ info }: { info: ReactNode }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <span
          role="button"
          tabIndex={0}
          aria-label="מידע"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
          className="inline-flex rounded-full text-ink-3"
        >
          <Info className="h-3 w-3" />
        </span>
      </PopoverTrigger>
      <PopoverContent dir="rtl" className="max-w-xs text-[13px] leading-5">{info}</PopoverContent>
    </Popover>
  );
}

/* ---------- Sales aliases (spec §1.7) ---------- */
export type KpiItem = FigureItem;
export type KpiStripProps = FigureStripProps;
export const KpiStrip = FigureStrip;
