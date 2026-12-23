import { useId } from "react";

/** Each tick represents one percent of all open orders. Never show a ratio without a valid denominator. */
export function StageWheel({ share }: { share: number | null }) {
  const prefix = useId().replace(/:/g, "");
  if (share === null) return null;
  const amount = Math.max(0, Math.min(100, share));
  return (
    <svg viewBox="0 0 220 220" className="stage-wheel" aria-hidden="true">
      <defs>
        <linearGradient id={prefix} x1=".1" x2=".85" y1="0" y2="1">
          <stop stopColor="#b564f3"/><stop offset=".43" stopColor="#7c37c9"/><stop offset="1" stopColor="#522194"/>
        </linearGradient>
      </defs>
      <g transform="rotate(-90 110 110)" fill="none">
        <circle cx="110" cy="110" r="90" stroke="var(--wheel-track)" strokeWidth="21" />
        {amount > 0 && <circle cx="110" cy="110" r="90" pathLength="100" stroke={`url(#${prefix})`}
          strokeWidth="21" strokeDasharray={`${amount} ${100 - amount}`} />}
        <circle cx="110" cy="110" r="90" stroke="hsl(var(--card))" strokeWidth="23" pathLength="100" strokeDasharray=".18 .82" />
        <circle cx="110" cy="110" r="73" stroke="var(--wheel-track)" />
        {amount > 0 && <circle cx="110" cy="110" r="73" pathLength="100" stroke="var(--brand)" strokeWidth="2" strokeDasharray={`${amount} ${100 - amount}`} />}
      </g>
    </svg>
  );
}
