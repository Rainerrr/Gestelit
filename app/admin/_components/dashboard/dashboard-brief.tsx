"use client";

import Link from "next/link";
import { ArrowUpLeft, ChevronLeft } from "lucide-react";
import { PressMark } from "@/components/kit/press-icons";
import { useAssistantDock } from "@/components/ai/assistant-dock";
import { SegmentedSwitch } from "@/components/kit/chart/segmented-switch";
import type { AdminDashboard } from "@/lib/dashboard/types";
import { date, int, money, pct } from "@/lib/format/display";
import { rangeText } from "@/lib/dashboard/period";
import { LateStages } from "./late-stages";
import { links } from "./dashboard-model";
import "./dashboard-brief.css";

export type Topic = "production" | "revenue" | "debt";
const topics = [
  { label: "ייצור", value: "production" },
  { label: "הכנסות", value: "revenue" },
  { label: "גבייה", value: "debt" },
] as const;

function Dial({ percent, caption }: { percent: number | null; caption: string }) {
  const ratio = percent === null ? 0 : Math.min(100, Math.abs(percent));
  return (
    <div className="print-dial">
      <svg viewBox="0 0 120 120" aria-hidden>
        <circle cx="60" cy="60" r="57" stroke="currentColor" opacity=".48" strokeWidth="3" strokeDasharray="1 4.97" fill="none" />
        <g transform="rotate(-90 60 60)" fill="none" strokeWidth="8">
          <circle cx="60" cy="60" r="47" stroke="white" opacity=".16" />
          <circle className="print-arc" cx="60" cy="60" r="47" pathLength={100} stroke="var(--paper-accent)" strokeDasharray={ratio + ' 100'} />
        </g>
      </svg>
      <div><bdi dir="ltr">{percent === null ? "—" : (percent < 0 ? "−" : "") + pct(Math.abs(percent))}</bdi><span>{caption}</span></div>
    </div>
  );
}

/** Offset leaves, registration marks and the ink control strip on a proof. */
function ProofStack() {
  return (
    <svg className="proof-stack" viewBox="0 0 146 118" aria-hidden>
      <path d="m4 73 63-32 73 35-61 35z" fill="#0e0a24" opacity=".34"/>
      {["#9580fa","#d8c8ff","#ff9974","#fcb8ba","#f8f4ff"].map((color,i) =>
        <g key={color} className="proof-leaf" style={{animationDelay: 60*i+"ms"}}>
          <g transform={`translate(0 ${34-i*8})`}>
            <path d="m7 33 59-29 73 31v5L80 74 7 38Z" fill={color} />
            <path d="m7 33 73 35v6L7 38Z" fill="#5a367d" opacity=".32"/>
            <path d="m80 68 59-33v5L80 74Z" fill="#321564" opacity=".6"/>
          </g>
        </g>,
      )}
      <g className="proof-leaf" style={{animationDelay:"300ms"}}>
        <g transform="matrix(.74 .33 -.64 .33 66 7)">
          <path fill="#6c46bc" d="M10 10h64v66H10z"/>
          <path fill="#af8bf1" d="M10 10a66 66 0 0 1 64 66H10Z"/>
          <circle cx="45" cy="43" r="23" fill="#ff9169" />
          <path fill="#432478" d="M10 76a65 65 0 0 1 64-65v65Z" opacity=".77"/>
          <path d="M11 76q6-60 63-64M19 76q6-50 55-55M27 76q6-40 47-46M35 76q5-31 39-37M43 76q5-23 31-28" stroke="white" strokeWidth="1.4" opacity=".8" fill="none"/>
          {["#48227d","#8a5ddd","#f26a87","#ffac71"].map((ink,i)=><rect key={ink} x="79" y={10+i*12} width="10" height="10" fill={ink} />)}
          <path d="M78 69h13m-6-7v13M3 10v-6h7M3 75v6h7" stroke="#231736" strokeWidth="1.4" fill="none"/>
        </g>
      </g>
    </svg>
  );
}

