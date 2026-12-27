"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ChevronDown, Copy, Download, Files, Search, Sparkles } from "lucide-react";
import { AppPage } from "@/components/sales/ui/app-page";
import { PageHeader } from "@/components/sales/ui/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { dimensions, partText, quoteDraft, type HistoricalQuote, type QuoteMatches } from "@/lib/sales/bina-quotes";
import { date } from "@/lib/sales/format";
import { useSalesSession } from "@/lib/sales/use-sales-session";
import { salesFetch, withQuery } from "@/lib/sales/fetcher";
import { askHref } from "@/lib/sales/overlay-links";

function price(q: HistoricalQuote) {
  return q.price
    ? q.price.toLocaleString("he-IL", { maximumFractionDigits: 4 }) + " " + (q.currency || "· מטבע לא צוין")
    : "ללא מחיר";
}

function Draft({ quote: q, close }: { quote: HistoricalQuote; close: () => void }) {
  const [customer, setCustomer] = useState(q.customer);
  const [body, setBody] = useState(quoteDraft(q));
  const [amount, setAmount] = useState(String(q.price ?? ""));
  const [currency, setCurrency] = useState(q.currency ?? "");
  const [message, setMessage] = useState("");
  const text = ["טיוטת הצעת מחיר", customer, body, amount && "מחיר מוצע " + amount + " " + (currency || "(יש לאמת מטבע)")]
    .filter(Boolean)
    .join("\n\n");
  function save() {
    const url = URL.createObjectURL(new Blob(["\uFEFF", text], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "draft-" + q.id + ".txt";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent dir="rtl" desktopBreakpoint="lg" className="sm:max-w-xl max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>טיוטה מהצעה {q.number}</DialogTitle>
          <DialogDescription>
            המחיר היסטורי. בדקו מחיר, מטבע ומע״מ לפני שימוש. הטיוטה זמנית ותימחק בסגירה. אין שליחה או שינוי בבינה.
          </DialogDescription>
        </DialogHeader>
        <label>
          לקוח
          <Input value={customer} onChange={(e) => setCustomer(e.target.value)} />
        </label>
        <label>
          מפרט וכמות
          <textarea
            rows={7}
            className="block w-full rounded-md border bg-background p-3 text-sm leading-6"
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label>
            מחיר מוצע
            <Input inputMode="decimal" dir="ltr" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <label>
            מטבע
            <Input value={currency} placeholder="לא צוין בבינה" onChange={(e) => setCurrency(e.target.value)} />
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(text);
                setMessage("הטיוטה הועתקה");
              } catch {
                setMessage("ההעתקה נכשלה. אפשר להוריד את הטיוטה.");
              }
            }}
          >
            <Copy />
            העתקת טיוטה
          </Button>
          <Button variant="outline" onClick={save}>
            <Download />
            הורדת טיוטה
          </Button>
        </div>
        <p role="status" className="text-sm">
          {message}
        </p>
      </DialogContent>
    </Dialog>
  );
}

const blank = { q: "", number: "", quantity: "", pages: "", size: "", from: "", to: "" };
const fields = [
  ["number", "מס׳ הצעה"],
  ["quantity", "כמות"],
  ["pages", "עמודים"],
  ["size", "מידות"],
  ["from", "מתאריך"],
  ["to", "עד תאריך"],
] as const;
export function QuoteLibrary() {
  const params = useSearchParams();
  const session = useSalesSession();
  const client = params.get("for") || "";
  const name = params.get("nameQuery") || "";
  const doc = params.get("doc") || "";
  return (
    <AppPage className="space-y-4">
      <PageHeader
        title="הצעות מחיר מבינה"
        showTitleOnPhone
        back={{ href: "/sales/clients", label: "לקוחות" }}
        context={
          <>
            <span className="lg:hidden font-bold text-foreground">הצעות מחיר מבינה</span>
            <span className="hidden lg:inline">חיפוש במפרטים ובמחירים קודמים</span>
          </>
        }
      />
      {session.user ? (
        <Library
          key={JSON.stringify([session.user.id, client, name, doc])}
          client={client}
          name={name}
          doc={doc}
          canAsk={session.canAskAi}
          canWrite={session.canWrite}
        />
      ) : (
        <p>{session.error ? "לא הצלחנו לבדוק הרשאות" : "בודקים הרשאות…"}</p>
      )}
    </AppPage>
  );
}

