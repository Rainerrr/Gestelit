import { useId } from "react";

const ink = "#152e2a";
const enamel = "#fff9e7";
const shade = "#b0c5b8";
const red = "#d54a28";

/** Axonometric line drawing. One print unit per process ink, with the delivery unit open. */
export function OffsetPress() {
  const dots = useId();
  const screen = `url(#${dots})`;
  return (
    <svg className="offset-press" viewBox="0 0 308 206" fill="none" stroke={ink} strokeWidth="1.35" strokeLinejoin="round" aria-hidden>
      <defs>
        <pattern id={dots} width="3" height="3" patternUnits="userSpaceOnUse">
          <circle cx="1.5" cy="1.5" r=".66" stroke="none" fill={ink} />
        </pattern>
      </defs>
      <g stroke="currentColor" strokeWidth=".8" opacity=".56">
        {[[12,15],[295,15],[12,191],[295,191]].map(([x,y]) =>
          <g key={x + "-" + y} transform={`translate(${x} ${y})`}>
            <circle r="5" /><path d="M-10 0H10M0-10V10"/>
          </g>
        )}
      </g>
      <g transform="translate(8 113)">
        <path d="M-6 2 221 91 296 56 67-30Z" fill={screen} stroke="none" />
        {/* Cast base and the delivery end. */}
        <g transform="skewY(20.8)">
          <path d="M0-16H222V-4H0Z" fill={ink}/>
          <path d="M0-14H222M0-8H222" stroke={shade} strokeWidth=".9"/>
          {[7,49,112,146,208].map(x => <path key={x} transform={`translate(${x})`} d="M0-4H10V0H0Z" fill={ink} />)}
          <path fill={shade} d="M1-16V-46H15V-16Z"/>
          <path d="M5-37h7M5-33h7M5-29h7"/>
        </g>
        <path fill={ink} d="M222 68.3l64-30v12l-64 30Z"/>
        <path fill={shade} d="M222 68.3l64-30v6l-64 30Z"/>
        <path fill={enamel} d="M145 39 209 9l77 29.3-64 30Z"/>
        <path fill={shade} d="M214 61l64-30v7l-64 30Z"/>
        <path fill={ink} d="M156 39 214 61v7l-58-22Z"/>
        {/* Printed stock and a last sheet sliding out of the nip. */}
        <path fill={enamel} d="M151 23 217 48l59-28v13l-59 28-66-25Z"/>
        {[0,3,6,9].map(n => <path key={n} transform={`translate(0 ${n})`} d="M151 25 217 50l59-28" strokeWidth=".7"/>)}
        <path fill={enamel} d="m151 23 59-28 66 25-59 28Z"/>
        <g className="delivered-sheet">
          <g transform="matrix(1 .38 -.84 .4 210 -7)">
            <path d="M0 0H66V70H0Z" fill={enamel}/>
            <path d="M5 6H59V57H5Z" fill="#058780" stroke="none"/>
            <circle cx="34" cy="30" r="22" fill={red} stroke="none"/>
            <path d="M5 57A54 51 0 0 1 59 6V57Z" fill={ink} stroke="none"/>
            {[0,6,12,18,24].map(n => <path key={n} d={`M${6+n} 56A${53-n} ${50-n} 0 0 1 59 ${7+n}`} stroke={enamel} strokeWidth="1.6"/>)}
            {["#008ba6","#d53c60","#ecae2e",ink].map((c,i) => <rect key={c} x={6+i*7} y="60" width="6" height="6" fill={c} stroke="none"/>)}
            <path d="M53 63h9m-5-4v8" />
          </g>
        </g>
        {/* Ink fountains, access covers, inspection ports and cooling slots. */}
        {["#009eb0","#db3660","#f6b526",ink].map((color,index) => (
          <g key={color} transform={`translate(${12+index*34} ${(12+index*34)*.38})`}>
            <path fill={ink} d="M30-75 94-105V-34L30-4Z"/>
            <path fill={enamel} d="M0-86 64-116 96-103.8 32-73.8Z"/>
            <g transform="matrix(1 .38 .8 -.375 0 -86)">
              <path fill={ink} d="M3 5H28V75H3Z"/>
              <path fill={color} d="M6 7H24V72H6Z" stroke="none"/>
              <path d="M9 9V70" stroke={enamel} opacity=".65"/>
              <path d="M26 7V72" stroke={shade}/>
            </g>
            <g transform="skewY(20.8)">
              <path d="M0-86H32V-17H0Z" fill={enamel}/>
              <path d="M0-86H32V-78H0Z" fill={color}/>
              <path d="M0-74H32V-65H0Z" fill={ink}/>
              <path d="M6-70H26" stroke={shade}/>
              <path d="M2-62H30V-18H2Z" fill={screen} opacity=".38"/>
              <circle cx="16" cy="-49" r="11" fill={ink}/>
              <circle cx="16" cy="-49" r="8.3" fill="#49726b"/>
              <g transform="translate(16 -49)">
                <g className="press-wheel">
                  <path d="M0-8V8M-8 0H8" stroke={enamel} strokeWidth="2"/>
                  <circle r="3" fill={enamel}/>
                </g>
              </g>
              <path d="M7-31h18M7-28h18M7-25h18M7-22h18"/>
            </g>
          </g>
        ))}
        {/* Cutaway rollers, drive-side bearing blocks and controls. */}
        <path d="M146-30.5l64-30v8l-64 30Z" fill={shade}/>
        {[red,shade,"#117d72",enamel].map((color,index) =>
          <g key={color} transform={`translate(${152+index%2*3} ${-15+index*12})`}>
            <path d="M-3-5 57-33a6.5 6.5 0 0 1 6 11L3 6Z" fill={color} />
            <path d="M1-4 61-32" stroke={enamel} strokeWidth="1.9" opacity=".82"/>
            <ellipse rx="5.8" ry="6.4" fill={shade}/>
            <circle r="2.1" fill={ink}/>
          </g>
        )}
        <path d="M143 19 159 25 160 45 143 39Z" fill={enamel}/>
        <path d="M147 26 156 29M147 30 156 33M147 34 156 37"/>
        <path d="M168 47v-74l6-3v74Z" fill={ink}/>
        <g transform="matrix(1 .38 0 1 146 -47)">
          <path d="M0 0H35V23H0Z" fill={enamel}/>
          <path d="M3 3H31V15H3Z" fill={ink}/>
          <path d="M6 12V6h13M21 7h7" stroke={enamel} strokeWidth="1"/>
          <circle cx="28" cy="19" r="2" fill={red}/>
          <path d="M4 19h8m2 0h4"/>
        </g>
        <path d="M146-47l5-2 35 13-5 2Z" fill={shade}/>
        <path d="M181-34l5-2v23l-5 2Z" fill={ink}/>
        <path d="M0-46l12-6v6l-12 6Z" fill={enamel}/>
      </g>
    </svg>
  );
}