/** Derived from the displayed snapshot. The assistant only receives the question when the user sends it. */
export function DashboardBrief({ data, selected, setSelected }: { data: AdminDashboard; selected: Topic; setSelected: (topic: Topic) => void }) {
  const dock = useAssistantDock();
  const { orders, revenue, debt, range } = data;
  const stage = orders.stages.reduce<(typeof orders.stages)[number] | undefined>(
    (first, row) => !first || row.late > first.late ? row : first, undefined,
  );
  const difference = revenue.current - revenue.previous;
  const briefs = {
    production: {
      scope: "בינה · הזמנות פתוחות",
      headline: orders.late === 1 ? "הזמנה אחת באיחור" : orders.late ? `${int(orders.late)} הזמנות באיחור` : "אין הזמנות באיחור",
      detail: `מתוך ${int(orders.open)}${orders.open > 0 ? " (" + pct(100 * orders.late / orders.open) + ")" : ""}` + (stage?.late ? ` · ${int(stage.late)} בשלב ${stage.label}` : ` · ${int(orders.dueWeek)} לאספקה השבוע`),
      percent: orders.open > 0 ? 100 * orders.late / orders.open : null, caption: "באיחור",
      href: "#production", link: "לפי שלב", action: "המלצה לתעדוף",
      question: "בדוק את ההזמנות לפי שלב ומועד אספקה. מה לתעדף ולמה? צרף פק״ע ותאריך, והפרד בין הזמנות בבינה לעבודות ברצפת הייצור.",
    },
    revenue: {
      scope: "הכנסות לפני מע״מ · " + rangeText(range),
      headline: money(revenue.current),
      detail: difference === 0 ? "ללא שינוי" : `${money(Math.abs(difference))} ${difference > 0 ? "יותר" : "פחות"}`,
      percent: revenue.previous > 0 ? 100 * difference / revenue.previous : null, caption: difference < 0 ? "ירידה" : "שינוי",
      href: links.revenue(range), link: "לפי נציג", action: "ניתוח ההכנסות",
      question: `השווה הכנסות לפני מע״מ לפי לקוח מ־${date(range.from)} עד ${date(range.to)} מול ${date(range.prevFrom)} עד ${date(range.prevTo)}. מי הלקוחות שתרמו הכי הרבה לשינוי? הצג סכומים ומקורות.`,
    },
    debt: {
      scope: "חוב לקוחות בפיגור · הערכה",
      headline: money(debt.overdue),
      detail: `${int(debt.overdueDocs)} חשבוניות בפיגור אצל ${int(debt.overdueCustomers)} לקוחות`,
      percent: debt.total > 0 ? 100 * debt.overdue / debt.total : null, caption: "מסך החוב",
      href: links.debtOverdue, link: "לחשבוניות", action: "תעדוף הגבייה",
      question: "דרג את חובות הלקוחות בפיגור לפי גיל החוב והסכום. ציין אילו יתרות הן הערכה, צרף מקורות והצע סדר פנייה ללקוחות.",
    },
  };
  const brief = briefs[selected];
  return (
    <section className="press-brief" aria-label="תובנות מהנתונים" data-topic={selected}>
      <svg className="press-curves" viewBox="0 0 600 220" preserveAspectRatio="none" aria-hidden>
        {Array.from({ length: 25 }, (_, i) => <path key={i} d={`M-25 ${24+i*6} C 145 ${-50+i*2},175 ${325-i*7},335 ${155-i*4} S 525 ${-40+i*10},630 ${105+i*5}`} />)}
      </svg>
      <SegmentedSwitch ariaLabel="נושא לבדיקה" options={[...topics]} value={selected} onChange={setSelected} />
      <div className="press-reading" key={selected} aria-live="polite">
        <div>
          <div className="press-scope">{brief.scope}</div>
          <h2>{brief.headline}</h2>
          <p>{brief.detail}</p>
        </div>
        {selected === "production" ? <ProofStack /> : <Dial percent={brief.percent} caption={brief.caption} />}
      </div>
      {selected === "production" ? (
        <Link href="/admin/jobs?f=late" className="floor-check">
          <span>רצפת הייצור · {int(data.attention.openJobs)} פתוחות</span>
          <strong>{data.attention.lateJobs === 1 ? "עבודה אחת באיחור" : data.attention.lateJobs ? int(data.attention.lateJobs) + " עבודות באיחור" : "אין עבודות באיחור"}</strong>
          <ChevronLeft className="size-4" aria-hidden />
        </Link>
      ) : null}
      {selected === "revenue" ? (
        <div className="floor-check"><span>בתקופה הקודמת</span><strong>{money(revenue.previous)}</strong></div>
      ) : selected === "debt" ? (
        <div className="floor-check"><span>סך החוב הפתוח</span><strong>{money(debt.total)}</strong></div>
      ) : null}
      {selected === "revenue" ? (
        <p className="shared-orders">{int(revenue.invoices)} חשבוניות בתקופה הנבחרת</p>
      ) : selected === "debt" ? (
        <p className="shared-orders">{int(debt.weekDocs)} חשבוניות לפירעון השבוע</p>
      ) : orders.late > 0 && data.attention.lateJobs > 0 ? (
        <p className="shared-orders">פק״ע יכולה להופיע בשתי הספירות.</p>
      ) : null}
      <div className="press-actions">
        {selected === "production" && orders.late > 0 ? <LateStages data={data} /> : null}
        <button type="button" onClick={() => dock.open({ prefill: brief.question })}>
          <PressMark className="size-5" />{brief.action}<ArrowUpLeft aria-hidden className="size-4" />
        </button>
        {selected !== "production" || !orders.late ? <Link href={brief.href}>{brief.link}<ChevronLeft aria-hidden className="size-4" /></Link> : null}
      </div>
    </section>
  );
}
