"use client";

import Link from "next/link";
import { ArrowLeft, CalendarClock, ChevronDown } from "lucide-react";
import { PressMark } from "@/components/kit/press-icons";
import { useAssistantDock } from "@/components/ai/assistant-dock";
import { SegmentedSwitch } from "@/components/kit/chart/segmented-switch";
import { AGING_LABELS, type AdminDashboard } from "@/lib/dashboard/types";
import { date, int, money, pct } from "@/lib/format/display";
import { rangeText } from "@/lib/dashboard/period";
import { LateStages, lateByStage } from "./late-stages";
import { useId, useState } from "react";
import { links } from "./dashboard-model";
import "./dashboard-brief.css";

export type Topic = "production" | "revenue" | "debt";
const topics = [
  { label: "ייצור", value: "production" },
  { label: "הכנסות", value: "revenue" },
  { label: "גבייה", value: "debt" },
] as const;

function Production({ orders, stage, onPick }: Pick<AdminDashboard, "orders"> & { stage: string; onPick?: (label:string) => void }) {
  const [expanded, setExpanded] = useState(false);
  const plotId = useId();
  const stages = lateByStage(orders);
  const lead = stages.find(item => item.label === stage) ?? stages[0];
  const due = lead ? orders.stages.filter(row => row.label === lead.label).reduce((sum, row) => sum + row.dueWeek, 0) : 0;
  const ranked = stages.length > 0 && stages[0].count <= orders.late;
  const share = orders.open >= orders.late && orders.open > 0 ? 100 * orders.late / orders.open : null;
  const late = orders.late > 0;
  const stageShare = lead && lead.count <= orders.late ? 100 * lead.count / orders.late : null;
  return (
    <div className="production-reading" data-expanded={expanded}>
      <div className="press-tally">
        <div className="press-scope">הזמנות ב־<bdi>BINA</bdi></div>
        <h2>
          <bdi data-late={late} className={int(orders.late).length > 3 ? "long-tally" : ""}>{int(orders.late)}</bdi>{" "}
          {orders.late === 1 ? "הזמנה באיחור" : "הזמנות באיחור"}
        </h2>
        <p>{share !== null ? <>מתוך <bdi>{int(orders.open)}</bdi> פתוחות · <bdi>{pct(share)}</bdi></> : late ? "סך הפתוחות לא זמין" : "אין הזמנות פתוחות"}</p>
      </div>
      {ranked && (
        <button type="button" className="station-toggle" aria-expanded={expanded}
          aria-controls={plotId} onClick={() => setExpanded(!expanded)}>
          <span aria-hidden className="station-mini">
            {stages.slice(0, 7).map(item => <i key={item.label} data-current={item === lead}
              style={{height: (item.count / stages[0].count * 100) + "%"}} />)}
          </span>
          {expanded ? "סגירת הגרף" : "גרף שלבים"}<ChevronDown size={15} aria-hidden />
        </button>
      )}
      {ranked && (
        <div id={plotId} className="station-plot" role="group" aria-label="איחורים לפי שלב בייצור">
          {stages.map(({ label, count }, i) => {
            const body = <>
              <span className="station-column">
                <bdi>{int(count)}</bdi>
                <i style={{height: (count / stages[0].count * 76) + "%", animationDelay: Math.min(i * 36, 225) + "ms"}} />
              </span>
              <span className="station-caption">{label}</span>
            </>;
            return onPick ? (
              <button type="button" key={label} onClick={() => onPick(label)}
                aria-label={label + " · " + int(count) + " באיחור"} aria-pressed={lead === stages[i]} title={label}>{body}</button>
            ) : <div key={label}>{body}</div>;
          })}
        </div>
      )}
      <div className="press-gauge" role="status">
        <strong>{late ? lead && lead.count <= orders.late
          ? <>{int(lead.count)} בשלב <bdi>{lead.label}</bdi></>
          : "אין פירוט לפי שלב"
          : orders.dueWeek ? <>{int(orders.dueWeek)} לאספקה תוך 7 ימים</> : "אין אספקות מתוכננות ב־7 הימים הקרובים"}</strong>
        {stageShare !== null ? (
          <>
            <span className="share-divider" aria-hidden>·</span>
            <span><bdi>{pct(stageShare)}</bdi> מהאיחורים</span>
            {due > 0 && <span className="stage-due"><CalendarClock size={15} aria-hidden/>ועוד {int(due)} לאספקה תוך 7 ימים</span>}
          </>
        ) : null}
      </div>
    </div>
  );
}

