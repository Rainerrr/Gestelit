"use client";
import { useState, useRef, type ReactNode } from "react";
import {
  ArrowRight,
  ChartNoAxesCombined,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  CircleAlert,
  FileSpreadsheet,
  Layers3,
  ReceiptText,
  Search,
  X,
} from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { AskChip } from "@/components/ai/ask-chip";
import { useAssistantScreenContext } from "@/components/ai/use-assistant-screen-context";
import type { paperImports } from "@/lib/data/paper-imports";
import type { importRegister } from "@/lib/data/purchase-advisor";
import { date, money2 } from "@/lib/format/display";
import { israelToday } from "@/lib/procurement/range";
import { useJson } from "./use-json";
import s from "./imports.module.css";

type Book = Awaited<ReturnType<typeof paperImports>>;
type Order = Book["orders"][number];
type Line = Order["lines"][number];
const n = (v: number, digits = 3) => v.toLocaleString("en-US", { maximumFractionDigits: digits });
const cash = (v: number | null, currency: string | null) =>
  v != null && currency ? (
    <bdi dir="ltr">{new Intl.NumberFormat("en-US", { style: "currency", currency }).format(v)}</bdi>
  ) : (
    "ללא מחיר"
  );
const weight = (v: number | null) => (v == null ? "לאימות" : <bdi>{n(v)} טון</bdi>);
const needs = (o: Order) =>
  !o.lines.length ||
  o.lines.some((l) => l.conflict || l.ambiguous || l.estimated == null || (!l.complete && l.invoiceNumbers.length > 0));
