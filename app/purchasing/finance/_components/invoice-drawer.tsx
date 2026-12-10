"use client";

import { useEffect, useSyncExternalStore } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { DetailDrawer, type DrawerFact } from "@/components/kit/data/detail-drawer";
import { ExportButton } from "@/components/kit/data/export-button";
import { IdCell, Money } from "@/components/kit/data/cells";
import { AskChip } from "@/components/ai/ask-chip";
import { useAssistantDock } from "@/components/ai/assistant-dock";
import { date, int, toneTextClass } from "@/lib/format/display";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import { clientRefFor } from "@/lib/sales/followup-reminders";
import { cn } from "@/lib/utils";
import { daysLate, inMoney, isValidDates, lateTone, openAmount, sortDocs, type FinanceDoc } from "./finance-model";
import { customerDocExportColumns, financeDetails } from "./finance-export";
import { fetchCustomerInvoices } from "./use-open-invoices";

type Handoff = { id: string; seenOpen: boolean } | null;
let handoffState: Handoff = null;
const handoffListeners = new Set<() => void>();
const setHandoff = (next: Handoff) => {
  handoffState = next;
  handoffListeners.forEach((listener) => listener());
};
const subscribeHandoff = (listener: () => void) => {
  handoffListeners.add(listener);
  return () => { handoffListeners.delete(listener); };
};
const readHandoff = () => handoffState;
const readNoHandoff = (): Handoff => null;

/**
 * The invoice drawer (`?doc=`), spec §5.16: amount · due · days late headline; one warning line; a definition list;
 * the customer's other open invoices; actions "פתיחת לקוח" (admin) · "⤓ כל החשבוניות של הלקוח" · ✦ last.
 */
