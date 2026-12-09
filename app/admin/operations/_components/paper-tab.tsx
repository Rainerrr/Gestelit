"use client";
import { Fragment, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  defaultPaperRange,
  summarizePaper,
  type PaperAnalysis,
} from "@/lib/paper/summary";

const MISSING_UNIT = "יחידה חסרה";
const selectClass = "h-10 w-full rounded-md border bg-background px-3 text-sm";
const num = (v: number | null | undefined, digits = 0) =>
  v == null ? null : v.toLocaleString("he-IL", { maximumFractionDigits: digits });
const currencyLabel = (c: string) => (c === "UNKNOWN" ? "מטבע לא ידוע" : c);

export function PaperTab({ onContext }: { onContext?: (c: Record<string, string>) => void }) {
  const initial = useMemo(() => defaultPaperRange(), []);
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [type, setType] = useState("");
  const [data, setData] = useState<PaperAnalysis | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [page, setPage] = useState(0);
  const query = new URLSearchParams({ from, to, type }).toString();

  useEffect(() => {
    onContext?.({ dateFrom: from, dateTo: to, paperType: type });
  }, [from, to, type, onContext]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setBusy(true);
      setError("");
      try {
        const r = await fetch(`/api/admin/paper?${query}`, { signal: controller.signal });
        if (!r.ok) throw Error();
        const body = (await r.json()) as PaperAnalysis;
        if (!controller.signal.aborted) {
          setData(body);
          setPage(0);
        }
      } catch {
        if (!controller.signal.aborted) setError("לא הצלחנו לטעון את נתוני הנייר. בדקו את התאריכים ונסו שוב.");
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    }, 250);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [query]);

  const summary = useMemo(() => (data ? summarizePaper(data.rows, data) : []), [data]);
  const rows = data?.rows ?? [];
  const pages = Math.max(1, Math.ceil(rows.length / 50));
  const current = Math.min(page, pages - 1);

  return (
    <div className="space-y-6">
      <Card className="grid gap-4 p-5 md:grid-cols-4">
        <label className="text-sm">
          מתאריך
          <Input type="date" dir="ltr" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="text-sm">
          עד תאריך
          <Input type="date" dir="ltr" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <label className="text-sm">
          סוג נייר
          <select className={selectClass} value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">כל הסוגים</option>
            {(data?.paperTypes ?? []).map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <Button asChild variant="outline" className="self-end">
          <a href={`/api/admin/paper?${query}&export=xlsx`}>ייצוא ל-Excel</a>
        </Button>
      </Card>
      {error && <p role="status">{error}</p>}
      {busy && <p role="status">טוען…</p>}
      {data && !busy && (
        <>
          <p className="text-sm text-muted-foreground">
            טווח: <bdi>{new Date(data.from).toLocaleDateString("he-IL")}</bdi> עד{" "}
            <bdi>{new Date(data.to).toLocaleDateString("he-IL")}</bdi> ·{" "}
            <bdi>{num(data.coverage.paperLines)}</bdi> שורות נייר מתוך{" "}
            <bdi>{num(data.coverage.invoiceLinesInRange)}</bdi> שורות חשבוניות ספק ·{" "}
            <bdi>{num(data.coverage.missingUnitLines)}</bdi> שורות ללא יחידה. מטבעות אינם מאוחדים; כמות
            ומחיר ליחידה מוצגים רק כשיש יחידה, וטונות רק ביחידות טון או ק״ג.
          </p>
          {data.coverage.unconfirmedLines > 0 && (
            <p className="flex items-center gap-2 text-sm">
              <span className="inline-block size-2 shrink-0 rounded-full bg-amber-500" aria-hidden />
              סיווג סוגי הנייר נעשה לפי שם הפריט וממתין לאישור מנהלת הרכש (
              <bdi>{num(data.coverage.unconfirmedLines)}</bdi> שורות).
            </p>
          )}
          <div>
            <h2 className="text-lg font-semibold">כמה קנינו מכל סוג נייר בשנה</h2>
          </div>
          <Card className="min-w-0 max-w-full">
            <div className="max-h-[560px] overflow-auto">
              <table className="w-full text-right text-sm">
                <thead className="sticky top-0 bg-card">
                  <tr>
                    {["שנה", "מטבע", "סכום", "טון", "מחיר לטון", "שורות ללא יחידה", "ספקים"].map((h) => (
                      <th key={h} className="whitespace-nowrap border-b p-3 font-medium">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {summary.map((t) => (
                    <Fragment key={t.paperType}>
                      <tr className="border-b bg-muted/40">
                        <td colSpan={7} className="p-3">
                          <div className="flex flex-wrap items-center gap-4">
                            <span className="font-semibold">{t.paperType}</span>
                            {t.trend.length > 1 && (
                              <span className="flex items-center gap-2 text-xs text-muted-foreground">
                                <Sparkline values={t.trend.map((p) => p.amount)} labels={t.trend.map((p) => String(p.year))} />
                                מגמת סכום שנתית ב-{currencyLabel(t.trendCurrency ?? "")}
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                      {t.years.flatMap((y) =>
                        y.cells.map((c) => (
                          <tr key={`${t.paperType}-${y.year}-${c.currency}`} className="border-b last:border-0">
                            <td className="p-3">
                              <bdi>{y.year}</bdi>
                            </td>
                            <td className="p-3">{currencyLabel(c.currency)}</td>
                            <td className="p-3">
                              <bdi>{num(c.amount)}</bdi>
                            </td>
                            <td className="p-3">
                              {c.tons == null ? (
                                <span className="text-muted-foreground">לא ניתן לחשב</span>
                              ) : (
                                <>
                                  <bdi>{num(c.tons, 2)}</bdi>
                                  {c.tonsCoverage === "partial" && (
                                    <span className="mr-1 text-xs text-muted-foreground">(חלקי)</span>
                                  )}
                                </>
                              )}
                            </td>
                            <td className="p-3">
                              {c.pricePerTon == null ? (
                                <span className="text-muted-foreground">לא ניתן לחשב</span>
                              ) : (
                                <bdi>{num(c.pricePerTon)}</bdi>
                              )}
                            </td>
                            <td className="p-3">
                              <bdi>{num(c.missingUnitLines)}</bdi>
                            </td>
                            <td className="p-3">{c.suppliers.join(", ")}</td>
                          </tr>
                        )),
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
              {!summary.length && (
                <p className="p-8 text-center text-muted-foreground">לא נמצאו רכישות נייר בטווח שנבחר.</p>
              )}
            </div>
          </Card>
          <h2 className="text-lg font-semibold">לפי ספק, יחידה ומטבע</h2>
          <Card className="min-w-0 max-w-full">
            <div className="max-h-[520px] overflow-auto">
              <table className="w-full text-right text-sm">
                <thead className="sticky top-0 bg-card">
                  <tr>
                    {["סוג נייר", "שנה", "ספק", "יחידה", "מטבע", "כמות", "מחיר משוקלל ליחידה", "סכום", "חשבוניות"].map((h) => (
                      <th key={h} className="whitespace-nowrap border-b p-3 font-medium">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(current * 50, current * 50 + 50).map((r, i) => (
                    <tr key={i} className="border-b last:border-0">
                      <td className="p-3">{r.paper_type}</td>
                      <td className="p-3">
                        <bdi>{r.year}</bdi>
                      </td>
                      <td className="p-3">{r.supplier_name || <span className="text-muted-foreground">ספק לא ידוע</span>}</td>
                      <td className="p-3">{r.unit_missing ? <span className="text-muted-foreground">{MISSING_UNIT}</span> : r.unit}</td>
                      <td className="p-3">{currencyLabel(r.currency)}</td>
                      <td className="p-3">
                        {r.unit_missing || r.quantity == null ? (
                          <span className="text-muted-foreground">{MISSING_UNIT}</span>
                        ) : (
                          <bdi>{num(r.quantity, 2)}</bdi>
                        )}
                      </td>
                      <td className="p-3">
                        {r.unit_missing ? (
                          <span className="text-muted-foreground">{MISSING_UNIT}</span>
                        ) : r.weighted_unit_price == null ? (
                          <span className="text-muted-foreground">אין מחיר חיובי</span>
                        ) : (
                          <bdi>{num(r.weighted_unit_price, 2)}</bdi>
                        )}
                      </td>
                      <td className="p-3">
                        <bdi>{num(r.amount)}</bdi>
                      </td>
                      <td className="p-3">
                        <bdi>{num(r.invoice_count)}</bdi>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {pages > 1 && (
              <div className="flex items-center justify-between gap-3 border-t p-3">
                <Button variant="outline" disabled={current === 0} onClick={() => setPage(current - 1)}>
                  הקודם
                </Button>
                <span className="text-sm">
                  עמוד {current + 1} מתוך {pages}
                </span>
                <Button variant="outline" disabled={current === pages - 1} onClick={() => setPage(current + 1)}>
                  הבא
                </Button>
              </div>
            )}
          </Card>
          {data.rowsTruncated && <p>מוצגות 2,000 קבוצות בלבד. צמצמו את הטווח או בחרו סוג נייר.</p>}
          <details className="rounded-md border p-4 text-sm">
            <summary className="cursor-pointer font-medium">
              פריטים שסווגו כנייר (<bdi>{num(data.items.length)}</bdi>)
            </summary>
            <p className="mt-3 text-muted-foreground">
              הסיווג הוא הצעה ראשונית לפי שם הפריט. פריט שסווג לא נכון יתוקן ברשימת הפריטים לאחר אישור
              מנהלת הרכש.
            </p>
            <div className="mt-3 max-h-80 overflow-auto">
              <table className="w-full text-right">
                <thead>
                  <tr>
                    {["קוד פריט", "פריט", "סוג", "גרם", "מצב"].map((h) => (
                      <th key={h} className="border-b p-2 font-medium">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((item) => (
                    <tr key={item.item_code} className="border-b last:border-0">
                      <td className="p-2">
                        <bdi>{item.item_code}</bdi>
                      </td>
                      <td className="p-2">{item.item_name}</td>
                      <td className="p-2">{item.paper_type}</td>
                      <td className="p-2">{item.gsm ?? "—"}</td>
                      <td className="p-2">
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            className={`inline-block size-2 rounded-full ${item.needs_confirmation ? "bg-amber-500" : "bg-emerald-600"}`}
                            aria-hidden
                          />
                          {item.needs_confirmation ? "ממתין לאישור" : "מאושר"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </div>
  );
}

function Sparkline({ values, labels }: { values: number[]; labels: string[] }) {
  const w = 96,
    h = 24,
    max = Math.max(...values, 1);
  const step = values.length > 1 ? w / (values.length - 1) : 0;
  const points = values.map((v, i) => `${(w - i * step).toFixed(1)},${(h - 2 - (v / max) * (h - 4)).toFixed(1)}`);
  const short = (v: number) => v.toLocaleString("he-IL", { notation: "compact", maximumFractionDigits: 1 });
  const last = values.length - 1;
  // RTL: the first year sits on the right, the latest on the left, with their amounts.
  return (
    <span className="inline-flex items-center gap-1.5 tabular-nums" data-testid="paper-sparkline">
      <span className="flex flex-col items-center leading-tight">
        <span className="font-medium text-foreground">{short(values[0])}</span>
        <span>{labels[0]}</span>
      </span>
      <svg
        width={w}
        height={h}
        viewBox={`0 0 ${w} ${h}`}
        className="text-slate-500"
        role="img"
        aria-label={labels.map((l, i) => `${l}: ${values[i].toLocaleString("he-IL")}`).join(", ")}
      >
        <polyline points={points.join(" ")} fill="none" stroke="currentColor" strokeWidth="1.5" />
        {points.map((p, i) => {
          const [x, y] = p.split(",");
          return (
            <g key={i}>
              <circle cx={x} cy={y} r="1.75" fill="currentColor" />
              <circle cx={x} cy={y} r="6" fill="transparent">
                <title>{`${labels[i]}: ${values[i].toLocaleString("he-IL")}`}</title>
              </circle>
            </g>
          );
        })}
      </svg>
      <span className="flex flex-col items-center leading-tight">
        <span className="font-medium text-foreground">{short(values[last])}</span>
        <span>{labels[last]}</span>
      </span>
    </span>
  );
}
