import { cn } from "@/lib/utils";

/** Assistant actions share the same paired spark on mobile and desktop. */
export function PressMark({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 32 32" className={cn("press-mark size-6", className)} fill="currentColor">
      <path d="M14 3c1 0 1.35.75 1.55 1.6C17.05 12 19 14 26.4 15.45a1.57 1.57 0 0 1 0 3.1C19 20 17 22 15.55 29.4a1.57 1.57 0 0 1-3.1 0C11 22 9 20 1.6 18.55a1.57 1.57 0 0 1 0-3.1C9 14 11 12 12.45 4.6 12.65 3.75 13 3 14 3Z" />
      <path d="M26 0q.75 0 1.1 1.55Q27.8 5 31 5.2q2 .8 0 1.6Q27.8 7 27 10.5q-1 3-2 0Q24.2 7 21 6.8q-2-.8 0-1.6Q24.2 5 25 1.55 25.25 0 26 0Z" opacity=".78"/>
    </svg>
  );
}

const shapes = {
  lateJobs: <><path d="M4 18V7l7-4 7 4v3M4 7l7 4 7-4m-7 4v5M4 18l5 3"/><circle cx="16.5" cy="16.5" r="5.5"/><path d="M16.5 13.5v3.4l2 1.2"/></>,
  malfunctions: <><path d="M15 4a6 6 0 0 0-7 7L3 16a3.5 3.5 0 0 0 5 5l5-5a6 6 0 0 0 7-7l-4 4-5-5Z"/><path d="m18 2 1 2 2 1-2 1-1 2-1-2-2-1 2-1Z" fill="currentColor" stroke="none"/></>,
  dueToday: <><path d="M2 6h12v12H9m-5 0H2v-3m0-6h6m-6 3h4m8-3h4l4 5v4h-2m-6 0h1"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="18" r="2.5"/></>,
  followUps: <><path d="M6 16H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-5l-5 4z"/><path d="M6 8h8m-8 4h5m11-4v10a2 2 0 0 1-2 2h-7"/></>,
  toRelease: <><path d="M4 8l8-5 8 5-8 5zM4 12l8 5 8-5M4 16l8 5 8-5"/></>,
  debtWeek: <><path d="M5 3h14v18l-3-2-4 2-4-2-3 2zm4 5h6m-6 4h3"/><circle cx="16" cy="13" r="1" fill="currentColor"/></>,
  trend: <><path d="M3 18V6m0 12h18M7 14l4-5 3 2 6-7m-4 0h4v4"/></>,
  quote: <><path d="M5 20V4h11l3 3v5M8 8h6m-6 4h3M5 20h4m5-3 6-6 2 2-6 6-3 1z"/></>,
  home: <><path d="M3 10l9-7 9 7v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="M8 16v-2m4 2v-6m4 6v-4"/></>,
  team: <><circle cx="9" cy="8" r="4"/><path d="M2 20v-1a6 5 0 0 1 6-5h2a6 5 0 0 1 6 5v1m0-16a4 4 0 0 1 0 8m2 2q4 1 4 6"/></>,
};
export type PressSymbol = keyof typeof shapes;

export function PressIcon({ name, className }: { name: PressSymbol; className?: string }) {
  return <svg aria-hidden viewBox="0 0 24 24" className={cn("size-5 shrink-0", className)} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{shapes[name]}</svg>;
}
