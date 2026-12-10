"use client";
import { Fragment, type ReactNode } from "react";
import { slugify } from "@/lib/ai/memory/core";
import { cn } from "@/lib/utils";

type Props = { body: string; existing: Set<string>; onOpenLink: (title: string) => void };

const INLINE = /(\[\[[^[\]|#\n]{1,120}(?:\|[^\]\n]{0,120})?\]\]|\*\*[^*\n]+\*\*)/g;

/** A small Markdown view for memory pages: headings, bullets, bold and clickable [[links]]. */
export const MemoryMarkdown = ({ body, existing, onOpenLink }: Props) => {
  const renderInline = (text: string): ReactNode =>
    text.split(INLINE).map((part, index) => {
      const link = /^\[\[([^[\]|#\n]{1,120})(?:\|([^\]\n]{0,120}))?\]\]$/.exec(part);
      if (link) {
        const target = link[1].trim();
        const written = existing.has(slugify(target));
        return (
          <button
            key={index}
            type="button"
            onClick={() => onOpenLink(target)}
            title={written ? `פתיחת הדף ${target}` : `הדף ${target} עדיין לא נכתב. לחיצה תיצור אותו`}
            className={cn(
              "rounded-sm px-0.5 underline underline-offset-4 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600",
              written ? "text-blue-700 decoration-blue-700/40" : "text-muted-foreground decoration-dashed",
            )}
          >
            {(link[2] ?? "").trim() || target}
          </button>
        );
      }
      if (part.startsWith("**") && part.endsWith("**")) return <strong key={index} className="font-semibold">{part.slice(2, -2)}</strong>;
      return <Fragment key={index}>{part}</Fragment>;
    });

  const blocks: ReactNode[] = [];
  let bullets: string[] = [];
  const flush = () => {
    if (!bullets.length) return;
    const items = bullets;
    bullets = [];
    blocks.push(
      <ul key={`ul-${blocks.length}`} className="space-y-1.5">
        {items.map((item, index) => {
          const dated = /^(\d{2}\.\d{2}\.\d{4}):\s*(.*)$/.exec(item);
          return (
            <li key={index} className="flex gap-2 leading-6">
              <span aria-hidden className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-muted-foreground" />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {dated ? (
                  <>
                    <bdi dir="ltr" className="me-2 text-xs tabular-nums text-muted-foreground">{dated[1]}</bdi>
                    {renderInline(dated[2])}
                  </>
                ) : (
                  renderInline(item)
                )}
              </span>
            </li>
          );
        })}
      </ul>,
    );
  };
  (body ?? "").split("\n").forEach((raw, index) => {
    const line = raw.trimEnd();
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    if (bullet) {
      bullets.push(bullet[1]);
      return;
    }
    flush();
    if (!line.trim()) return;
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push(
        <h3 key={index} className={cn("font-semibold", heading[1].length === 1 ? "text-base" : "text-sm")}>
          {renderInline(heading[2])}
        </h3>,
      );
      return;
    }
    blocks.push(
      <p key={index} className="leading-6 [overflow-wrap:anywhere]">
        {renderInline(line)}
      </p>,
    );
  });
  flush();
  if (!blocks.length) return <p className="text-sm text-muted-foreground">הדף ריק. אפשר לערוך ולהוסיף מידע, או לבקש מה-AI לשמור כאן.</p>;
  return <div className="space-y-3 text-sm">{blocks}</div>;
};
