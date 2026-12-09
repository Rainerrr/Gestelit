"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { Info } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { toneText, tokens } from "./tokens";

/**
 * KPI strip (spec §3.3). `strip` = one surface with vertical dividers; `grid` = 2×2 on phone, strip from md;
 * `line` = one muted 13px text line. Items with href/onSelect are real links/buttons with a focus ring.
 */

export type KpiItem = {
  key: string;
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: "neutral" | "danger" | "warning";
  href?: string;
  onSelect?: () => void;
  active?: boolean;
  info?: ReactNode;
};

export type KpiStripProps = { items: KpiItem[]; variant?: "strip" | "grid" | "line"; loading?: boolean; className?: string; ariaLabel?: string };

function Interactive({ item, className, children }: { item: KpiItem; className: string; children: ReactNode }) {
  const label = typeof item.value === "string" || typeof item.value === "number" ? `${item.value} ${item.label}` : item.label;
  if (item.href)
    return <Link href={item.href} aria-label={label} aria-current={item.active ? "true" : undefined} className={cn(className, tokens.focusRing, "hover:bg-accent/60")}>{children}</Link>;
  if (item.onSelect)
    return <button type="button" onClick={item.onSelect} aria-label={label} aria-pressed={item.active} className={cn(className, "text-start", tokens.focusRing, "hover:bg-accent/60")}>{children}</button>;
  return <div className={className}>{children}</div>;
}

export function KpiStrip({ items, variant = "strip", loading, className, ariaLabel }: KpiStripProps) {
  const shown = items.slice(0, 5);

  if (variant === "line") {
    return (
      <p aria-label={ariaLabel} className={cn("flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] text-muted-foreground", className)}>
        {shown.map((item, index) => {
          const content = <><span className="font-medium tabular-nums text-foreground">{loading ? "—" : item.value}</span> {item.label}</>;
          return (
            <span key={item.key} className="inline-flex items-center gap-1.5">
              {index > 0 ? <span aria-hidden>·</span> : null}
              {item.href ? (
                <Link href={item.href} className={cn("inline-flex min-h-11 items-center gap-1 underline-offset-2 hover:underline", item.active && "text-primary underline", tokens.focusRing)}>{content}</Link>
              ) : item.onSelect ? (
                <button type="button" onClick={item.onSelect} aria-pressed={item.active} className={cn("inline-flex min-h-11 items-center gap-1 underline-offset-2 hover:underline", item.active && "text-primary underline", tokens.focusRing)}>{content}</button>
              ) : (
                <span className="inline-flex items-center gap-1">{content}</span>
              )}
            </span>
          );
        })}
      </p>
    );
  }

  const columns = shown.length;
  return (
    <Card
      aria-label={ariaLabel}
      role="group"
      className={cn(
        "overflow-hidden rounded-lg shadow-none",
        // A strip of 4–5 tiles becomes the 2×2 grid on phone (no horizontal scroller besides the period row).
        variant === "grid" || columns > 3
          ? "grid grid-cols-2 divide-border max-md:[&>*:nth-child(odd)]:border-e max-md:[&>*:nth-child(n+3)]:border-t md:flex md:divide-x md:divide-x-reverse"
          : "flex divide-x divide-x-reverse divide-border",
        className,
      )}
    >
      {shown.map((item) => (
        <Interactive
          key={item.key}
          item={item}
          className={cn(
            "relative flex min-h-[76px] min-w-0 flex-col justify-center gap-0.5 px-4 py-3",
            variant === "strip" && columns <= 3 ? "flex-1" : "md:flex-1",
            columns === 5 && variant === "strip" && "max-md:last:col-span-2",
          )}
        >
          <span className={cn(tokens.kpiValue, toneText[item.tone ?? "neutral"], "truncate")}>{loading ? "—" : item.value}</span>
          <span className="flex items-center gap-1 text-[12px] text-muted-foreground">
            <span className="truncate">{item.label}</span>
            {item.info ? <KpiInfo info={item.info} /> : null}
          </span>
          {item.sub ? <span className="truncate text-[12px] text-muted-foreground">{item.sub}</span> : null}
          {item.active ? <span aria-hidden className="absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-primary" /> : null}
        </Interactive>
      ))}
    </Card>
  );
}

function KpiInfo({ info }: { info: ReactNode }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <span
          role="button"
          tabIndex={0}
          aria-label="מידע"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
          className="inline-flex rounded-full"
        >
          <Info className="h-3 w-3" />
        </span>
      </PopoverTrigger>
      <PopoverContent dir="rtl" className="max-w-xs text-[13px] leading-5">{info}</PopoverContent>
    </Popover>
  );
}
