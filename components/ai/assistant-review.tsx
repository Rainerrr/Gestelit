"use client";

import { useState } from "react";
import { SheetContours } from "./assistant-signal";
import { ChartNoAxesCombined, Check, Database, Factory, FileClock, Layers3, PencilLine, Plus, Truck, Users } from "lucide-react";

type Counts = Record<string, number | undefined>;

/** Review controls edit the local draft. Only the composer can submit the question. */
export function AssistantReview({ topic, stage, counts, onAdd }: { topic: string; stage?: string; counts: Counts; onAdd: (question: string) => void }) {
  const [added, setAdded] = useState<string[]>([]);
  const production = topic === "הזמנות בבינה";
  const questions = production
    ? [{ text: "מי הלקוחות שיושפעו?", icon: Users }, { text: "מה צריך לצאת היום?", icon: Truck }, { text: "אילו חומרים חסרים?", icon: Layers3 }]
    : topic === "גבייה"
      ? [{ text: "למי לפנות קודם?", icon: Users }, { text: "אילו חשבוניות בפיגור מעל חודש?", icon: FileClock }]
      : [{ text: "מי הלקוחות המובילים?", icon: Users }, { text: "מה השתנה לעומת אשתקד?", icon: ChartNoAxesCombined }];
  return (
    <section className="ask-review">
      <header className="review-heading">
        <SheetContours />
        <div className="review-status"><PencilLine size={15} aria-hidden />טיוטה לעריכה · טרם נשלחה</div>
        <h3>{production ? "מה לתעדף בייצור?" : topic === "גבייה" ? "מה לתעדף בגבייה?" : "מה השתנה בהכנסות?"}</h3>
        {production && stage && <p>שלב שנבחר במסך · <bdi>{stage}</bdi></p>}
      </header>
      {production && typeof counts.lateBinaOrders === "number" && typeof counts.late === "number" ? (
        <div className="review-sources">
          {stage && <h4>כל שלבי הייצור</h4>}
          <div><span><Database size={16} aria-hidden />בינה</span><strong>{counts.lateBinaOrders}</strong>הזמנות באיחור</div>
          <div><span><Factory size={16} aria-hidden />רצפת הייצור</span><strong>{counts.late}</strong>עבודות באיחור</div>
          <p>אותה פק״ע יכולה להופיע בשני המקורות. אין לחבר את המספרים.</p>
        </div>
      ) : null}
      <h4>אפשר להוסיף לשאלה</h4>
      {questions.map(({ text: question, icon: Icon }) => (
        <button key={question} type="button" disabled={added.includes(question)} onClick={() => {
          onAdd(question);
          setAdded(prev => [...prev, question]);
        }}>
          <Icon size={18} aria-hidden />
          {question}
          {added.includes(question) ? <span>נוסף <Check size={16} aria-hidden /></span> : <Plus size={18} aria-hidden />}
        </button>
      ))}
    </section>
  );
}
