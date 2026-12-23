"use client";

import "./stage-selector.css";

/** One local choice, with submission left to the calling screen. */
export function StageSelector({ points, value, onChange }: {
  points: Array<{ label: string; count: number }>;
  value: string;
  onChange: (label: string) => void;
}) {
  const max = Math.max(1, ...points.map(({ count }) => count));
  return (
    <ol className="stage-ledger">
      {points.map(({ label, count }, index) => (
        <li key={label}>
          <button type="button" aria-label={`בחירת ${label} לפירוט`} aria-pressed={label === value} onClick={() => onChange(label)}>
            <bdi>{label}</bdi>
            <span aria-hidden className="stage-axis">
              <i style={{ width: `${100 * count / max}%`, animationDelay: Math.min(index * 32, 220) + "ms" }} />
            </span>
            <strong className="num">{count.toLocaleString("he-IL")}</strong>
          </button>
        </li>
      ))}
    </ol>
  );
}
