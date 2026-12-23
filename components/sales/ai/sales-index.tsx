"use client";

import { ArrowUpLeft, Plus } from "lucide-react";
import { useId, useState } from "react";
import { SegmentedSwitch } from "@/components/kit/chart/segmented-switch";

const topics = [
  { label: "מומלץ", value: "overview" },
  { label: "לקוחות", value: "clients" },
  { label: "פעילות", value: "activity" },
] as const;

type Topic = typeof topics[number]["value"];

/** A ring-bound desktop card file. The index stays put as the printed leaf turns. */
function CardFile({ topic }: { topic: Topic }) {
  const dots = useId();
  const index = topics.findIndex(item => item.value === topic);
  return (
    <svg className="directory-art" viewBox="0 0 240 200" aria-hidden>
      <defs>
        <pattern id={dots} width="4" height="4" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="1.05" fill="currentColor" />
        </pattern>
      </defs>
      <path d="M6 167 157 139 235 157 87 191Z" fill={`url(#${dots})`} />
      <g transform="matrix(.95 -.18 .22 .96 -8 28)" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round">
        <path d="M28 88 62 151 205 171 187 85Z" fill="currentColor" />
        <path d="M36 118 29 20H45L50 8H97L102 20H189V119Z" fill="var(--directory-red)" />
        <path d="M36 118 23 32H90L95 20H141L147 32H184L190 118Z" fill="var(--directory-paper)" />
        <path d="M37 121 16 45H129L134 33H173L179 45H183L194 121Z" fill="var(--directory-green)" />
        <path d="M39 136 11 57H181L198 140Z" fill="var(--directory-paper)" />
        <path d="M39 136 7 66H180L198 140Z" fill="currentColor" />
        <path d="M42 139 6 71H178L199 142Z" fill="var(--directory-paper)" />
        <path d="M20 165 39 127H203L210 165Z" fill="var(--directory-green)" />
        <path d="M20 165 39 127H51L43 165Z" fill="currentColor" />
        <g key={topic} className="directory-leaf">
          <path d={`M33 139 12 78H${127-index*48}l3-12h37l8 12H180L202 139Z`} fill="var(--directory-paper)" />
          <g stroke="none" transform="matrix(1 0 .33 1 23 83)">
            <rect x="6" y="5" width="42" height="40" fill={`url(#${dots})`} />
            <g fill={topic === "clients" ? "var(--directory-green)" : "var(--directory-red)"}>
              {topic === "overview" ? <>
                <circle cx="29" cy="16" r="11" />
                <path d="M9 43a20 15 0 0 1 40 0Z" />
              </> : topic === "clients" ? <>
                <circle cx="19" cy="17" r="9" /><circle cx="39" cy="17" r="9" />
                <path d="M6 43a13 14 0 0 1 26 0ZM26 43a13 14 0 0 1 26 0Z" />
              </> : <path d="M8 43V27H19V43ZM24 43V18H35V43ZM40 43V6H51V43Z" />}
            </g>
            <path d="M57 9H150M57 26H150M78 36H150" stroke="currentColor" strokeWidth="3" />
            <path d="M60 15H115" stroke="var(--directory-green)" strokeWidth="5" />
          </g>
        </g>
        {[68, 158].map(x => <g key={x} transform={`translate(${x} 138)`}>
          <circle cy="-5" r="5" fill="currentColor" />
          <path d="M0-5C-11-22-18 15 1 14C9 14 11 7 9 2" fill="none" strokeWidth="5" />
          <path d="M0-5C-11-22-18 15 1 14C9 14 11 7 9 2" fill="none" stroke="var(--directory-paper)" strokeWidth="1.5" />
        </g>)}
      </g>
    </svg>
  );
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
          <h2>{client ? <bdi>{client}</bdi> : team ? <>מה קורה<br />בצוות?</> : <>מה על<br />הפרק?</>}</h2>
        </div>
        <CardFile topic={grouped ? topic : "overview"} />
      </header>
      <div className="directory-questions">
        {grouped && <SegmentedSwitch ariaLabel="נושא השאלות" className="directory-tabs" value={topic} onChange={setTopic} options={[...topics]} />}
        <ol key={topic}>
          {questions.slice(0, 3).map((text, index) => (
            <li key={text}>
              <button type="button" onClick={() => onAsk(text)}>
                <span aria-hidden>0{index + 1}</span>
                <bdi>{text}</bdi>
                <ArrowUpLeft size={21} aria-hidden />
              </button>
            </li>
          ))}
        </ol>
        {help && <details>
          <summary><Plus aria-hidden size={16} />מה אפשר לשאול כאן?</summary>
          <p>אפשר לבדוק מתי דיברתם עם לקוח, לאתר הצעות פתוחות ולהשוות בין חודשים. בחרו טבלה או גרף לפני השליחה כדי לבקש תצוגה מתאימה.</p>
        </details>}
      </div>
    </section>
  );
}
