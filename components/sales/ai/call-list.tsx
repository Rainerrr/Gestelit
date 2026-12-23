"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { getClientProfile } from "@/lib/sales/data/clients";
import { ArrowUpLeft, CalendarDays, List, NotebookPen, Phone, Table2, UserRound } from "lucide-react";
import { AiTableArtifactView, formatAiCell, salesClientRef } from "@/components/ai/table-artifact";
import { AnswerText } from "@/components/ai/answer-text";
import { normalizeSalesClientRef } from "@/lib/data/sales-client-reference";
import { isIsoDate } from "@/lib/sales/dates";
import type { TodayCalls } from "@/lib/sales/call-queue";
import { eventTypeLabel } from "@/lib/sales/labels";
import { countNoun, date as dateLabel, daysFromToday, daysText } from "@/lib/sales/format";
import { SalesApiError } from "@/lib/sales/fetcher";
import type { AiTableArtifact } from "@/lib/ai/tables/types";
import { reportHref } from "@/lib/sales/overlay-links";

/** Only use a list for small, complete contact results. Never drop amount columns, caveats or rows. */
export function callListRows(table: AiTableArtifact, question: string) {
  if (!table.downloadUrl.startsWith("/api/sales/") || !/לחזור|שיחות|להתקשר|פולואפ/.test(question)) return null;
  if (table.note || table.truncated || table.totalRows !== table.previewRows.length || !table.totalRows || table.totalRows > 5) return null;
  // The live sales listing returns customer_code as a visible column. Older previews have client_ref.
  if (!table.columns.some(({ key }) => key === "customer_name")) return null;
  const hasCode = table.columns.some(({ key }) => key === "customer_code");
  const columns = table.columns.filter(({ key }) => key !== "customer_name" && key !== "customer_code");
  if (columns.length > 2 || columns.some(({ key }) => !["event_at","event_type","next_action_date","last_human_contact_at","last_activity_at"].includes(key))) return null;
  const seen = new Set<string>();
  const rows = [];
  for (const row of table.previewRows) {
    const ref = salesClientRef(row);
    const name = typeof row.customer_name === "string" ? row.customer_name.trim() : "";
    if (!ref || !normalizeSalesClientRef(ref) || !name || seen.has(ref)) return null;
    seen.add(ref);
    const code = String(row.customer_code ?? "").trim();
    if (row.client_ref != null && row.client_ref !== ref) return null;
    if ((hasCode || code) && (!/^[1-9]\d{0,8}$/.test(code) || ref !== "bina:" + code)) return null;
    const fields = columns.map(col => ({ key: col.key, label: col.label, value: formatAiCell(col, row[col.key]) }));
    const eventColumn = columns.find(({ key }) => ["event_at", "last_activity_at", "last_human_contact_at"].includes(key));
    const eventAt = eventColumn ? row[eventColumn.key] : null;
    rows.push({ name, ref, fields, eventAt, code: ref.startsWith("bina:") ? ref.slice(5) : null });
  }
  return rows;
}

type Contacts = Array<NonNullable<ReturnType<typeof callListRows>>[number] & { suggestedStep?: string | null }>;

/** An open callback record has no export artifact. Do not invent a table or download URL. */
export function todayCallRows(calls: TodayCalls): Contacts {
  return calls.rows.map(({ name, ref, eventAt, type, suggestedStep }) => ({
    name, ref, eventAt, suggestedStep, code: ref.startsWith("bina:") ? ref.slice(5) : null,
    fields: [
      { key: "event_type", label: "סוג פעילות", value: eventTypeLabel(type) },
      { key: "event_at", label: "תאריך", value: dateLabel(eventAt) },
    ],
  }));
}

/** Age in Israel calendar days. A past event says nothing about the callback deadline. */
export function activityAge(row: Contacts[number], now?: Date): string | null {
  let value = row.eventAt;
  if (typeof value !== "string") return null;
  const legacy = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(value);
  if (legacy) value = [legacy[3], legacy[2].padStart(2, "0"), legacy[1].padStart(2, "0")].join("-");
  if (!isIsoDate(value.slice(0, 10))) return null;
  if (value.length > 10 && !/^T.*(?:Z|[+-]\d{2}:?\d{2})$/.test(value.slice(10))) return null;
  const days = daysFromToday(value, now);
  if (days == null || days > 0) return null;
  return days === 0 ? "היום" : days === -1 ? "אתמול" : "לפני " + daysText(-days);
}

function ContactIcon({ row }: { row: Contacts[number] }) {
  const type = row.fields.find(field => field.key === "event_type")?.value;
  const Icon = type === "פגישה" ? CalendarDays : type === "שיחה" ? Phone : UserRound;
  return <span aria-hidden><Icon size={17} /></span>;
}

