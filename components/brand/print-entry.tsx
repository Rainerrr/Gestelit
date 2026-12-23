import { useId, type ReactNode } from "react";
import { PrintSignature } from "@/components/kit/shell/print-navigation";
import "./print-entry.css";

// Four offset towers share a paper path. All paint servers are local so the
// drawing also works as a small masthead on the signed-in factory screen.
export function PressIllustration() {
  const uid = useId().replaceAll(":", "");
  const paint = (id: string) => "url(#" + uid + id + ")";
  return (
    <svg className="offset-line" aria-hidden viewBox="0 0 620 342" fill="none" strokeLinejoin="round">
      <defs>
        <linearGradient id={uid+"porcelain"} x1=".1" x2=".9" y2="1">
          <stop stopColor="#fff"/><stop offset=".53" stopColor="#eeeaff"/><stop offset="1" stopColor="#c7b5ff"/>
        </linearGradient>
        <linearGradient id={uid+"side"} x2=".1" y2=".9">
          <stop stopColor="#ab84ff"/><stop offset="1" stopColor="#564090"/>
        </linearGradient>
        <linearGradient id={uid+"basement"} x2=".2" y2="1">
          <stop stopColor="#614292"/><stop offset="1" stopColor="#251742"/>
        </linearGradient>
        <linearGradient id={uid+"screen"} x2=".9" y2=".5">
          <stop stopColor="#382255"/><stop offset="1" stopColor="#241439"/>
        </linearGradient>
        <linearGradient id={uid+"glint"}>
          <stop stopColor="#fff" stopOpacity="0"/><stop offset=".52" stopColor="white"/><stop offset="1" stopColor="white" stopOpacity="0"/>
        </linearGradient>
      </defs>
      {/* Isometric guide lines and trim marks. */}
      <g stroke="#e0caff" opacity=".29">
        {[0,1,2,3,4,5,6].map(i=><path key={i} d={`M-40 ${90+i*28}l700 129`}/>)}
        {[0,1,2,3,4,5,6,7,8].map(i=><path key={i} d={`M${i*75-45} 340l340-190`}/>)}
      </g>
      <path d="M17 203 128 147 604 235 493 299Z" fill="#1b0a38" opacity=".4" />
      <g transform="matrix(1 .185 0 1 38 72)">
        <path d="M0 149 100 78H557L457 149Z" fill="#b79af6"/>
        <path d="M0 149H457V176H0Z" fill={paint("basement")}/>
        <path d="M457 149 557 78V105L457 176Z" fill="#241639"/>
        <path d="M5 147V92L104 21H179V72L76 147Z" fill={paint("side")} />
        <path d="M5 92 104 21H179L79 92Z" fill={paint("porcelain")} />
        <path d="M5 92H79V147H5Z" fill={paint("porcelain")} />
        <path d="M16 103H66V132H16Z" fill={paint("screen")}/>
        {Array.from({length:6},(_,i)=><path key={i} d={`M20 ${117+i*2}h42`} stroke="#c1abe8" strokeWidth="1.4"/>)}
        {["#5be3ff","#ff76c5","#ffd573","#7154ba"].map((ink,i)=>(
          <g key={ink} transform={`translate(${80 + i*68} 0)`}>
            <path d="M1 17 101 -54H154L54 17Z" fill="#fff"/>
            <path d="M54 17 154 -54 166 -37V76L66 147V35Z" fill={paint("side")}/>
            <path d="M1 17H54L66 35V147H1Z" fill={paint("porcelain")}/>
            <path d="M1 17 101 -54H154L54 17ZM54 17 66 35V147" stroke="#fff" strokeOpacity=".65"/>
            <path d="M13 13 95 -45H139L57 13Z" fill="#baa2e9" />
            <path d="M21 11 94 -41H129L56 11Z" fill={paint("screen")}/>
            <path d="M26 10 96 -39H121L51 10Z" fill={ink}/>
            <path d="M3 37H63V55H3Z" fill="#33234f"/>
            <path d="M4 38H62V43H4Z" fill={ink}/>
            <path d="M10 60H56V128H10Z" stroke="#b29dd8"/>
            <path d="M19 113h27m-27 4h27m-27 4h27" stroke="#9d89bf" strokeWidth="2"/>
            <path d="M16 67h5v15h-5Z" fill="#8163b5"/>
            <path d="M4 142h59" stroke="#9d89bf" strokeWidth="3"/>
          </g>
        ))}
        <path d="M349 78 448 7H547L448 78Z" fill="#fff"/>
        <path d="M448 78 547 7V75L448 147Z" fill={paint("side")}/>
        <path d="M349 78H448V147H349Z" fill={paint("porcelain")}/>
        <path d="M369 79 459 15H528L438 79Z" fill="#c8b4ec"/>
        <path d="M357 88h82v50h-82z" fill={paint("screen")}/>
        {Array.from({length:8},(_,i)=><path key={i} d={`M361 ${112+i*3}h74`} stroke="#e6defa" strokeWidth="2"/>)}
        <path className="press-delivery" d="M361 103h74l-34 22h-74z" fill="#fff" stroke="#b4a5d8"/>
        <path d="M481 90V-2" stroke="#342057" strokeWidth="7"/>
        <path d="M468 -10 475 -15H533L540 -10V32L533 37H468Z" fill="#8570bf"/>
        <rect x="468" y="-10" width="66" height="47" rx="3" fill={paint("screen")} />
        <rect x="474" y="-5" width="54" height="36" rx="1" fill="#dccfff" />
        <path d="M481 21h6m3 0h6m3 0h6m3 0h6" stroke="#6c2ca6" strokeWidth="8" />
        <path d="M481 9h34" stroke="#624288" strokeWidth="3" />
        <path d="M9 153H438" stroke={paint("glint")} strokeWidth="2"/>
      </g>
    </svg>
  );
}

export function PrintEntry({ children, tools, worker = false, language = "he" }: { children: ReactNode; tools?: ReactNode; worker?: boolean; language?: "he" | "ru" }) {
  return (
    <div className="entry-press" data-worker={worker}>
      <section className="entry-page">
        <div className="entry-mast"><PrintSignature />{tools}</div>
        <div className="entry-body" lang={language} dir={language === "he" ? "rtl" : "ltr"}>{children}</div>
      </section>
      <div aria-hidden className="entry-plate">
        <div className="entry-register"><span/><span/><span/><span/></div>
        <PressIllustration />
      </div>
    </div>
  );
}
