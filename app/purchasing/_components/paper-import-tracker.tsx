"use client";
import { useState } from "react";
import { AskChip } from "@/components/ai/ask-chip";
import type { paperImports } from "@/lib/data/paper-imports";
import { date, money2 } from "@/lib/format/display";
import { useJson } from "./use-json";

const n = (v: number, digits = 3) => v.toLocaleString("en-US", { maximumFractionDigits: digits });
const cash = (v: number | null, currency: string | null) =>
  v != null && currency ? (
    <bdi dir="ltr">
      {n(v, 2)} {currency}
    </bdi>
  ) : (
    "חסר אומדן"
  );
export function PaperImportTracker({ from, to }: { from: string; to: string }) {
  const [openOnly, setOpenOnly] = useState(true);
  const { data, error, retry } = useJson<Awaited<ReturnType<typeof paperImports>>>(
    "/api/admin/operations?view=paper-imports&from=" + from + "&to=" + to,
  );
  if (error)
    return (
      <button className="p-3 text-primary" onClick={retry}>
        לא ניתן לטעון את הזמנות הנייר · ניסיון חוזר
      </button>
    );
  if (!data || data.from !== from || data.to !== to) return <p className="p-3">בודקים הזמנות נייר…</p>;
  const rows = data.orders.filter((o) => !openOnly || o.pending > 0);
  return (
    <section className="border-t bg-card p-3" aria-label="מעקב ייבוא נייר">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold">ייבוא נייר · יתרה להזמנות בטווח הנבחר</h3>
          <p className="mt-1">
            {data.open} פתוחות · {data.partial} חלקיות · {data.completed} הושלמו{" "}
            {data.review > 0 && <> · {data.review} לבדיקה</>}
          </p>
        </div>
        <AskChip
          requires="get_purchase_advisor"
          label="מה עדיין פתוח?"
          prompt={`בדוק מעקב ייבוא נייר להזמנות מהתקופה ${from} עד ${to}. אילו הזמנות פתוחות או חלקיות לפי Y? הצג מספרים, טונות שנותרו ואומדן במטבע המקורי, מה ללא מחיר ומה כבר חויב למרות שפתוח.`}
        />
      </div>
      <div className="my-2 flex flex-wrap items-baseline gap-x-5 gap-y-1 rounded-md bg-primary/5 px-3 py-2">
        <strong>
          {data.outstandingTons != null ? (
            <>
              <bdi>{n(data.outstandingTons)}</bdi> טון פתוחים
            </>
          ) : data.open + data.partial ? (
            "חסר משקל לחלק מהיתרה"
          ) : (
            "אין יתרה פתוחה"
          )}
        </strong>
        {data.pricedOutstanding.map((x) => (
          <span key={x.currency}>אומדן לסחורה שתומחרה · {cash(x.amount, x.currency)}</span>
        ))}
        {data.unpricedOrders > 0 && (
          <span className="font-medium">
            {data.unpricedOrders === 1 ? "הזמנה אחת ללא אומדן מלא" : data.unpricedOrders + " הזמנות ללא אומדן מלא"}
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1">
          {[true, false].map((x) => (
            <button
              key={String(x)}
              type="button"
              aria-pressed={openOnly === x}
              onClick={() => setOpenOnly(x)}
              className={
                "min-h-9 rounded-md px-3 " + (openOnly === x ? "bg-primary text-primary-foreground" : "border")
              }
            >
              {x ? "יתרה פתוחה" : "כל ההזמנות"}
            </button>
          ))}
        </div>
        <span className="text-xs text-muted-foreground">
          כותרת ״ייבוא״ · שורה הושלמה כשהמק״ט מתחיל ב־Y · חשבוניות לבקרת עלות בלבד
        </span>
      </div>
      {from < "2026-01-01" && (
        <p className="my-1 text-xs">
          ברשומות הישנות לא נמצא סימון Y. יש לאמת מול הרכש לפני הסקת מסקנות על משלוחים היסטוריים.
        </p>
      )}
      {!rows.length && <p className="py-3">אין הזמנות מתאימות בטווח שנבחר</p>}
      {rows.map((o) => (
        <details className="mt-2 border-t" key={o.document + "-" + o.date}>
          <summary className="cursor-pointer py-2 marker:text-primary">
            <span className="font-medium">
              <bdi>#{o.document}</bdi> · {o.supplier} · {o.status}
            </span>
            <span className="ms-2 text-xs text-muted-foreground">{date(o.date)}</span>
            <span className="mt-1 flex flex-wrap items-baseline gap-x-4 gap-y-1 ps-4">
              <span>
                {o.pending ? "יתרה" : "משקל"} ·{" "}
                {(o.pending ? o.remainingTons : o.tons) != null
                  ? n((o.pending ? o.remainingTons : o.tons)!) + " טון"
                  : "לאימות"}
              </span>
              <span>{cash(o.pending ? o.remainingEstimate : o.estimate, o.currency)}</span>
              <span>
                {o.invoiceNumbers.length ? (
                  <>
                    חשבוניות <bdi>{o.invoiceNumbers.join(", ")}</bdi>{" "}
                    {o.actualILS != null && (
                      <>
                        · <bdi>{money2(o.actualILS)}</bdi>
                      </>
                    )}
                  </>
                ) : (
                  "טרם אותרה חשבונית מקושרת"
                )}
              </span>
              {o.deltaILS != null && (
                <strong>
                  פער מול אומדן · <bdi>{money2(o.deltaILS)}</bdi>
                </strong>
              )}
            </span>
          </summary>
          <div className="space-y-2 rounded-md border bg-muted/20 p-3">
            {o.lines.map((l, i) => (
              <div key={i} className="space-y-1 border-b pb-2 last:border-none">
                <p>
                  <strong>{l.complete ? "הושלמה" : "פתוחה"}</strong> · <bdi>{l.item}</bdi> · {l.label}
                </p>
                <p>
                  {l.weight ? (
                    "כמות בטונות"
                  ) : l.sheets && l.length && l.width && l.gsm ? (
                    <>
                      <bdi dir="ltr">
                        {n(l.sheets)} × {l.length} × {l.width} × {l.gsm} ÷ 10¹⁰
                      </bdi>{" "}
                      · גיליונות × אורך בס״מ × רוחב בס״מ × גרם למ״ר
                    </>
                  ) : l.sheets ? (
                    "מידות חסרות"
                  ) : (
                    "יחידת כמות לאימות"
                  )}{" "}
                  ·{" "}
                  {l.tons != null ? (
                    <>
                      <bdi>{n(l.tons, 6)}</bdi> טון
                    </>
                  ) : (
                    "חסר משקל"
                  )}
                </p>
                {l.conflict && (
                  <p className="text-amber-700 dark:text-amber-300">המידות בתיאור שונות. החישוב לפי המק״ט.</p>
                )}
                <p>
                  {l.price != null ? (
                    <>
                      מחיר לטון מההערה · {cash(l.price, l.currency)} · {cash(l.estimated, l.currency)}
                    </>
                  ) : (
                    "חסר מחיר חד־משמעי בהערות"
                  )}
                </p>
                {l.ambiguous && <p>מספר שורות לאותו מק״ט · נדרשת התאמה ידנית</p>}
                {!!l.invoiceNumbers.length && (
                  <p>
                    חשבונית <bdi>{l.invoiceNumbers.join(", ")}</bdi> ·{" "}
                    {l.actualILS != null ? money2(l.actualILS) : "סכום לא אומת"}{" "}
                    {l.invoicedTons != null && <>· {n(l.invoicedTons, 6)} טון לפי החשבונית (הערכה) </>}
                    {l.delta != null ? (
                      <>
                        · שער {l.fx} · פער <bdi>{money2(l.delta)}</bdi>
                      </>
                    ) : (
                      "· חסר בסיס השוואה באותו מטבע"
                    )}
                  </p>
                )}
              </div>
            ))}
            {o.estimatedILS != null && (
              <p>
                אומדן לפי שערי החשבונית · <bdi>{money2(o.estimatedILS)}</bdi>
              </p>
            )}
            {o.termsReview && <p>יש לבדוק את תנאי השחרור וההובלה בהערה בבינה. הסכום מבוסס על מחירי הטון בלבד.</p>}
            <AskChip
              requires="get_purchase_advisor"
              label={"בדיקת הזמנה " + o.document}
              prompt={`הצלב ייבוא נייר בהזמנה ${o.document} מתאריך ${o.date} מול חשבוניות הספק. בדוק את שורות הנייר לפי Y, כמויות, מחיר לטון מההערות, שער ופערי עלות. אל תסיק סטטוס מהחשבונית.`}
            />
          </div>
        </details>
      ))}
      <p className="mt-2 text-xs text-muted-foreground">
        האומדן לפי מחיר לטון בהערות. הפער מחושב כסכום החשבונית פחות האומדן לפי שער החשבונית. לא כולל תוספות נפרדות.
        חשבוניות נבדקות עד {date(data.invoicesThrough)}.
      </p>
    </section>
  );
}