export function InvoiceDrawer({ doc, related, isAdmin, generatedBy, freshness, onClose }: {
  doc: FinanceDoc | null;
  /** All loaded open invoices (the customer's others are picked from here). */
  related: FinanceDoc[];
  isAdmin: boolean;
  generatedBy?: string | null;
  /** "BINA עודכן …" for the Excel פרטים sheet, as the page export writes it. */
  freshness?: string | null;
  onClose: () => void;
}) {
  // ✦ hands the invoice over to the dock: the drawer steps aside while the dock is open (below 1280 it would cover
  // the answer; at 1440 drawer + dock squeeze the page to ~320px) and comes back when the dock closes. `?doc=` stays.
  // The state lives outside the component: opening the dock re-lays the shell, which remounts the page.
  const dock = useAssistantDock();
  const handoff = useSyncExternalStore(subscribeHandoff, readHandoff, readNoHandoff);
  const docId = doc ? String(doc.bina_id) : null;
  useEffect(() => {
    if (!handoff) return;
    if (dock.isOpen && !handoff.seenOpen) setHandoff({ ...handoff, seenOpen: true });
    else if (!dock.isOpen && handoff.seenOpen) setHandoff(null);
  }, [dock.isOpen, handoff]);
  const handedOff = handoff !== null && handoff.id === docId;

  if (!doc || handedOff) return <DetailDrawer open={false} onClose={onClose} title="" />;

  const late = daysLate(doc);
  const tone = lateTone(late);
  const customerName = doc.party_name?.trim() || "לקוח ללא שם";
  const others = sortDocs(
    related.filter((other) => other.bina_id !== doc.bina_id && (doc.party_code !== null ? other.party_code === doc.party_code : other.party_name === doc.party_name) && inMoney(other)),
    "due_at",
    "asc",
  );
  const othersTotal = others.reduce((sum, other) => sum + openAmount(other), 0);
  const customerRef = doc.party_code !== null ? clientRefFor({ customer_code: doc.party_code, local_client_id: null }) : null;

  const warning = doc.date_quality === "suspicious"
    ? "תאריך המסמך או הפירעון חשוד, ולכן החשבונית לא נכללת בגיל החוב ובסכומים."
    : doc.date_quality === "missing"
      ? "חסרים תאריכי מסמך ופירעון, ולכן החשבונית לא נכללת בגיל החוב ובסכומים."
      : null;

  const facts: DrawerFact[] = [
    { label: "לקוח", value: <bdi>{customerName}</bdi> },
    { label: "קוד לקוח", value: doc.party_code !== null ? <IdCell value={doc.party_code} /> : null },
    { label: "מספר חשבונית", value: <IdCell value={doc.document_no} /> },
    { label: "תאריך חשבונית", value: isValidDates(doc) && doc.document_at ? <span className="num">{date(doc.document_at)}</span> : "—" },
    { label: "תאריך פירעון", value: isValidDates(doc) && doc.due_at ? <span className="num">{date(doc.due_at)}</span> : "—" },
    { label: "סכום החשבונית", value: <Money value={doc.total_amount} precision="line" /> },
    {
      label: "פק״ע",
      value: doc.related_work_order_id
        ? isAdmin
          ? <Link className="text-primary hover:underline" href={`/admin/jobs?job=${doc.related_work_order_id}`}><IdCell value={doc.related_work_order_id} /></Link>
          : <IdCell value={doc.related_work_order_id} />
        : null,
    },
    { label: "תעודת משלוח", value: doc.related_delivery_no ? <IdCell value={doc.related_delivery_no} /> : null },
    { label: "איש מכירות", value: doc.salesperson },
  ];

  const headline = (
    <span className="flex flex-wrap items-baseline gap-x-2">
      <Money value={openAmount(doc)} precision="line" />
      {isValidDates(doc) && doc.due_at ? <span className="text-[14px] font-normal text-muted-foreground">· פירעון <span className="num">{date(doc.due_at)}</span></span> : null}
      {late !== null ? <span className={cn("text-[14px] font-medium", toneTextClass[tone])}>· באיחור {int(late)} ימ׳</span> : null}
    </span>
  );

  return (
    <DetailDrawer
      open
      onClose={onClose}
      title={`${customerName} · חשבונית ${doc.document_no ?? "—"}`}
      headline={headline}
      warning={warning}
      facts={facts}
      actions={
        <>
          {isAdmin && customerRef ? (
            <Button asChild variant="outline" size="sm">
              <Link href={`/sales/clients/${encodeURIComponent(customerRef)}`}>פתיחת לקוח</Link>
            </Button>
          ) : null}
          <ExportButton<FinanceDoc>
            filename={xlsxFilename("חשבוניות לקוח", { search: customerName, to: new Date() })}
            label="כל החשבוניות של הלקוח"
            fetchAll={async () => sortDocs(await fetchCustomerInvoices({ code: doc.party_code, name: customerName }), "document_at", "desc")}
            columns={customerDocExportColumns}
            sheetName="פירוט"
            details={financeDetails({ title: `חשבוניות הלקוח · ${customerName}`, filters: [["לקוח", customerName], ["חשבוניות", "כל חשבוניות הלקוח בבינה, פתוחות ושולמו"]], generatedBy, freshness })}
          />
          {/* Bubble phase: the chip's own click (dock.ask) runs first, then the drawer steps aside. */}
          <span className="contents" onClick={() => setHandoff({ id: String(doc.bina_id), seenOpen: dock.isOpen })}>
          <AskChip
            label="למה זה בסיכון?"
            prompt={`למה חשבונית ${doc.document_no ?? ""} של ${customerName} בסיכון? בדוק פירעון, ימי איחור, פק״ע ומשלוח קשורים. החוב הוא הערכה לפי סימון 'שולם' בבינה.`}
            requires="get_open_debts"
            scope={{ entity: "invoice", id: doc.bina_id, customerCode: doc.party_code }}
          />
          </span>
        </>
      }
    >
      {others.length ? (
        <section className="space-y-2">
          <h3 className="flex items-baseline justify-between gap-2 text-[13px] font-semibold">
            <span>חשבוניות פתוחות נוספות של הלקוח <span className="font-normal text-muted-foreground">({int(others.length)})</span></span>
            <Money value={othersTotal} precision="line" className="font-normal text-muted-foreground" />
          </h3>
          <table className="w-full text-[13px]">
            <thead className="bg-sunken text-[12px] text-muted-foreground">
              <tr className="h-8 border-b border-rule-strong">
                <th className="px-2 text-start font-semibold">חשבונית</th>
                <th className="px-2 text-start font-semibold">פירעון</th>
                <th className="px-2 text-end font-semibold">ימי איחור</th>
                <th className="px-2 text-end font-semibold">יתרה (₪)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {others.slice(0, 12).map((other) => {
                const otherLate = daysLate(other);
                return (
                  <tr key={other.bina_id} className="h-8">
                    <td className="px-2"><IdCell value={other.document_no} /></td>
                    <td className="px-2 num">{other.due_at ? date(other.due_at) : "—"}</td>
                    <td className={cn("px-2 text-end num", toneTextClass[lateTone(otherLate)])}>{otherLate === null ? "" : int(otherLate)}</td>
                    <td className="px-2 text-end"><Money value={openAmount(other)} precision="line" currency="ILS" /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {others.length > 12 ? <p className="text-[12px] text-ink-3">ועוד {int(others.length - 12)}. כל החשבוניות בקובץ.</p> : null}
        </section>
      ) : null}
    </DetailDrawer>
  );
}
