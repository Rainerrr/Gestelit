import { useId, type ReactNode } from "react";
import { PrintSignature } from "@/components/kit/shell/print-navigation";
import "./print-entry.css";

// The sheets fan out from a common fold. Use an instance ID for each SVG paint server.
function FoldedSheets() {
  const prefix = useId().replaceAll(":","");
  const shades = [
    ["#ab73ff","#7836db","#461191"],
    ["#8260ff","#594cca","#2c239f"],
    ["#ffc1d2","#e46cb7","#ab46d4"],
    ["#faf3ff","#d5b7ff","#9874ec"],
  ];
  return (
    <svg viewBox="0 0 560 520" className="entry-fold" aria-hidden="true">
      <defs>
        {shades.map(([a,b,c], i) => (
          <linearGradient key={i} id={prefix+i} x1=".08" x2=".95" y1=".7" y2=".25">
            <stop stopColor={a}/><stop offset=".48" stopColor={b}/><stop offset=".76" stopColor={c}/><stop offset="1" stopColor={a}/>
          </linearGradient>
        ))}
        <linearGradient id={prefix+"cover"} x2=".9" y2="1">
          <stop stopColor="white"/><stop offset=".7" stopColor="#ecdbff"/><stop offset="1" stopColor="#a174eb"/>
        </linearGradient>
      </defs>
      <g transform="rotate(-9 280 260)">
        {shades.map((_,i) => (
          <g key={i} transform={`translate(0 ${150-i*47})`}>
            <g className="entry-leaf" style={{animationDelay: 80*i+"ms"}}>
              <path d="M72 165 264 59Q286 47 304 59L490 166Q500 172 489 179L303 286Q284 297 265 288L72 179Q59 172 72 165Z" fill={`url(#${prefix+i})`} />
              <path d="M72 165 262 62Q286 48 305 60L488 165Q501 172 487 180L303 280Q284 291 265 281L74 176Q62 171 72 165Z" fill="white" opacity=".22"/>
              {Array.from({length:5},(_,j)=>
                <path key={j} d={`M72 ${168+j*2}L265 ${275+j*2}Q284 ${286+j*2} 303 ${275+j*2}L490 ${170+j*2}`}
                  fill="none" stroke="#fff" opacity=".44" strokeWidth=".9"/>
              )}
              <path d="M72 160 Q157 123 211 66 Q238 42 267 59L454 162Q477 177 450 203Q368 271 302 279Q283 284 267 275Z"
                fill={`url(#${prefix+i})`} stroke="#fff" strokeOpacity=".55"/>
            </g>
          </g>
        ))}
        <g transform="translate(0 9)">
          <g className="entry-leaf" style={{animationDelay:"280ms"}}>
            <path d="M73 159Q166 129 221 52Q240 26 267 43L454 150Q484 165 457 191Q381 256 307 272 Q299 274 302 261Q329 205 310 188Z" fill={`url(#${prefix}cover)`} stroke="white" strokeOpacity=".65"/>
            <path d="M96 156Q175 119 227 57L395 153Q345 211 279 233Z" fill="#6a29b7" opacity=".15"/>
            <path d="M156 137Q207 115 240 84L338 141Q304 174 252 193Z" fill="#7238c1"/>
            {[0,1,2].map(i=><circle key={i} cx={258+i*18} cy={126+i*10} r="14" fill={["#67d6ff","#f266c5","#ffc56b"][i]} opacity=".88"/>)}
          </g>
        </g>
      </g>
    </svg>
  );
}

export function PrintEntry({ children, tools, worker = false }: { children: ReactNode; tools?: ReactNode; worker?: boolean }) {
  return (
    <div className="entry-press" data-worker={worker}>
      <section className="entry-page">
        <div className="entry-mast"><PrintSignature />{tools}</div>
        <div className="entry-body">{children}</div>
      </section>
      <div aria-hidden className="entry-plate"><FoldedSheets /></div>
    </div>
  );
}