/** Only explicit last-activity fields justify “last”. A single event is just a recorded activity. */
function ContactFields({ row, id }: { row: Contacts[number]; id: string }) {
  const { fields } = row;
  const age = activityAge(row);
  const type = fields.find(field => field.key === "event_type")?.value;
  const dated = fields.some(field => field.key === "event_at");
  const dateFields = dated ? fields.filter(field => field.key !== "event_type") : fields;
  const event = type === "שיחה" || type === "פגישה" ? type + " מתועדת" : type || "פעילות מתועדת";
  return (
    <span className="directory-fields" id={id}>
      {dateFields.map(field => (
        <span key={field.key}>
          {field.key === "event_at" ? event : field.key === "last_activity_at" ? "פעילות אחרונה"
            : field.key === "last_human_contact_at" ? "קשר אחרון" : field.key === "event_type" ? "" : field.label}
          {" "}<bdi>{field.value}</bdi>
        </span>
      ))}
      {age && <em>{age}</em>}
    </span>
  );
}

/** Fetch contact details on demand. Never dial from model text or a limited profile. */
function ContactNumber({ clientRef, name }: { clientRef: string; name: string }) {
  const [context, setContext] = useState<{ person: string | null; date: string | null; step: string | null } | null>(null);
  const [phone, setPhone] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const reveal = async () => {
    if (loading) return;
    setLoading(true);
    setFailed(false);
    try {
      const request = new AbortController();
      pending.current = request;
      const profile = await getClientProfile(clientRef, { limit: 1 }, request.signal);
      if (request.signal.aborted) return;
      const allowed = profile.access === "full" && profile.client.client_ref === clientRef;
      const value = allowed ? profile.client.phone || profile.client.mobile : null;
      const event = allowed && profile.activities?.rows?.[0];
      if (event && event.clientRef === clientRef) {
        const date = event.callbackDate && isIsoDate(event.callbackDate) ? event.callbackDate : null;
        if (event.contactPerson || date || event.nextStep) {
          setContext({ person: event.contactPerson, date, step: event.nextStep });
        }
      }
      const number = value?.trim().replace(/[ ()-]/g, "") ?? "";
      setPhone(/^\+?\d{7,15}$/.test(number) ? number : "");
    } catch (error) {
      if (pending.current?.signal.aborted) return;
      if (error instanceof SalesApiError && [401, 403, 404].includes(error.status)) setPhone("");
      else setFailed(true);
    } finally {
      setLoading(false);
    }
  };
  if (phone !== null) return <>
    {phone ? <a aria-label={"התקשרות אל " + name} href={"tel:" + phone} className="directory-phone">
      <Phone size={16} aria-hidden /><bdi dir="ltr">{phone}</bdi>
    </a> : <span role="status" className="directory-no-number">אין מספר זמין</span>}
    {context && <aside className="directory-record" role="status">
      <strong>מהפעילות האחרונה</strong>
      {context.person && <span>איש קשר · <bdi>{context.person}</bdi></span>}
      {context.date && <span>מועד חזרה שתועד · <bdi>{dateLabel(context.date)}</bdi></span>}
      {context.step && <span>הצעת העוזר להמשך · <bdi>{context.step}</bdi></span>}
    </aside>}
  </>;
  return <button type="button" className="directory-phone" aria-label={(failed ? "ניסיון נוסף להצגת טלפון של " : "הצגת טלפון של ") + name} aria-busy={loading} disabled={loading} onClick={reveal}>
    <Phone size={16} aria-hidden />{loading ? "טוען…" : failed ? "ניסיון נוסף" : "הצגת טלפון"}
  </button>;
}

type CallListProps = {
  rows: Contacts;
  table?: AiTableArtifact;
  date?: string;
  askedForToday?: boolean;
  caveats?: string[];
  content: string;
  headline?: string | null;
  notes?: string[];
  suggestions?: string[];
  onAsk?: (text: string, ref: string) => void;
  busy?: boolean;
};