function Library({
  client,
  name,
  canAsk,
  canWrite,
  doc,
}: {
  doc: string;
  client: string;
  name: string;
  canAsk: boolean;
  canWrite: boolean;
}) {
  const [selected, selectDoc] = useState(doc);
  const [filters, change] = useState({ ...blank, q: name, number: doc.split("-")[1] ?? "" });
  const [similar, setSimilar] = useState("");
  const [offset, page] = useState(0);
  const [draft, setDraft] = useState<HistoricalQuote | null>(null);
  const [retry, refresh] = useState(0);
  const url = withQuery("/api/sales/quotes/history", { ...filters, client, similar, offset, doc: selected });
  const [loaded, setLoaded] = useState<{ url: string; result?: QuoteMatches }>();
  const current = loaded?.url === url ? loaded : undefined;
  const data = current?.result;
  useEffect(() => {
    const ctl = new AbortController();
    const timer = setTimeout(() => {
      salesFetch<QuoteMatches>(url, { signal: ctl.signal, cache: "no-store" })
        .then((result) => {
          if (!ctl.signal.aborted) setLoaded({ url, result });
        })
        .catch(() => {
          if (!ctl.signal.aborted) setLoaded({ url });
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [url, retry]);
  function set(key: keyof typeof blank, value: string) {
    selectDoc("");
    change({ ...filters, [key]: value });
    page(0);
  }
  function compare(id = "") {
    selectDoc("");
    change(blank);
    page(0);
    setSimilar(id);
    window.scrollTo({ top: 0 });
  }
  const scope = client.startsWith("crm:") ? "פניית CRM" : "כרטיס לקוח";
  return (
    <>
      <div className="rounded-xl border bg-gradient-to-l from-primary/10 via-card to-card p-3 md:p-5 space-y-3">
        <label className="relative block">
          <Search className="absolute start-3 top-3.5 size-5 text-primary" />
          <Input
            className="ps-11 h-12 bg-background"
            aria-label="חיפוש הצעה"
            type="search"
            maxLength={150}
            placeholder="שם לקוח, מס׳ הצעה או מפרט עבודה"
            value={filters.q}
            onChange={(e) => set("q", e.target.value)}
          />
        </label>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {fields.map(([key, label]) => {
            const kind = key === "from" || key === "to" ? "date" : key === "size" ? "text" : "number";
            return (
              <label key={key} className="min-w-0 text-xs text-muted-foreground">
                {label}
                <Input
                  className="mt-1 min-w-0 bg-background text-foreground"
                  dir="ltr"
                  type={kind}
                  placeholder={key === "size" ? "21×15" : undefined}
                  min={kind === "number" ? 1 : undefined}
                  value={filters[key]}
                  onChange={(e) => set(key, e.target.value)}
                />
              </label>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          {client && (
            <Link className="text-primary underline" href="/sales/quotes">
              {scope} {client.split(":")[1]} · לכל ההצעות
            </Link>
          )}
          {similar && <span>דומות במפרט להצעה {similar.split("-")[1]}</span>}
          {(similar || Object.values(filters).some(Boolean)) && (
            <button className="text-primary underline" onClick={() => compare()}>
              ניקוי חיפוש
            </button>
          )}
        </div>
      </div>
      {!current ? (
        <p role="status">מחפשים בהצעות מבינה…</p>
      ) : !data ? (
        <div role="alert">
          לא הצלחנו לטעון את ההצעות. בדקו את המסננים.{" "}
          <Button
            variant="outline"
            onClick={() => {
              setLoaded(undefined);
              refresh((n) => n + 1);
            }}
          >
            ניסיון נוסף
          </Button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap justify-between gap-1 text-sm" role="status">
            <strong>{data.total === 1 ? "הצעה אחת" : data.total.toLocaleString("he-IL") + " הצעות"} בהרשאות שלך</strong>
            <span className="text-muted-foreground">
              עדכון אחרון{" "}
              {new Date(data.synced).toLocaleString("he-IL", {
                timeZone: "Asia/Jerusalem",
                dateStyle: "short",
                timeStyle: "short",
              })}
            </span>
          </div>
          {!data.rows.length && (
            <p>
              {["bina:50319", "bina:518358", "bina:520871"].includes(client)
                ? "זהו כרטיס משותף. חפשו את שם הלקוח או את מספר ההצעה בכל ההצעות הזמינות לכם."
                : "לא נמצאו הצעות תואמות בהצעות הזמינות לך. נסו להסיר מסנן או לחפש בשם חלקי."}
            </p>
          )}
          <div className="divide-y rounded-xl border bg-card">
            {data.rows.map((q) => (
              <details key={q.id} className="group" open={selected === q.id || undefined}>
                <summary className="flex items-center gap-3 cursor-pointer list-none p-3 hover:bg-accent/40 md:p-4 [&::-webkit-details-marker]:hidden">
                  <div className="grid grow min-w-0 gap-x-3 gap-y-1 md:grid-cols-[8rem_minmax(0,1fr)_9rem_12rem] md:items-center">
                    <div className="flex items-start gap-2 text-xs text-muted-foreground md:flex-col md:gap-0.5">
                      <bdi dir="ltr" className="text-primary font-medium text-sm">
                        #{q.number}
                      </bdi>{" "}
                      <bdi>{q.date ? date(q.date) : "ללא תאריך"}</bdi> {q.id.startsWith("sales-") ? " · כללית" : ""}
                    </div>
                    <div className="min-w-0">
                      <strong>{q.customer || "ללא שם לקוח"}</strong>
                      <p className="truncate text-sm text-muted-foreground">
                        {dimensions(q.title || q.parts[0]?.title || "ללא כותרת")}
                      </p>
                    </div>
                    <div className="text-sm">
                      {q.quantity ? q.quantity.toLocaleString("he-IL") + " יח׳" : q.parts.length + " שורות"}
                    </div>
                    <div className="text-sm tabular-nums">{price(q)}</div>
                  </div>
                  <ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180" />
                </summary>
                <div className="bg-muted/35 space-y-3 px-4 py-4 text-sm border-t">
                  <p className="font-medium">{dimensions(q.title)}</p>
                  {q.parts.map((p, i) => (
                    <p key={i} className="border-s-2 border-primary/50 ps-3 leading-6">
                      {partText(p)}
                    </p>
                  ))}
                  {!q.parts.length && <p>אין שורות מפרט בהצעה המקורית.</p>}
                  <div className="flex gap-3 flex-wrap">
                    {q.code && (
                      <Link href={"/sales/clients/" + encodeURIComponent("bina:" + q.code)} className="underline">
                        כרטיס לקוח {q.code}
                      </Link>
                    )}
                    {q.crm.map(([id, label]) => (
                      <Link key={id} className="underline" href={"/sales/quotes?for=crm:" + id}>
                        פניית CRM {id} · {label}
                      </Link>
                    ))}
                    {!q.code && !q.crm.length && <span>אין שיוך ודאי לכרטיס לקוח</span>}
                  </div>
                  <div className="flex gap-2 flex-wrap">
                    {canWrite && (
                      <Button onClick={() => setDraft(q)}>
                        <Copy />
                        שכפול לטיוטה
                      </Button>
                    )}
                    <Button variant="outline" onClick={() => compare(q.id)}>
                      <Files />
                      הצעות דומות
                    </Button>
                    {canAsk && (
                      <Button variant="ghost" asChild>
                        <Link
                          prefetch={false}
                          href={askHref(
                            "השווה את הצעת מחיר מספר " +
                              q.number +
                              " בבינה להצעות דומות במפרט ובכמות. ציין תאריכים ומחירים.",
                            undefined,
                            { phone: true, scope: "team" },
                          )}
                        >
                          <Sparkles />
                          השוואה עם AI
                        </Link>
                      </Button>
                    )}
                  </div>
                </div>
              </details>
            ))}
          </div>
          <div className="flex gap-3 items-center pb-12">
            {offset > 0 && (
              <Button
                variant="outline"
                onClick={() => {
                  page(offset - 15);
                  window.scrollTo({ top: 0 });
                }}
              >
                הקודם
              </Button>
            )}
            {offset + data.rows.length < data.total && (
              <Button
                variant="outline"
                onClick={() => {
                  page(offset + 15);
                  window.scrollTo({ top: 0 });
                }}
              >
                הבא
              </Button>
            )}
          </div>
        </>
      )}
      {draft && <Draft quote={draft} close={() => setDraft(null)} />}
    </>
  );
}
