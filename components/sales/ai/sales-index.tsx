"use client";

import { ArrowUpLeft, CalendarDays, ChartSpline, CircleHelp, FileClock, MessagesSquare, PackageSearch, PhoneOutgoing, UsersRound } from "lucide-react";
import { useState } from "react";
import { InkRibbon } from "./ink-ribbon";
import { SegmentedSwitch } from "@/components/kit/chart/segmented-switch";

const topics = [
  { label: "מומלץ", value: "overview" },
  { label: "לקוחות", value: "clients" },
  { label: "פעילות", value: "activity" },
] as const;

type Topic = typeof topics[number]["value"];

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
        <InkRibbon />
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