const sections = ["overview", "orders", "invoices", "costs"] as const;
const tabs = ["סקירה", "הזמנות ייבוא", "חשבוניות", "תיקי עלות"];
export function usePaperSection() {
  const view = useSearchParams()?.get("view");
  return sections.find((v) => v === view) ?? "overview";
}
function PaperStack() {
  return (
    <svg className={s.art} aria-hidden viewBox="0 0 310 180" fill="none">
      <defs>
        <linearGradient id="sheet-face" x1="0" y1="0" x2=".9" y2=".8">
          <stop stopColor="#ffffff" />
          <stop offset="1" stopColor="#cfadff" />
        </linearGradient>
      </defs>
      <g transform="translate(1 10)">
        {Array.from({ length: 18 }, (_, i) => (
          <path
            key={i}
            d="M52 66 139 20 257 57 169 109Z"
            transform={"translate(0 " + (54 - i * 2.4) + ")"}
            fill={i % 4 === 1 ? "#b690f2" : "#7547bf"}
            stroke="#e2cbff"
            strokeWidth=".9"
          />
        ))}
        <path d="M52 66 139 20 257 57 169 109Z" fill="url(#sheet-face)" />
        <path d="M52 66Q91 34 132 8L253 42Q218 76 169 109Z" fill="#eee4fe" stroke="white" />
        <path d="M52 66Q97 33 114 -3L240 22Q214 82 169 109Z" fill="url(#sheet-face)" stroke="#fff" />
        <path d="M63 62Q95 36 118 4L226 26Q206 69 166 100Z" stroke="#8d62be" strokeDasharray="3 3" />
        <path d="m33 125 123 45m-120-49-6 9m123 45 6-9m17 6 99-59m-5-3 7 7" stroke="#dcc2ff" opacity=".63" />
      </g>
    </svg>
  );
}
function Pending({ error, retry }: { error: string | null; retry: () => void }) {
  return error ? (
    <div role="alert" className={s.empty}>
      לא ניתן לטעון את הנתונים <button onClick={retry}>ניסיון חוזר</button>
    </div>
  ) : (
    <div role="status" className={s.loading}>
      טוענים מסמכים מבינה…
    </div>
  );
}
function usePeriod() {
  const today = israelToday();
  const selected = useSearchParams()?.get("importYear") ?? "";
  const year =
    /^20[0-9]{2}$/.test(selected) && selected >= "2018" && selected <= today.slice(0, 4) ? selected : today.slice(0, 4);
  return { today, year, from: year + "-01-01", to: today.startsWith(year) ? today : year + "-12-31" };
}
export function PaperNavigation() {
  const view = usePaperSection();
  const params = useSearchParams();
  const router = useRouter();
  const { today, year } = usePeriod();
  function change(section: (typeof sections)[number], newYear?: string) {
    const next = new URLSearchParams(params?.toString());
    if (section === "overview") next.delete("view");
    else next.set("view", section);
    if (newYear) next.set("importYear", newYear);
    const href = "/purchasing/paper" + (next.size ? "?" + next.toString() : "");
    if (newYear) router.replace(href, { scroll: false });
    else if (section !== view) router.push(href, { scroll: false });
  }
  return (
    <div className={s.space} style={{ paddingBottom: 0 }}>
      <nav className={s.nav} aria-label="מסכי נייר">
        <div>
          {[ChartNoAxesCombined, Layers3, ReceiptText, FileSpreadsheet].map((Icon, i) => (
            <button key={i} aria-pressed={view === sections[i]} onClick={() => change(sections[i])}>
              <Icon />
              {tabs[i]}
            </button>
          ))}
        </div>
        {(view === "orders" || view === "invoices") && (
          <label>
            <CalendarDays />
            <select aria-label="שנת מסמכי ייבוא" value={year} onChange={(e) => change(view, e.target.value)}>
              {Array.from({ length: Number(today.slice(0, 4)) - 2017 }, (_, i) => (
                <option key={i}>{Number(today.slice(0, 4)) - i}</option>
              ))}
            </select>
            <ChevronDown />
          </label>
        )}
      </nav>
    </div>
  );
}
export function ImportWorkspace({ children }: { children: ReactNode }) {
  const view = usePaperSection();
  const { year, from, to } = usePeriod();
  return (
    <div dir="rtl" className={s.space}>
      {view === "orders" ? (
        <Orders key={year} from={from} to={to} />
      ) : view === "invoices" ? (
        <Invoices key={year} from={from} to={to} />
      ) : (
        children
      )}
    </div>
  );
}
function Orders({ from, to }: { from: string; to: string }) {
  const { data, error, retry } = useJson<Book>("/api/admin/operations?view=paper-imports&from=" + from + "&to=" + to);
  const [filter, setFilter] = useState(0);
  const [search, setSearch] = useState("");
  const [current, setCurrent] = useState<number | null>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const selected = data?.orders.find((o) => o.document === current);
  const filters = ["פתוחות", "הושלמו", "לבדיקה", "הכול"];
  useAssistantScreenContext({
    title: "ייבוא נייר",
    screen: "imports",
    tab: filters[filter],
    filters: {
      מתאריך: from,
      עד: to,
      ...(selected ? { הזמנה: String(current) } : {}),
      ...(search ? { חיפוש: search } : {}),
    },
    counts: { rows: data?.orders.length ?? 0, open: (data?.open ?? 0) + (data?.partial ?? 0) },
    freshness: data?.synced,
  });
  if (error || !data) return <Pending error={error} retry={retry} />;
  const counts = [data.open + data.partial, data.completed, data.orders.filter(needs).length, data.orders.length];
  const rows = data.orders.filter((o) =>
    search.trim()
      ? [o.supplier, o.document, ...o.invoiceNumbers, ...o.lines.map((l) => l.item)]
          .join(" ")
          .toLowerCase()
          .includes(search.trim().toLowerCase())
      : [o.pending > 0, o.status === "הושלמה", needs(o), true][filter],
  );
  const select = (value: number | null) => {
    setCurrent(value);
    requestAnimationFrame(() => {
      anchor.current?.scrollIntoView({ block: "start" });
      anchor.current?.focus({ preventScroll: true });
    });
  };
  const unpriced = data.orders.filter((o) => o.pending && o.remainingEstimate == null);
  const missing = unpriced.reduce((t, o) => t + (o.remainingTons ?? 0), 0);
  return (
    <div
      ref={anchor}
      tabIndex={-1}
      className={s.anchor}
      onKeyDown={(e) => {
        if (e.key === "Escape" && selected) select(null);
      }}
    >
      {selected ? (
        <Detail order={selected} back={() => select(null)} />
      ) : (
        <>
          <div className={s.banner}>
            <PaperStack />
            <div>
              <span>יתרה פתוחה</span>
              <strong>
                {data.outstandingTons != null ? (
                  <>
                    <bdi>{n(data.outstandingTons)}</bdi> <small>טון</small>
                  </>
                ) : counts[0] ? (
                  "חסר משקל"
                ) : (
                  "אין יתרה"
                )}
              </strong>
              <p>
                {data.open === 1 ? "הזמנה אחת פתוחה" : data.open + " פתוחות"}{" "}
                {data.partial > 0 && <> · {data.partial === 1 ? "אחת חלקית" : data.partial + " חלקיות"}</>}
              </p>
            </div>
            <div>
              <span>שווי היתרה שתומחרה</span>
              <strong>
                {data.pricedOutstanding.map((x) => (
                  <span key={x.currency}>{cash(x.amount, x.currency)}</span>
                ))}
                {!data.pricedOutstanding.length && "—"}
              </strong>
              <p>
                {unpriced.length ? (missing ? weight(missing) : unpriced.length) : "כל היתרה תומחרה"}
                {unpriced.length > 0 && (missing ? " ללא מחיר" : " ללא אומדן")}
              </p>
            </div>
          </div>
          {from < "2026-01-01" && <p className={s.warn}>לפני 2026 אין סימוני Y. יש לאמת את מצב ההזמנות מול הרכש.</p>}
          <div className={s.tools}>
            <label>
              <Search />
              <input
                aria-label="חיפוש הזמנות"
                placeholder="חיפוש ספק, מסמך או מק״ט"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {search && (
                <button aria-label="ניקוי חיפוש" onClick={() => setSearch("")}>
                  <X />
                </button>
              )}
            </label>
            <AskChip
              className={s.ask}
              requires="get_purchase_advisor"
              label="מה עדיין פתוח?"
              prompt={`בדוק מעקב ייבוא נייר להזמנות מהתקופה ${from} עד ${to}. אילו הזמנות פתוחות או חלקיות לפי Y? הצג מספרים, טונות שנותרו ואומדן במטבע המקורי, מה ללא מחיר ומה כבר חויב למרות שפתוח.`}
            />
          </div>
          <div className={s.list}>
            <div className={s.filters}>
              {search.trim() ? (
                <p>חיפוש בכל המצבים · {rows.length} תוצאות</p>
              ) : (
                filters.map((f, i) => (
                  <button key={i} aria-pressed={filter === i} onClick={() => setFilter(i)}>
                    {f}
                    <bdi>{counts[i]}</bdi>
                  </button>
                ))
              )}
            </div>
            <div className={s.headers}>
              <span>ספק והזמנה</span>
              <span>מצב</span>
              <span>משקל {filter === 1 ? "הזמנה" : "למעקב"}</span>
              <span>{filter === 1 ? "אומדן הזמנה" : "אומדן סחורה"}</span>
              <span>בקרת חשבונית</span>
            </div>
            {rows.map((o) => (
              <button
                key={o.document}
                className={s.row}
                onClick={() => select(o.document)}
                aria-label={"פרטי הזמנה " + o.document}
              >
                <span className={s.vendor}>
                  <strong>{o.supplier || "ספק " + o.code}</strong>
                  <small>
                    <bdi>#{o.document}</bdi>
                    <i />
                    {date(o.date)}
                  </small>
                </span>
                <span className={s.status} data-state={o.status}>
                  {o.status}
                </span>
                <span className={s.mass}>
                  {o.pending ? weight(o.remainingTons) : weight(o.tons)}
                  <small>
                    <bdi dir="ltr">
                      {o.done} / {o.lines.length}
                    </bdi>{" "}
                    שורות הושלמו
                  </small>
                </span>
                <span className={s.cost}>
                  {o.pending ? cash(o.remainingEstimate, o.currency) : cash(o.estimate, o.currency)}
                  {o.pending > 0 && o.done > 0 && <small>לשורות הפתוחות</small>}
                </span>
                <span className={s.audit} data-warn={needs(o)}>
                  {needs(o) ? <CircleAlert /> : o.completeMatch ? <Check /> : null}
                  {o.lines.some((l) => l.conflict) ? (
                    "פער במידות"
                  ) : o.pending && o.remainingEstimate == null ? (
                    "חסר מחיר"
                  ) : o.invoiceNumbers.length ? (
                    <>
                      חשבונית <bdi>{o.invoiceNumbers.join(", ")}</bdi>
                    </>
                  ) : (
                    "טרם קושרה"
                  )}
                </span>
                <ChevronLeft className={s.next} />
              </button>
            ))}
            {!rows.length && (
              <div className={s.empty}>
                {search ? "אין הזמנות שתואמות לחיפוש" : "אין הזמנות בתצוגה זו"}{" "}
                <button
                  onClick={() => {
                    setSearch("");
                    setFilter(3);
                  }}
                >
                  כל ההזמנות
                </button>
              </div>
            )}
          </div>
          <p className={s.meta}>
            בינה · {date(from)} – {date(to)} · הסימון Y במק״ט קובע השלמה. חשבונית משמשת לבקרת עלות בלבד.
          </p>
        </>
      )}
    </div>
  );
}
function Detail({ order: o, back }: { order: Order; back: () => void }) {
  return (
    <div className={s.detail}>
      <div className={s.detailTop}>
        <button onClick={back}>
          <ArrowRight /> חזרה להזמנות
        </button>
        <AskChip
          className={s.ask}
          requires="get_purchase_advisor"
          label={"בדיקת הזמנה " + o.document}
          prompt={`הצלב ייבוא נייר בהזמנה ${o.document} מתאריך ${o.date} מול חשבוניות הספק. בדוק את שורות הנייר לפי Y, כמויות, מחיר לטון מההערות, שער ופערי עלות. אל תסיק סטטוס מהחשבונית.`}
        />
      </div>
      <div className={s.summary}>
        <header>
          <div>
            <small>
              הזמנה <bdi>#{o.document}</bdi> · {date(o.date)}
            </small>
            <h2>{o.supplier}</h2>
          </div>
          <span className={s.status} data-state={o.status}>
            {o.status}
          </span>
        </header>
        <div className={s.metrics}>
          <div>
            <small>משקל ההזמנה</small>
            <strong>{weight(o.tons)}</strong>
          </div>
          <div>
            <small>אומדן סחורה</small>
            <strong>{cash(o.estimate, o.currency)}</strong>
          </div>
          <div>
            <small>{o.invoiceNumbers.length ? "חשבונית " + o.invoiceNumbers.join(", ") : "חשבונית ספק"}</small>
            <strong>{o.actualILS != null ? <bdi>{money2(o.actualILS)}</bdi> : "טרם קושרה"}</strong>
          </div>
          <div>
            <small>{o.pending ? "יתרה פתוחה" : "פער מול האומדן"}</small>
            <strong>
              {o.pending ? (
                weight(o.remainingTons)
              ) : o.deltaILS != null ? (
                <bdi dir="ltr">{money2(o.deltaILS)}</bdi>
              ) : (
                "אין השוואה"
              )}
            </strong>
          </div>
        </div>
        {o.estimatedILS != null && (
          <p>
            אומדן לפי שערי החשבונית <bdi>{money2(o.estimatedILS)}</bdi>
          </p>
        )}
      </div>
      <h3>
        שורות נייר{" "}
        <small>
          {" "}
          · {o.done} מתוך {o.lines.length} הושלמו
        </small>
      </h3>
      <div className={s.list}>
        {o.lines.map((l, i) => (
          <Item key={i} l={l} />
        ))}
      </div>
      {o.termsReview && <p className={s.warn}>בהערת ההזמנה יש תנאי שחרור או הובלה. האומדן כולל את מחיר הטון בלבד.</p>}
    </div>
  );
}
function Item({ l }: { l: Line }) {
  return (
    <details className={s.item}>
      <summary>
        <div>
          <span className={s.status} data-state={l.complete ? "הושלמה" : "פתוחה"}>
            {l.complete ? "הושלמה" : "פתוחה"}
          </span>
          <bdi dir="ltr">{l.item}</bdi>
        </div>
        <div>
          <strong>
            {l.gsm ? l.gsm + " גרם למ״ר" : "משקל חסר"} ·{" "}
            <bdi dir="ltr">
              {l.length} × {l.width}
            </bdi>{" "}
            ס״מ
          </strong>
          <small>{l.sheets ? n(l.sheets) + " גיליונות" : l.weight ? "נרשם בטונות" : "כמות לאימות"}</small>
        </div>
        <div>
          <strong>{weight(l.tons)}</strong>
          <small>{cash(l.price, l.currency)} לטון</small>
        </div>
        <div>
          <strong>{cash(l.estimated, l.currency)}</strong>
          <small>
            {l.delta != null ? (
              <>
                פער <bdi dir="ltr">{money2(l.delta)}</bdi>
              </>
            ) : l.conflict ? (
              "פער בתיאור"
            ) : (
              "אומדן"
            )}
          </small>
        </div>
        <ChevronDown />
      </summary>
      <section>
        {l.conflict && <p className={s.warn}>המידות בתיאור שונות. החישוב לפי המק״ט.</p>}
        <p>{l.label}</p>
        {l.sheets && l.tons != null ? (
          <>
            <small>גיליונות × אורך בס״מ × רוחב בס״מ × גרם למ״ר</small>
            <bdi dir="ltr">
              {n(l.sheets)} × {l.length} × {l.width} × {l.gsm} ÷ 10¹⁰ = {n(l.tons, 8)}
            </bdi>
          </>
        ) : l.weight ? (
          "כמות בטונות ללא המרה"
        ) : (
          "נדרשת בדיקת המידות"
        )}
        <p>מחיר לטון מהערת ההזמנה · {cash(l.price, l.currency)}</p>
        {l.ambiguous && <p>כמה שורות לאותו מק״ט. נדרשת התאמה ידנית.</p>}
        {l.invoiceNumbers.length > 0 && (
          <p>
            חשבונית {l.invoiceNumbers.join(", ")} · {l.actualILS != null ? money2(l.actualILS) : "סכום לא אומת"}{" "}
            {l.invoicedTons != null && <>· כ־{n(l.invoicedTons, 6)} טון </>}
            {l.delta != null ? (
              <>
                · שער {l.fx} · פער <bdi dir="ltr">{money2(l.delta)}</bdi>
              </>
            ) : (
              "· חסר בסיס השוואה באותו מטבע"
            )}
          </p>
        )}
      </section>
    </details>
  );
}
function Invoices({ from, to }: { from: string; to: string }) {
  const { data, error, retry } = useJson<Awaited<ReturnType<typeof importRegister>>>(
    "/api/admin/operations?view=import-register&from=" + from + "&to=" + to,
  );
  useAssistantScreenContext({
    screen: "imports",
    title: "חשבוניות ייבוא",
    filters: { מתאריך: from, עד: to },
    counts: { rows: data?.invoices.length ?? 0 },
  });
  if (error || !data) return <Pending error={error} retry={retry} />;
  return (
    <div className={s.detail}>
      <div className={s.detailTop}>
        <h3>חשבוניות ספק</h3>
        <AskChip
          className={s.ask}
          label="בדיקת הזמנות ייבוא"
          requires="get_purchase_advisor"
          prompt={`אילו הזמנות טובין סומנו כייבוא בבינה מ־${from} עד ${to}? הצג את מספרי ההזמנות ואת מספר החשבוניות ושווי הסחורה בשקלים מספקי חומרי גלם בחו״ל בלבד. ציין בנפרד כמה חשבוניות נוספות מקושרות לבדיקה ואינן נכללות בסכום, והאם חסרות עלויות שילוח.`}
        />
      </div>
      {[true, false].map((direct) => (
        <section key={String(direct)} className={s.summary}>
          <header>
            <div>
              <small>{direct ? "סחורה מספקי חומרי גלם בחו״ל" : "מחוץ לסכום הרכש הישיר"}</small>
              <h2>
                {direct
                  ? data.directGoodsILS == null
                    ? "אין סכום מאומת"
                    : money2(data.directGoodsILS)
                  : "חשבוניות נוספות לבדיקה"}
              </h2>
            </div>
          </header>
          {data.invoices
            .filter((i) => i.direct === direct)
            .map((i) => (
              <div key={i.document + "-" + i.code} className={s.bill}>
                <div>
                  <strong>{i.supplier}</strong>
                  <small>
                    <bdi>#{i.document}</bdi> · {date(i.date)}
                  </small>
                </div>
                <span>{i.orderNumbers.length ? "הזמנה " + i.orderNumbers.join(", ") : "ללא שיוך ודאי"}</span>
                <strong>{i.goodsILS == null ? "לא אומת" : money2(i.goodsILS)}</strong>
              </div>
            ))}
        </section>
      ))}
      <p className={s.meta}>חשבוניות לפי תאריך חשבונית. עלויות השילוח והשחרור נבדקות בנפרד בתיקי העלות.</p>
    </div>
  );
}
