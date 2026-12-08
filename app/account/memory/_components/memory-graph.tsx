"use client";
import { useMemo } from "react";
import type { MemoryGraph } from "@/lib/ai/memory/core";
import { KIND_DOT_FILL } from "./memory-kinds";

const WIDTH = 800;
const HEIGHT = 520;

/** Deterministic force layout (no randomness, no dependencies): nodes start on a circle, links pull, nodes push. */
export const layoutGraph = (graph: MemoryGraph) => {
  const count = graph.nodes.length;
  const index = new Map(graph.nodes.map((node, position) => [node.slug, position]));
  const points = graph.nodes.map((_, position) => {
    const angle = (2 * Math.PI * position) / Math.max(1, count);
    const radius = 160 + (position % 3) * 30;
    return { x: WIDTH / 2 + radius * Math.cos(angle), y: HEIGHT / 2 + radius * Math.sin(angle) };
  });
  const edges = graph.edges.flatMap((edge) => {
    const a = index.get(edge.from);
    const b = index.get(edge.to);
    return a === undefined || b === undefined ? [] : [[a, b] as const];
  });
  const rounds = count > 150 ? 60 : 180;
  const ideal = Math.max(40, Math.min(110, Math.sqrt((WIDTH * HEIGHT) / Math.max(1, count)) * 0.8));
  for (let round = 0; round < rounds; round += 1) {
    const cool = 1 - round / rounds;
    const move = points.map(() => ({ x: 0, y: 0 }));
    for (let a = 0; a < count; a += 1) {
      for (let b = a + 1; b < count; b += 1) {
        const dx = points[a].x - points[b].x || 0.01;
        const dy = points[a].y - points[b].y || 0.01;
        const dist2 = Math.max(1, dx * dx + dy * dy);
        const push = (ideal * ideal) / dist2;
        move[a].x += dx * push * 0.05;
        move[a].y += dy * push * 0.05;
        move[b].x -= dx * push * 0.05;
        move[b].y -= dy * push * 0.05;
      }
    }
    for (const [a, b] of edges) {
      const dx = points[b].x - points[a].x;
      const dy = points[b].y - points[a].y;
      const dist = Math.max(1, Math.hypot(dx, dy));
      const pull = (dist - ideal) / dist / 4;
      move[a].x += dx * pull;
      move[a].y += dy * pull;
      move[b].x -= dx * pull;
      move[b].y -= dy * pull;
    }
    points.forEach((point, position) => {
      point.x += (move[position].x + (WIDTH / 2 - point.x) * 0.01) * cool;
      point.y += (move[position].y + (HEIGHT / 2 - point.y) * 0.01) * cool;
      point.x = Math.min(WIDTH - 40, Math.max(40, point.x));
      point.y = Math.min(HEIGHT - 24, Math.max(16, point.y));
    });
  }
  return { points, edges };
};

type Props = { graph: MemoryGraph; selectedSlug: string | null; onOpen: (title: string) => void };

export const MemoryGraphView = ({ graph, selectedSlug, onOpen }: Props) => {
  const { points, edges } = useMemo(() => layoutGraph(graph), [graph]);
  if (!graph.nodes.length) return <p className="p-6 text-sm text-muted-foreground">אין עדיין דפים להצגה במפה.</p>;
  return (
    <figure className="m-0">
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label="מפת הקשרים בין דפי הזיכרון" className="h-auto w-full touch-manipulation">
        <g className="stroke-border" strokeWidth={1}>
          {edges.map(([a, b], position) => (
            <line key={position} x1={points[a].x} y1={points[a].y} x2={points[b].x} y2={points[b].y} />
          ))}
        </g>
        {graph.nodes.map((node, position) => {
          const point = points[position];
          const ghost = node.kind === "ghost";
          const selected = node.slug === selectedSlug;
          const label = node.title.length > 18 ? `${node.title.slice(0, 17)}…` : node.title;
          return (
            <g
              key={node.slug}
              role="button"
              tabIndex={0}
              aria-label={ghost ? `${node.title}, דף שעדיין לא נכתב` : node.title}
              onClick={() => onOpen(node.title)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onOpen(node.title);
                }
              }}
              className="cursor-pointer focus:outline-none [&:focus-visible>circle]:stroke-blue-600"
            >
              <circle
                cx={point.x}
                cy={point.y}
                r={node.kind === "about_me" ? 8 : ghost ? 5 : 6}
                className={node.kind === "ghost" ? "fill-background stroke-muted-foreground" : `${KIND_DOT_FILL[node.kind]} ${selected ? "stroke-blue-700" : "stroke-background"}`}
                strokeWidth={selected ? 3 : 1.5}
                strokeDasharray={ghost ? "2 2" : undefined}
              />
              <text x={point.x} y={point.y + 20} textAnchor="middle" className={ghost ? "fill-muted-foreground text-[11px]" : "fill-foreground text-[11px]"}>
                {label}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption className="mt-2 text-xs text-muted-foreground">לחיצה על נקודה פותחת את הדף. נקודה מקווקוות היא דף שמקושר אך עדיין לא נכתב.</figcaption>
    </figure>
  );
};
