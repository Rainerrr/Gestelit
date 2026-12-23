import { useId } from "react";

/** The assistant's folding sheet. A separate mark from the Gestelit company logo. */
export function AssistantSignal() {
  const id = useId();
  return (
    <svg viewBox="0 0 48 48" width="40" height="40" aria-hidden="true" className="assistant-signal">
      <defs>
        <linearGradient id={id} x1="0%" y1="0%" x2="74%" y2="86%">
          <stop stopColor="#edc9ff" />
          <stop offset=".34" stopColor="#b382ff" />
          <stop offset=".78" stopColor="#7330b8" />
          <stop offset="1" stopColor="#4a167b" />
        </linearGradient>
      </defs>
      {Array.from({ length: 4 }, (_, i) => (
        <g key={i} transform={`rotate(${90 * i} 24 24)`}>
          <path fill={`url(#${id})`} d="M22 18C20 12 17 8 11 7Q15 2 23 2C30 2 34 7 34 13L28 22C30 17 28 11 24 9Z" />
          <path fill="#fff" opacity=".36" d="M24 9Q30 13 28 22L26 19Z" />
        </g>
      ))}
    </svg>
  );
}

/** Contour lines behind the source context, never a quantitative graph. */
export function SheetContours() {
  return (
    <svg className="sheet-contours" aria-hidden viewBox="0 0 340 140" fill="none" preserveAspectRatio="none">
      {Array.from({ length: 20 }, (_, i) => (
        <path key={i} stroke="currentColor" strokeWidth=".8"
          d={`M-2 ${18 + i * 5} C48 ${-20 + i * 3},74 ${120 + i * 2},140 ${88 + i * 4} S252 ${106 + i * 6},364 ${27 + i * 4}`} />
      ))}
    </svg>
  );
}
