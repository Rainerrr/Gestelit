"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowUpLeft, Copy } from "lucide-react";
import type { AiTableArtifact } from "@/lib/ai/tables/types";
import { copyTextToClipboard } from "@/lib/utils/copy-to-clipboard";
import { PressIcon } from "@/components/kit/press-icons";

export function singleOpenRequest(table: AiTableArtifact) {
  if (table.kind !== "analytics" || !table.downloadUrl.startsWith("/api/admin/") || table.truncated || table.totalRows !== 1 || table.previewRows.length !== 1) return;
  const row = table.previewRows[0];
  if (row.flow_type !== "purchase_request" && row.flow_type !== "בקשת רכש") return;
  const doc = String(row.document_no ?? "");
  const id = String(row.work_order_id ?? "");
  const item = typeof row.item_name === "string" && row.item_name.trim();
  const supplier = typeof row.supplier_name === "string" && row.supplier_name.trim();
  const remaining = row.remaining_quantity;
  if (!/^[1-9]\d*$/.test(id) || !/^[A-Za-z0-9/-]{1,40}$/.test(doc) || !item || !supplier ||
    typeof remaining !== "number" || !Number.isFinite(remaining) || remaining <= 0) return;
  const unit = typeof row.unit === "string" ? row.unit.trim() : "";
  return { doc, id, item, supplier, remaining, unit };
}

export function PurchaseCheck({ data, notes }: { notes?: ReactNode; data: NonNullable<ReturnType<typeof singleOpenRequest>> }) {
  const { doc, id, item, supplier, remaining, unit } = data;
  const [copy, setCopy] = useState<"idle" | "done" | "failed">("idle");
  const quantity = remaining.toLocaleString("he-IL", { maximumSignificantDigits: 16 }) + (unit ? " " + unit : "");
  // A request is internal. Only a separately verified order would justify contacting the supplier.
  const draft = `שלום לצוות הרכש, האם הוצאה הזמנה לספק עבור ${item} בבקשה ${doc}, פק״ע ${id}? `
    + (unit ? `היתרה בבקשה היא ${quantity}. ` : "")
    + "אם כן, מה מספר ההזמנה והאם אושר מועד אספקה? אם טרם הוזמן, מה חסר כדי להתקדם?";
  return (
    <section className="material-check purchase-check" aria-label={"בקשת רכש " + doc}>
      <h3>בקשת רכש <bdi>{doc}</bdi><span>פק״ע <bdi>{id}</bdi></span></h3>
      <div className="purchase-order">
      <p className="purchase-figure"><span>יתרה בבקשה</span><bdi>{remaining.toLocaleString("he-IL", { maximumSignificantDigits: 16 })}</bdi> {unit || "ללא יחידה"}</p>
      <dl>
        <div><dt>פריט</dt><dd>{item}</dd></div>
        <div><dt>ספק</dt><dd><Link href={"/purchasing/suppliers?q=" + encodeURIComponent(supplier)} target="_blank" rel="noopener noreferrer" aria-label={"חיפוש ספק בחלון חדש · " + supplier}>{supplier}<ArrowUpLeft size={16} aria-hidden /></Link></dd></div>

      </dl>
      </div>
      <div className="purchase-action">
      <strong className="purchase-status">טרם אומתה הזמנה לספק</strong>
      {notes}
      <details onToggle={event => {
        const details = event.currentTarget;
        if (!details.open) return;
        const section = details.closest("section");
        const log = details.closest('[role="log"]');
        if (!section || !log || details.getBoundingClientRect().bottom <= log.getBoundingClientRect().bottom - 16) return;
        // Keep the request number and the draft together when both fit above the composer.
        const target = section.clientHeight <= log.clientHeight - 24 ? section : details;
        target.scrollIntoView({
          block: "start",
          behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
        });
      }}>
        <summary><PressIcon name="followUps" />הכנת טיוטה לצוות הרכש</summary>
        <small>טיוטה להעתקה · לא נשלחה</small>
        <p>{draft}</p>
        <button type="button" onClick={async () => setCopy(await copyTextToClipboard(draft) ? "done" : "failed")}>
          <Copy size={16} aria-hidden /><span aria-live="polite">{copy === "done" ? "הנוסח הועתק" : copy === "failed" ? "ההעתקה נכשלה · נסו שוב" : "העתקת הנוסח"}</span>
        </button>
      </details>
      </div>
    </section>
  );
}
