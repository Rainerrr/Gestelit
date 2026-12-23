import { useId } from "react";

/** A stack of bending signatures. The reversed curve at the fold is the edge of each sheet. */
export function SheetRibbon() {
  const id = useId().replace(/:/g, "");
  return (
    <svg className="sheet-ribbon" aria-hidden="true" viewBox="0 0 230 234" preserveAspectRatio="none" fill="none">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2=".48">
          <stop stopColor="#8651f5" stopOpacity=".35" />
          <stop offset=".38" stopColor="#c59fff" />
          <stop offset=".58" stopColor="#9a51ea" />
          <stop offset=".85" stopColor="#8243e0" />
          <stop offset="1" stopColor="#d6a7ff" />
        </linearGradient>
      </defs>
      {Array.from({ length: 36 }, (_, i) => (
        <path key={i} stroke={`url(#${id})`} strokeWidth=".85" opacity={.82 - i * .017}
          d={`M-15 ${125 - i * 2.1} C60 ${-65 + i * 5}, 118 ${245 - i * 4}, 249 ${17 + i * 3} L245 ${38 + i * 3} C134 ${240 - i * 2.8}, 37 ${-25 + i * 6}, -15 ${154 - i * 1.8}`} />
      ))}
    </svg>
  );
}
