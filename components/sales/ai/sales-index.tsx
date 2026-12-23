"use client";

import { ArrowUpLeft, CalendarDays, ChartSpline, CircleHelp, FileClock, MessagesSquare, PackageSearch, PhoneOutgoing, UsersRound } from "lucide-react";
import { useId, useState } from "react";
import { SegmentedSwitch } from "@/components/kit/chart/segmented-switch";

const topics = [
  { label: "מומלץ", value: "overview" },
  { label: "לקוחות", value: "clients" },
  { label: "פעילות", value: "activity" },
] as const;

type Topic = typeof topics[number]["value"];

/** Registration marks and offset layers echo a four-colour print run. */
function PrintLayers() {
  const gradient = useId();
  return (
    <svg className="directory-layers" viewBox="0 0 180 140" aria-hidden fill="none">
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#b995ff" /><stop offset=".53" stopColor="#844ac9" /><stop offset="1" stopColor="hsl(var(--primary-fill))" />
        </linearGradient>
      </defs>
      <g stroke="currentColor" strokeWidth="1.2" opacity=".56">
        <path d="M20 37V23H34M146 116H160V102M18 96H36M27 87V105M141 30H159M150 21V39" />
        <circle cx="27" cy="96" r="5" /><circle cx="150" cy="30" r="5" />
      </g>
      {["#edb137", "#e3539b", "#41b5eb", `url(#${gradient})`].map((fill, index) => (
        <g key={fill} transform={`translate(90 ${92 - index * 15}) scale(1 .56) rotate(45)`}>
          <rect className="directory-layer" x="-46" y="-46" width="92" height="92" rx="8"
            fill={fill} fillOpacity={index === 3 ? 1 : .77} stroke="white" strokeOpacity=".7" strokeWidth="1.5"
            style={{ animationDelay: index * 65 + "ms" }} />
        </g>
      ))}
      <g className="directory-glint" fill="white">
        <path d="M86 22C89 40 93 43 111 46 93 49 89 52 86 70 83 52 79 49 61 46 79 43 83 40 86 22Z" />
        <path d="M106 25Q107 33 115 34Q107 35 106 43Q105 35 97 34Q105 33 106 25Z" />
      </g>
    </svg>
  );
}

function suggestionIcon(question: string) {
  if (/שיחות ופגישות|השתנתה/.test(question)) return ChartSpline;
  if (/דיברתי|לחזור/.test(question)) return PhoneOutgoing;
  if (/עבוד/.test(question)) return PackageSearch;
  if (/הצעות/.test(question)) return FileClock;
  if (/פגישות|נפגשתי/.test(question)) return CalendarDays;
  if (/דיווח/.test(question)) return UsersRound;
  return MessagesSquare;
}

export function SalesIndex({ firstName, client, team, suggestions, onAsk, help }: {
  firstName: string;
  client: string | null;
  team: boolean;
  suggestions: string[];
  onAsk: (text: string) => void;
  help: boolean;
}) {
  const [topic, setTopic] = useState<Topic>("overview");
  const questions = topic === "overview" ? suggestions : topic === "clients" ? [
    "עם מי לא דיברתי החודש?",
    "לאילו לקוחות יש עבודות פתוחות?",
    "אילו הצעות מחכות לתשובה?",
  ] : [
    "כמה שיחות ופגישות היו לי השבוע?",
    "עם אילו לקוחות נפגשתי החודש?",
    "איך השתנתה הפעילות שלי לעומת החודש שעבר?",
  ];
  const grouped = !team && !client;
  return (
    <section className="directory-index">
      <header>
        <div>
          <p>{firstName ? <>שלום <bdi>{firstName}</bdi></> : team ? "פעילות הצוות" : "מכירות"}</p>
          <h2>{client ? <bdi>{client}</bdi> : team ? "מה קורה בצוות?" : "מה על הפרק היום?"}</h2>
        </div>
        <PrintLayers />
      </header>
      <div className="directory-questions">
        <div className="directory-suggestions">
          {grouped && <SegmentedSwitch ariaLabel="נושא השאלות" className="directory-tabs" value={topic} onChange={setTopic} options={[...topics]} />}
          <ol key={topic}>
            {questions.slice(0, 3).map(text => {
              const Icon = suggestionIcon(text);
              return (
                <li key={text}>
                  <button type="button" onClick={() => onAsk(text)}>
                    <span aria-hidden><Icon size={19} strokeWidth={1.8} /></span>
                    <bdi>{text}</bdi>
                    <ArrowUpLeft size={17} aria-hidden />
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
        {help && <details>
          <summary><CircleHelp aria-hidden size={16} />מה אפשר לשאול כאן?</summary>
          <p>אפשר לבדוק מתי דיברתם עם לקוח, לאתר הצעות פתוחות ולהשוות בין חודשים. בחרו טבלה או גרף לפני השליחה כדי לבקש תצוגה מתאימה.</p>
        </details>}
      </div>
    </section>
  );
}
