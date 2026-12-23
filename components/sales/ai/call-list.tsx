"use client";

import Link from "next/link";
import { useState } from "react";
import { getClientProfile } from "@/lib/sales/data/clients";
import { ArrowUpLeft, Phone, Table2 } from "lucide-react";
import { AiTableArtifactView, formatAiCell, salesClientRef } from "@/components/ai/table-artifact";
import { PressIcon } from "@/components/kit/press-icons";
import type { AiTableArtifact } from "@/lib/ai/tables/types";
import { reportHref } from "@/lib/sales/overlay-links";

/** Only use a list for small, complete contact results. Never drop amount columns, caveats or rows. */
export function callListRows(table: AiTableArtifact, question: string) {
  if (!table.downloadUrl.startsWith("/api/sales/") || !/לחזור|שיחות|להתקשר|פולואפ/.test(question)) return null;
  if (table.note || table.truncated || table.totalRows !== table.previewRows.length || !table.totalRows || table.totalRows > 5) return null;
  const columns = table.columns.filter(({ key }) => key !== "customer_name");
  if (columns.length > 2 || columns.some(({ key }) => !["event_at","event_type","next_action_date","last_human_contact_at","last_activity_at"].includes(key))) return null;
  const seen = new Set<string>();
  const rows = [];
  for (const row of table.previewRows) {
    const ref = salesClientRef(row);
    const name = typeof row.customer_name === "string" ? row.customer_name.trim() : "";
    if (!ref || !name || seen.has(ref)) return null;
    seen.add(ref);
    const fields = columns.map(col => ({ key: col.key, label: col.label, value: formatAiCell(col, row[col.key]) }));
    rows.push({ name, ref, fields });
  }
  return rows;
}

type Contacts = NonNullable<ReturnType<typeof callListRows>>;

/** Fetch contact details on demand. Never dial from model text or a limited profile. */
function ContactNumber({ clientRef, name }: { clientRef: string; name: string }) {
  const [phone, setPhone] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const reveal = async () => {
    if (loading) return;
    setLoading(true);
    setFailed(false);
    try {
      const profile = await getClientProfile(clientRef, { limit: 1 });
      const value = profile.access === "full" && profile.client.client_ref === clientRef
        ? profile.client.phone || profile.client.mobile : null;
      const number = value?.trim().replace(/[ ()-]/g, "") ?? "";
      setPhone(/^\+?\d{7,15}$/.test(number) ? number : "");
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };
  if (phone === "") return <span role="status" className="call-number empty-number">אין מספר זמין</span>;
  if (phone) return <a aria-label={"התקשרות אל " + name} href={"tel:" + phone} className="call-number"><Phone size={16} aria-hidden /><bdi dir="ltr">{phone}</bdi></a>;
  return <button type="button" className="call-number" aria-label={"הצגת טלפון של " + name} disabled={loading} onClick={reveal}>
    <Phone size={16} aria-hidden />{loading ? "טוען…" : failed ? "ניסיון נוסף" : "טלפון · " + name}
  </button>;
}

export function CallList({ rows, table, content, onChange }: { onChange?: (row: Contacts[number] | null) => void; rows: Contacts; table: AiTableArtifact; content: string }) {
  const [showTable, setShowTable] = useState(false);
  const [selected, select] = useState<string | null>(null);
  const named = rows.filter(({ name }) => name.length > 1 && content.includes(name));
  const initial = named.length === 1 ? named[0] : rows[0];
  const current = rows.find(({ ref }) => ref === selected) ?? initial;
  const columns = table.columns.map(column => column.key === "event_type" ? { ...column, label: "סוג הקשר" }
    : column.key === "event_at" ? { ...column, label: "תאריך הקשר" } : column);
  return (
    <section className="call-list" aria-label="בחירת לקוח לתיעוד שיחה">
      <header>
        <strong>{showTable ? "נבחר · " + current.name : table.title}</strong>
        <button type="button" onClick={() => setShowTable(!showTable)} aria-pressed={showTable}>
          <Table2 aria-hidden size={16} />{showTable ? "חזרה לרשימה" : "טבלה ואקסל"}
        </button>
      </header>
      <div key={String(showTable)} className="call-view" style={{ minHeight: Math.max(rows.length * 71, 85 + rows.length * 46) }}>
      {showTable ? <AiTableArtifactView table={{...table, columns}} selectedClient={current.ref} embedded /> : (
        <>
          {rows.map(({name,ref,fields}, index) => (
            <div className="call-row" key={ref} data-selected={ref === current.ref}>
              <button type="button" onClick={() => { select(ref); onChange?.(ref === initial.ref ? null : rows[index]); }} aria-pressed={ref === current.ref} aria-label={"בחירת " + name}>
                <span className="call-initial" aria-hidden>{name.split(/\s+/).slice(0,2).map(word => word[0]).join("")}</span>
                <span>
                  <strong>{name}</strong>
                  <span className="call-fields">
                    {fields.map(field => <span key={field.key} title={field.label}>
                      {field.key !== "event_type" && <>{field.label} </>}<bdi>{field.value}</bdi>
                    </span>)}
                  </span>
                </span>
              </button>
              <Link href={"/sales/clients/" + encodeURIComponent(ref)} aria-label={"כרטיס לקוח " + name}><span>כרטיס</span><ArrowUpLeft aria-hidden size={15} /></Link>
            </div>
          ))}
        </>
      )}
      </div>
          <div className="call-steps">
            <ContactNumber key={current.ref} clientRef={current.ref} name={current.name} />
            <Link className="call-report" aria-label={"תיעוד שיחה עם " + current.name} href={reportHref("/sales/ai", { client: current.ref, type: "call" })} scroll={false}>
            <PressIcon name="followUps" /><span key={current.ref}>תיעוד שיחה</span>
            </Link>
          </div>
    </section>
  );
}
