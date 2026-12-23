import type { LucideIcon } from "lucide-react";
import { PressMark } from "@/components/kit/press-icons";
import { cn } from "@/lib/utils";

// A common 24-unit grid. Square terminals echo the cuts in the Gestelit mark.
const dies: Record<string, string> = {
  today: "M3 4h18v16H3z M3 9h18 M10 9v11 M14 13h4m-4 3h2",
  weekly: "M4 5h16v16H4zM4 10h16M8 3v4m8-4v4M8 14h2m4 0h2m-8 3h2",
  production: "M2 19h20M4 19v-8h16v8M6 11V5h12v6M8 19v-4h8v4M14 8h2M2 11h20",
  sales: "M3 20V4h18v16zM8 4v16M1.5 8h3m-3 4h3m-3 4h3M12 9h5m-5 4h3",
  purchasing: "M3 7h18v13H3zM7 7l2-4h6l2 4M3 11h18M10 15h4",
  people: "M14 21v-2a6 6 0 0 0-12 0v2m10-14a4 4 0 1 0-8 0 4 4 0 0 0 8 0m3-4a4 4 0 0 1 0 8m1 3a6 6 0 0 1 6 6v1",
  settings: "M3 6h5m5 0h8M3 12h11m5 0h2M3 18h3m5 0h10M8 4h5v4H8zm6 6h5v4h-5zM6 16h5v4H6z",
  jobs: "m2 8 10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5",
  alerts: "M3 17h18l-2-3v-4a7 7 0 1 0-14 0v4zM10 20q2 3 4 0M12 1v2",
  clients: "M4 20V5l12-2v17M2 20h20M16 9h5v11M8 8h1m3 0h.5M8 12h1m3 0h.5M9 20v-4h2v4",
  activity: "M4 4h16v17H4zM8 2v4m8-4v4M8 11l2 2 3-4m2 2h2m-9 6h9",
  more: "M4 4h6v6H4zm10 0h6v6h-6zM4 14h6v6H4zm10 0h6v6h-6z",
};

export function NavGlyph({ name, fallback: Icon, className }: { name: string; fallback?: LucideIcon; className?: string }) {
  if (name === "ask") return <PressMark className={cn("text-primary", className)} />;
  const d = dies[name === "team" ? "people" : name];
  if (!d) return Icon ? <Icon aria-hidden className={className} strokeWidth={1.65} /> : null;
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("size-5 shrink-0",className)} fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="square" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

/** Single-ink version of the interlocking letters for the navigation masthead. */
export function PrintSignature({ compact = false }: { compact?: boolean }) {
  return <span data-brand-logo aria-hidden className="print-signature">
    <svg viewBox="0 0 30 40" width="25" height="34" fill="currentColor">
      <path d="M16 1h10v18H16v-5h-2v5H4v-8q0-4 4-4h8zM4 21h10v5h2v-5h10v13q0 5-5 5H8q-4 0-4-4v-6h10v3h2v-4H4z"/>
    </svg>
    {compact ? null : <b dir="ltr">Gestelit</b>}
  </span>;
}
