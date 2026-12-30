"use client";
import { PaperImportTracker } from "./paper-import-tracker";
import { useState } from "react";
import type { purchasingAlerts, importRegister } from "@/lib/data/purchase-advisor";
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

export function ImportRegister() {
  const [year, setYear] = useState("");
  const query = year ? "&from=" + year + "-01-01&to=" + year + "-12-31" : "";
  const { data, error, retry } = useJson<Awaited<ReturnType<typeof importRegister>>>(
    "/api/admin/operations?view=import-register" + query,
  );
  if (error) return <Retry retry={retry} />;
  if (!data || (year && !data.range.from.startsWith(year)) || (!year && data.range.source !== "default"))
    return <p className="text-xs text-muted-foreground">טוענים מסמכי ייבוא מבינה…</p>;
  return (
    <section className={frame}>
      <div className="flex flex-wrap items-center justify-between gap-2 p-3">
        <div>
          <h2 className="font-semibold">ייבוא בבינה · {data.range.label}</h2>
          <p className="mt-1">
            {data.orders.length === 1 ? "הזמנה אחת שסומנה כייבוא" : data.orders.length + " הזמנות שסומנו כייבוא"} ·{" "}
            {data.directInvoices === 1
              ? "חשבונית אחת מספק חומרי גלם בחו״ל"
              : data.directInvoices + " חשבוניות מספקי חומרי גלם בחו״ל"}{" "}
            {data.directGoodsILS != null && (
              <>
                ·{" "}
                <strong>
                  <bdi>{money2(data.directGoodsILS)}</bdi> סחורה בלבד
                </strong>
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <select
            value={year}
            aria-label="שנת מסמכי ייבוא"
            className="rounded border bg-card px-2"
            onChange={(e) => setYear(e.target.value)}
          >
            <option value="">מתחילת השנה</option>
            {Array.from(
              { length: Math.max(new Date().getFullYear() - 2018, 0) },
              (_, n) => new Date().getFullYear() - 1 - n,
            ).map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
          <AskChip
            label="בדיקת הזמנות ייבוא"
            requires="get_purchase_advisor"
            prompt={`אילו הזמנות טובין סומנו כייבוא בבינה מ־${data.range.from} עד ${data.range.to}? הצג את מספרי ההזמנות ואת מספר החשבוניות ושווי הסחורה בשקלים מספקי חומרי גלם בחו״ל בלבד. ציין בנפרד כמה חשבוניות נוספות מקושרות לבדיקה ואינן נכללות בסכום, והאם חסרות עלויות שילוח.`}
          />
        </div>
      </div>
      <PaperImportTracker key={data.range.from} from={data.range.from} to={data.range.to} />
      <details className="border-t px-3 py-2">
        <summary className="cursor-pointer font-medium text-primary">הזמנות וחשבוניות לפי מסמך</summary>
        <div className="mt-2 grid gap-4 lg:grid-cols-2">
          <div>
            <strong>הזמנות לפי תאריך הזמנה</strong>
            {data.orders.map((h, i) => (
              <div key={i} className="flex flex-wrap justify-between gap-1 border-t py-2">
                <span>
                  <bdi>#{h.document}</bdi> · {h.supplier}
                </span>
                <span>{date(h.date)}</span>
              </div>
            ))}
          </div>
          <div>
            <strong>חשבוניות לפי תאריך חשבונית</strong>
            {data.invoices.map((h, i) => (
              <div key={i} className="border-t py-2">
                <div className="flex flex-wrap justify-between gap-1">
                  <span>
                    <bdi>#{h.document}</bdi> · {h.supplier}
                  </span>
                  <bdi>{h.goodsILS != null ? money2(h.goodsILS) : "לא אומת"}</bdi>
                </div>
                <span className="text-xs text-muted-foreground">
                  {date(h.date)} ·{" "}
                  {h.orderNumbers.length ? "הזמנה " + h.orderNumbers.join(", ") : "ללא שיוך ודאי להזמנה"}
                  {!h.direct && " · מחוץ לסכום הספקים בחו״ל"}
                  {h.estimatedTons != null && " · כ־" + h.estimatedTons.toFixed(2) + " טון בהערכה"}
                </span>
              </div>
            ))}
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          עדכון {date(data.synced)} · השיוך דורש התאמת ספק ומספר הזמנה. חסרים תשלומי שילוח ושחרור. תיקי עלות שמזינים
          במערכת מוצגים בנפרד.
        </p>
      </details>
    </section>
  );
}