export function CallList({ rows, table, date, askedForToday, caveats, content, headline, notes, suggestions, onAsk, busy }: CallListProps) {
  const fieldsId = useId();
  // A list of past contacts is evidence of activity, not proof of a commitment today.
  const suggestionsOnly = askedForToday && table && (!table.columns.some(column => column.key === "next_action_date")
    || !table.previewRows.every(row => typeof row.next_action_date === "string" && isIsoDate(row.next_action_date) && daysFromToday(row.next_action_date) === 0));
  const [showTable, setShowTable] = useState(false);
  const [selected, select] = useState<string | null>(null);
  const named = rows.filter(({ name }) => name.length > 1 && content.includes(name));
  const initial = named.length === 1 ? named[0] : rows[0];
  const current = rows.find(({ ref }) => ref === selected) ?? initial;
  const columns = table?.columns.map(column => column.key === "event_type" ? { ...column, label: "סוג הקשר" }
    : column.key === "event_at" ? { ...column, label: "תאריך הקשר" } : column);
  // The model's original commentary belongs to the original answer. Never reuse it for a new customer.
  const original = current.ref === initial.ref;
  const commentary = original && notes?.length ? notes.join(" ") : null;
  const followups = original && suggestions?.length ? [...new Set(suggestions)].slice(0, 2) : [
    "מתי דיברתי עם " + current.name + "?",
    "מה פתוח אצל " + current.name + "?",
  ];
  return (
    <section className="directory-calls" aria-label="בחירת לקוח לתיעוד שיחה">
      <h2>{suggestionsOnly ? "הצעות לשיחות המשך" : headline || table?.title || countNoun(rows.length, { one: "לחזור ללקוח אחד", many: "לקוחות לחזרה" })}</h2>
      <div className="directory-spread">
        <div>
          <header className="directory-mode">
            <strong>{date ? "מועד חזרה · " + dateLabel(date) : suggestionsOnly ? "לפי פעילות, ללא מועד מאומת" : headline ? table?.title : "לקוחות"}</strong>
            {table ? (
              <button type="button" onClick={() => setShowTable(!showTable)} aria-pressed={showTable}>
                {showTable ? <List aria-hidden size={17} /> : <Table2 aria-hidden size={17} />}
                {showTable ? "חזרה לרשימה" : "טבלה ואקסל"}
              </button>
            ) : <span>הפעילות שלי</span>}
          </header>
          <div key={String(showTable)} className="directory-view" style={{ minHeight: table ? Math.max(8 + rows.length * 66, 100 + rows.length * 45) : undefined }}>
            {table && columns && showTable ? <AiTableArtifactView table={{...table, columns}} selectedClient={current.ref} embedded /> :
              rows.map(({ name, ref }, index) => (
                <button type="button" className="directory-row" key={ref} onClick={() => select(ref)}
                  aria-pressed={ref === current.ref} aria-label={"בחירת " + name} aria-describedby={fieldsId + index}>
                  <ContactIcon row={rows[index]} />
                  <span>
                    <strong><bdi>{name}</bdi></strong>
                    <ContactFields row={rows[index]} id={fieldsId + index} />
                  </span>
                  <span aria-hidden className="directory-bullet" />
                </button>
              ))}
          </div>
        </div>
        <section className="directory-detail" aria-label={"פעולות עבור " + current.name}>
          <header>
            <h3 aria-live="polite">
              <span aria-hidden className="directory-position">{rows.indexOf(current) + 1} מתוך {rows.length}</span>
              <bdi key={current.ref} title={current.name}>{current.name}</bdi>
            </h3>
            <Link href={"/sales/clients/" + encodeURIComponent(current.ref)} aria-label={"כרטיס לקוח " + current.name}>
              כרטיס לקוח {current.code && <bdi dir="ltr">{current.code}</bdi>} <ArrowUpLeft aria-hidden size={17} />
            </Link>
          </header>
          {commentary && <div className="directory-note" key={"note:" + current.ref}><AnswerText text={commentary} /></div>}
          {current.suggestedStep && <p className="directory-next"><strong>הצעה להמשך · </strong>{current.suggestedStep}</p>}
          <div className="directory-actions">
            <ContactNumber key={current.ref} clientRef={current.ref} name={current.name} />
            <Link aria-label={"תיעוד שיחה עם " + current.name} href={reportHref("/sales/ai", { client: current.ref, type: "call" })} scroll={false}>
              <NotebookPen aria-hidden size={17} /> תיעוד שיחה
            </Link>
          </div>
          {onAsk && <div className="directory-followups" key={current.ref}>
            {followups.map(text => <button key={text} type="button" onClick={() => onAsk(text, current.ref)} disabled={busy}>
              <ArrowUpLeft aria-hidden size={17} /><bdi>{text}</bdi>
            </button>)}
          </div>}
        </section>
      </div>
      {(!table || suggestionsOnly || !!caveats?.length) && <details className="directory-source">
        <summary>{table && !suggestionsOnly ? "מגבלות הנתונים" : "התשובה המלאה"}</summary>
        {suggestionsOnly && <p>הפעילות שתועדה אינה מאשרת שכל השיחות נקבעו להיום.</p>}
        {suggestionsOnly && headline && <p>{headline}</p>}
        {(!table || suggestionsOnly) && <AnswerText text={content} />}
        {caveats?.map((line, i) => <p key={i}>{line}</p>)}
      </details>}
    </section>
  );
}
