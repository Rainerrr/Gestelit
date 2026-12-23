import type { ReactNode } from "react";
import { PrintSignature } from "@/components/kit/shell/print-navigation";
import "./print-entry.css";

/** Rolled and folded stock, drawn as successive ink impressions. */
function StockProof() {
  return (
    <svg className="stock-proof" viewBox="0 0 560 600" aria-hidden fill="none">
      <defs>
        <pattern id="stock-dots" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(25)">
          <circle cx="3" cy="3" r="1.65" fill="#102f29" />
        </pattern>
        <path id="stock-register" d="M-17 0h34M0-17v34M0-10a10 10 0 1 1 0 20 10 10 0 1 1 0-20" strokeWidth="1.3" stroke="#183f37"/>
      </defs>
      <path d="M35 62V35h27m436 0h27v27M35 538v27h27m436 0h27v-27" stroke="#123930" strokeWidth="1.6"/>
      <use href="#stock-register" x="280" y="35"/><use href="#stock-register" x="280" y="565"/>
      <g transform="rotate(-19 280 300)">
        <circle cx="265" cy="303" r="187" fill="#f14c25"/>
        <circle cx="279" cy="297" r="187" fill="url(#stock-dots)"/>
        <g className="proof-fold">
          {Array.from({length:18},(_,i)=>(
            <path key={i} d={`M107 ${200+i*7} H307 Q${382+i*3} ${200+i*7} ${399+i*3} ${130+i*9} L${477-i} ${291+i*8} Q${449-i} ${363+i*6} 360 ${363+i*6} H158 Z`}
              stroke="#112d27" strokeWidth="2.4" fill={i%2 ? "#f3efd6" : "#9ec8ad"}/>
          ))}
          <path d="M107 319H307Q433 319 450 283L460 427Q432 465 360 465H158Z" fill="#0b6059" stroke="#112d27" strokeWidth="2.4"/>
          <path d="M107 319H307Q433 319 450 283L460 427Q432 465 360 465H158Z" fill="url(#stock-dots)" />
          <path d="M107 319H307Q397 319 426 301Q391 355 402 465H158Z" fill="#f9f2d8" stroke="#112d27" strokeWidth="2.4"/>
          <path d="M144 344h222l-3 5H146Zm11 22h126v6H157Z" fill="#112d27"/>
          <g transform="translate(211 385) skewX(16)">
            {["#137b76","#e84d26","#f9b72d","#122e28"].map((ink,i)=><circle key={ink} cx={i*40} cy="20" r="28" fill={ink} style={{mixBlendMode:"multiply"}} />)}
          </g>
          <use href="#stock-register" x="372" y="435"/>
        </g>
        <path d="M130 476h233l-10 27H140Z" fill="url(#stock-dots)"/>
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
        <div className="entry-edge" aria-hidden />
      </section>
      <div aria-hidden className="entry-plate"><StockProof /></div>
    </div>
  );
}
