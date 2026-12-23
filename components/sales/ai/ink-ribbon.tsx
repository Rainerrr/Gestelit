import { useId } from "react";

/** Curved ink contours, clipped to the left of the current account or question desk. */
export function InkRibbon() {
  const id = useId();
  return (
    <svg viewBox="0 0 480 240" className="directory-ribbon" aria-hidden fill="none" preserveAspectRatio="xMinYMid slice">
      <defs>
        <linearGradient id={id + "fold"} x1=".2" y1="0" x2=".5" y2="1">
          <stop stopColor="#f9ccff" /><stop offset=".3" stopColor="#b287fe" />
          <stop offset=".7" stopColor="#6529cb" /><stop offset="1" stopColor="#301270" />
        </linearGradient>
        <linearGradient id={id + "face"} x1="0" y1=".35" x2="1" y2=".45">
          <stop stopColor="#febbfc" /><stop offset=".41" stopColor="#ba73ff" />
          <stop offset=".73" stopColor="#7035d6" /><stop offset="1" stopColor="#381571" />
        </linearGradient>
      </defs>
      <g className="directory-ink">
        <path d="M-16 26C116 -21 104 218 302 102Q400 39 490 98V250H-16Z" fill={"url(#"+id+"fold)"} opacity=".6"/>
        <path d="M-16 150C172 -10 219 245 480 74V245H-16Z" fill={"url(#"+id+"fold)"}/>
        <path d="M-16 202C148 112 112 -12 206 69S343 205 499 155V250H-16Z" fill={"url(#"+id+"face)"} />
        {Array.from({ length: 26 }, (_, i) => (
          <path key={i} d={`M-15 ${204+i*2}C${147-i*4} ${110+i*2} ${112+i*6} ${-13+i*5} ${206+i*5} ${69+i*6}S${343+i} ${205+i*2} 499 ${155+i*3}`} stroke="#fbebff" strokeOpacity={.58 - i*.019} strokeWidth=".95" />
        ))}
      </g>
    </svg>
  );
}