function Finance({ data, revenueView }: { data: AdminDashboard; revenueView: boolean }) {
  const { revenue, debt, range } = data;
  const current = revenueView ? revenue.current : debt.overdue;
  const base = revenueView ? revenue.previous : debt.total;
  const change = current - base;
  const previous = { from: range.prevFrom, to: range.prevTo };
  const ratio = base > 0 && (revenueView || (current >= 0 && current <= base))
    ? pct(100 * (revenueView ? Math.abs(change) : current) / base) : null;
  const overdueBuckets = debt.buckets.filter(row => row.key !== "current");
  const comparable = overdueBuckets.length > 0 && overdueBuckets.every(row => row.amount >= 0)
    && Math.abs(overdueBuckets.reduce((sum, row) => sum + row.amount, 0) - current) < .01;
  return (
    <div className="finance-reading">
      <div className="press-scope">{revenueView ? <>הכנסות לפני מע״מ · {rangeText(range, data.today)}</> : "חוב לקוחות בפיגור · הערכה"}</div>
      <h2><bdi>{money(current)}</bdi></h2>
      <p>{revenueView ? <>
        {change === 0 ? "ללא שינוי" : <>{change > 0 ? "עלייה של " : "ירידה של "}<bdi>{ratio ?? money(Math.abs(change))}</bdi></>}
        {" · "}{revenue.invoices === 1 ? "חשבונית אחת" : int(revenue.invoices) + " חשבוניות"}
      </> : debt.overdueDocs ? <>
        {debt.overdueDocs === 1 ? "חשבונית אחת בפיגור" : int(debt.overdueDocs) + " חשבוניות בפיגור"} אצל{" "}
        {debt.overdueCustomers === 1 ? "לקוח אחד" : int(debt.overdueCustomers) + " לקוחות"}
      </>
          : debt.overdue ? "אין פירוט חשבוניות" : "אין חשבוניות בפיגור"}</p>
      {revenueView && current >= 0 && base >= 0 && current + base > 0 ? (
        <div className="period-pair" aria-hidden>
          {[current, base].map((amount, i) => <div key={i}>
            <span>{i === 0 ? "התקופה הנבחרת" : "תקופת ההשוואה"}</span>
            <i style={{ width: amount / Math.max(base, current) * 100 + "%" }} />
          </div>)}
        </div>
      ) : !revenueView && current > 0 && comparable ? (
        <div className="bucket-split" role="group" aria-label="פיגור לפי ימים">
          {overdueBuckets.map(row => <Link key={row.key} href={links.debtBucket(row.key)}>
            <span><bdi dir="ltr">{AGING_LABELS[row.key].split(" ")[0]}</bdi> ימים</span>
            <strong><bdi>{pct(100 * row.amount / current)}</bdi></strong>
          </Link>)}
        </div>
      ) : null}
      <div className="press-gauge">
        <span>{revenueView ? <>מול {rangeText(previous, data.today)}</> : "סך החוב הפתוח"}</span>
        <strong><bdi>{money(base)}</bdi></strong>
        {!revenueView && ratio ? <span><bdi>{ratio}</bdi> בפיגור</span> : null}
      </div>
    </div>
  );
}

/** The brief stays available without the assistant. Only explicit actions can open the dock. */
export function DashboardBrief({ data, selected, setSelected, stale = false, activeStage, onStageChange }: {
  data: AdminDashboard; selected: Topic; setSelected: (topic: Topic) => void; stale?: boolean;
  activeStage?: string; onStageChange?: (stage: string) => void;
}) {
  const dock = useAssistantDock();
  const { range } = data;
  const [localStage, setLocalStage] = useState("");
  const requestedStage = activeStage ?? localStage;
  const setStage = onStageChange ?? setLocalStage;
  const stage = lateByStage(data.orders).some(row => row.label === requestedStage) ? requestedStage : "";
  const briefs = {
    production: {
      href: data.orders.open ? "#production" : links.orders, link: data.orders.open ? "לפי שלב" : "לדוח השבועי", action: "המלצה לתעדוף",
      question: "בדוק את ההזמנות לפי שלב ומועד אספקה. מה לתעדף ולמה? צרף פק״ע ותאריך, והפרד בין הזמנות בבינה לעבודות ברצפת הייצור.",
    },
    revenue: {
      href: links.revenue(range), link: "לפי נציג", action: "ניתוח ההכנסות",
      question: `השווה הכנסות לפני מע״מ לפי לקוח מ־${date(range.from)} עד ${date(range.to)} מול ${date(range.prevFrom)} עד ${date(range.prevTo)}. מי הלקוחות שתרמו הכי הרבה לשינוי? הצג סכומים ומקורות.`,
    },
    debt: {
      href: data.debt.overdue ? links.debtOverdue : links.debt, link: "לחשבוניות", action: "תעדוף הגבייה",
      question: "דרג את חובות הלקוחות בפיגור לפי גיל החוב והסכום. ציין אילו יתרות הן הערכה, צרף מקורות והצע סדר פנייה ללקוחות.",
    },
  };
  const brief = briefs[selected];
  const canAsk = dock.available && !stale && (
    selected === "production" ? data.orders.open > 0 || data.orders.late > 0
    : selected === "debt" ? data.debt.overdue > 0
    : data.revenue.current !== 0 || data.revenue.previous !== 0
  );
  return (
    <section className="press-brief" aria-label="תובנות מהנתונים" data-topic={selected}>
      <SegmentedSwitch ariaLabel="נושא לבדיקה" options={[...topics]} value={selected} onChange={setSelected} />
      <div className="press-reading">
        {selected === "production" ? <Production orders={data.orders} stage={stage} onPick={canAsk ? setStage : undefined} /> : <Finance key={selected} data={data} revenueView={selected === "revenue"} />}
      </div>
      <div className="press-actions">
        {selected === "production" && data.orders.late > 0 && canAsk ? <LateStages data={data} initialStage={stage} /> : (
          <Link href={brief.href}>{brief.link}<ArrowLeft aria-hidden /></Link>
        )}
        {canAsk ? (
          <button type="button" onClick={() => dock.open({ prefill: selected === "production" && stage ? brief.question + " התמקד בשלב " + stage + "." : brief.question })}>
            <PressMark className="size-5" />{brief.action}
          </button>
        ) : null}
      </div>
    </section>
  );
}
