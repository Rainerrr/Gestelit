"use client";
import type { purchasingAlerts } from "@/lib/data/purchase-advisor";
import { date, money2, unitPrice } from "@/lib/format/display";
import { AskChip } from "@/components/ai/ask-chip";
import { useJson } from "./use-json";

const frame = "min-w-0 rounded-lg border border-primary/20 bg-gradient-to-l from-primary/5 to-card text-[13px]";
function Retry({ retry }: { retry: () => void }) {
  return (
    <button className="p-3 text-primary" onClick={retry}>
      הנתונים לא נטענו · ניסיון נוסף
    </button>
  );
}
export function PurchaseAlerts({ from, to }: { from: string; to: string }) {
  const { data, error, retry } = useJson<Awaited<ReturnType<typeof purchasingAlerts>>>(
    `/api/admin/operations?view=purchase-alerts&from=${from}&to=${to}`,
  );
  if (error) return <Retry retry={retry} />;
  if (!data?.range || data.range.from !== from || data.range.to !== to)
    return <p className="text-xs text-muted-foreground">בודקים שינויי מחיר ומלאי…</p>;
  const { counts } = data;
  return (
    <details className={frame}>
      <summary className="cursor-pointer px-3 py-2 leading-6">
        <strong className="text-primary">מעקב רכש</strong> · {counts.rises} עליות מחיר · {counts.savings} חלופות זולות
        יותר · {counts.stock} פריטי מלאי לבדיקה {data.importFiles > 0 && <> · {counts.overruns} חריגות ייבוא</>}
      </summary>
      <div className="space-y-3 border-t px-3 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>חשבוניות בטווח הנבחר · מלאי נכון ל־{date(data.synced)} · כל הספקים</span>
          <AskChip
            label="מה כדאי לבדוק קודם?"
            requires="get_purchase_advisor"
            prompt={`בדוק התראות רכש לכל הספקים בין ${from} ל־${to}. תעדף שלוש בדיקות לפי היקף כספי וסיכון. ציין חשבוניות, מק״טים ומגבלות מלאי.`}
          />
        </div>
        <div className="grid gap-3 lg:grid-cols-3">
          <section>
            <strong>התייקרויות</strong>
            {data.rises.map((r, i) => (
              <p key={i} className="border-t py-2">
                {r.supplier} · {r.label}
                <br />
                <bdi>{unitPrice(r.priorPriceILS)}</bdi> בחשבונית {r.priorInvoice} לעומת{" "}
                <bdi>{unitPrice(r.unitILS)}</bdi> בחשבונית {r.invoice} · <bdi>+{r.risePercent}%</bdi> ל{r.unit}
              </p>
            ))}
          </section>
          <section>
            <strong>חלופות לפי רכישות קודמות</strong>
            {data.savings.map((r, i) => (
              <p key={i} className="border-t py-2">
                {r.label} · פער משוער <bdi>{money2(r.potentialILS)}</bdi>
                <br />
                {r.supplier} ({r.invoice}) מול {r.alternative} ({r.otherInvoice})
              </p>
            ))}
          </section>
          <section>
            <strong>מתחת לסף המלאי</strong>
            {data.lowStock.map((r) => (
              <p key={r.item} className="border-t py-2">
                <bdi>{r.item}</bdi> · {r.label}
                <br />
                יתרה <bdi>{r.stock}</bdi> · סף {r.threshold} {!r.managed && " · נדרש אימות מלאי"}
              </p>
            ))}
          </section>
        </div>
        {data.overruns.map((r) => (
          <p key={r.reference}>
            חריגה בתיק {r.reference} · {money2(r.excess)}
          </p>
        ))}
        <p className="text-xs text-muted-foreground">
          עד 10 השוואות מכל סוג. הפרש של 5% לפחות לאותו פריט ויחידה במחיר נטו, בכמות דומה ובפער של עד 180 יום. המחיר
          ההיסטורי דורש הצעה עדכנית. יש לאמת יתרות מול המחסן לפני הזמנה.
        </p>
      </div>
    </details>
  );
}
