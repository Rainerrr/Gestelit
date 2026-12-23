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
  const draft = "שלום, נשמח לבדוק אם התקבלה אצלכם הזמנה עבור " + item + ". " + (unit ? "הכמות לבירור היא " + quantity + ". " : "") + "אם התקבלה הזמנה, מה הכמות שאושרה ומתי צפויה האספקה? תודה.";
  return (
    <section className="material-check purchase-check" aria-label={"בקשת רכש " + doc}>
      <h3><PressIcon name="dueToday" />בקשת רכש <bdi>{doc}</bdi><span>פק״ע <bdi>{id}</bdi></span></h3>
      <dl>
        <div><dt>פריט</dt><dd>{item}</dd></div>
        <div><dt>ספק</dt><dd><Link href={"/purchasing/suppliers?q=" + encodeURIComponent(supplier)} target="_blank" rel="noopener noreferrer" aria-label={"חיפוש ספק בחלון חדש · " + supplier}>{supplier}<ArrowUpLeft size={16} aria-hidden /></Link></dd></div>
        <div><dt>יתרה בבקשה</dt><dd><bdi>{quantity}</bdi>{!unit && <small> ללא יחידה</small>}</dd></div>
      </dl>
      <div className="purchase-action">
      {notes}
      <details>
        <summary><PressIcon name="followUps" />נוסח לבירור מול הספק</summary>
        <p>{draft}</p>
        <button type="button" onClick={async () => setCopy(await copyTextToClipboard(draft) ? "done" : "failed")}>
          <Copy size={16} aria-hidden /><span aria-live="polite">{copy === "done" ? "הנוסח הועתק" : copy === "failed" ? "ההעתקה נכשלה · נסו שוב" : "העתקת הנוסח"}</span>
        </button>
      </details>
      </div>
    </section>
  );
}
