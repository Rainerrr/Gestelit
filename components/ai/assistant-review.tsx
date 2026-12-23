"use client";

import { useState } from "react";
import { Check, Plus } from "lucide-react";
import { Registration } from "./assistant-register";

type Counts = Record<string, number | undefined>;

/** Review controls edit the local draft. Only the composer can submit the question. */
export function AssistantReview({ topic, counts, onAdd }: { topic: string; counts: Counts; onAdd: (question: string) => void }) {
  const [added, setAdded] = useState<string[]>([]);
  const production = topic === "הזמנות בבינה";
  const questions = production
    ? ["מי הלקוחות שיושפעו?", "מה צריך לצאת היום?", "אילו חומרים חסרים?"]
    : topic === "גבייה"
      ? ["למי לפנות קודם?", "אילו חשבוניות בפיגור מעל חודש?"]
      : ["מי הלקוחות המובילים?", "מה השתנה לעומת אשתקד?"];
  return (
    <section className="ask-review">
      <div className="review-status">טיוטה לעריכה · טרם נשלחה<Registration /></div>
      <h3>{production ? "מה לתעדף בייצור?" : topic === "גבייה" ? "מה לתעדף בגבייה?" : "מה השתנה בהכנסות?"}</h3>
      {production && typeof counts.lateBinaOrders === "number" && typeof counts.late === "number" ? (
        <div className="review-sources">
          <div><span>הזמנות באיחור בבינה</span><strong>{counts.lateBinaOrders}</strong></div>
          <div><span>עבודות באיחור ברצפת הייצור</span><strong>{counts.late}</strong></div>
          <p>אותה פק״ע יכולה להופיע בשני המקורות. אין לחבר את המספרים.</p>
        </div>
      ) : null}
      <h4>אפשר להוסיף לשאלה</h4>
      {questions.map(question => (
        <button key={question} type="button" disabled={added.includes(question)} onClick={() => {
          onAdd(question);
          setAdded(prev => [...prev, question]);
        }}>
          {question}
          {added.includes(question) ? <span>נוסף <Check size={16} aria-hidden /></span> : <Plus size={18} aria-hidden />}
        </button>
      ))}
    </section>
  );
}
