import { Fragment, type ReactNode } from "react";
import { readableHebrewDates } from "@/lib/format/hebrew";

/** Isolate Latin identifiers/numbers without changing their value or HTML-escaping behavior. */
export function BidiText({ text }: { text: string }) {
  // A number keeps its range dash ("1–30", "4.12–10.12") and its currency sign ("25,487.50 ₪") inside one LTR isolate,
  // so a bucket never reads "30–1" and money reads "12,400 ₪" exactly as in the page's cells.
  const parts = text.split(/(\d+(?:[.,]\d+)?(?:[ \t]*[×xX*][ \t]*\d+(?:[.,]\d+)?)+|[A-Za-z][A-Za-z0-9]*(?:[ ._/-][A-Za-z0-9]+)*|\d+(?:[.,:/\-–]\u2060?\d+)*(?:%|\s?[₪$€])?)/g);
  return <>{parts.map((part, i) => i % 2 ? <bdi key={i} dir="ltr" className="[overflow-wrap:anywhere]">{part}</bdi> : <Fragment key={i}>{part}</Fragment>)}</>;
}

function Inline({ text }: { text: string }) {
  // **bold**, `code`, and _emphasis_ (only as a whole word group: snake_case identifiers stay as they are).
  return <>{readableHebrewDates(text).split(/(\*\*[\s\S]+?\*\*|`[^`]+`|(?<![^\s(])_[^_\n]+_(?=$|[\s.,:;!?)]))/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? <strong key={i} className="font-semibold text-foreground"><BidiText text={part.slice(2, -2)}/></strong> :
    part.length > 2 && part.startsWith("_") && part.endsWith("_") ? <em key={i} className="not-italic text-muted-foreground"><BidiText text={part.slice(1, -1)}/></em> :
    part.startsWith("`") && part.endsWith("`") ? <code key={i} className="rounded bg-muted px-1 text-[0.9em]"><BidiText text={part.slice(1, -1)}/></code> : <BidiText key={i} text={part}/>)}</>;
}
const listLine = /^\s*(?:[-•*]|\d+[.)])\s+/;
const stripList = (line: string) => line.replace(listLine, "");
const cells = (line: string) => stripList(line).trim().replace(/^\|\s*|\s*\|$/g, "").split(/\s*\|\s*/);
const separator = (line: string) => cells(line).every((cell) => /^:?-{3,}:?$/.test(cell));
// Models sometimes combine a job/customer pipe with labeled em-dash fields.
// Normalize only those record rows; ordinary prose and date ranges stay intact.
const recordFields = (line: string) => cells(line.includes("|")
  ? line.replace(/\*\*/g, "").replace(/\s+[—–]\s+(?=[^:—–|\n]{1,40}:)/g, " | ")
  : line);

/** A real compact table for markdown pipe tables (fallback only: tools send rows through the table channel). */
function PipeTable({ headers, rows }: { headers: string[]; rows: string[][] }) {
  const numeric = headers.map((_, index) => rows.length > 0 && rows.every((row) => /^[-+]?[\d.,%₪\s]+$/.test((row[index] ?? "").replace(/\*\*/g, "").trim()) || !(row[index] ?? "").trim()));
  return <div role="group" aria-label="נתוני ההשוואה" className="overflow-x-auto rounded-lg border bg-card">
    <table className="w-full min-w-max border-collapse text-[13px] leading-5">
      <thead className="bg-sunken"><tr className="border-b border-rule-strong">{headers.map((header, i) => <th key={i} scope="col" className={`h-8 whitespace-nowrap px-2.5 text-[12px] font-semibold text-muted-foreground ${numeric[i] ? "text-end" : "text-start"}`}><Inline text={header}/></th>)}</tr></thead>
      <tbody className="divide-y divide-border">{rows.map((row, r) => <tr key={r} className="h-9">{headers.map((_, i) => <td key={i} className={`px-2.5 ${numeric[i] ? "whitespace-nowrap text-end num" : "max-w-[18rem] text-start"}`}><Inline text={row[i] ?? ""}/></td>)}</tr>)}</tbody>
    </table>
  </div>;
}

function RecordCard({ fields, headers }: { fields: string[]; headers?: string[] }) {
  return <div className="min-w-0 rounded-lg border border-border bg-card px-3 py-2.5">
    {headers ? <dl className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">{fields.map((field, i) => <div key={i} className="min-w-0"><dt className="text-xs text-muted-foreground"><Inline text={headers[i] ?? ""}/></dt><dd className="font-medium"><Inline text={field}/></dd></div>)}</dl> : <>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 border-b border-border/60 pb-2"><span className="font-semibold"><Inline text={fields[0]}/></span><span className="font-medium"><Inline text={fields[1]}/></span></div>
      <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">{fields.slice(2).map((field, i) => {
        const colon = field.indexOf(":");
        return <div key={i} className="min-w-0">{colon >= 0 && <dt className="text-xs text-muted-foreground"><Inline text={field.slice(0, colon)}/></dt>}<dd className="font-medium"><Inline text={colon >= 0 ? field.slice(colon + 1).trim() : field}/></dd></div>;
      })}</dl>
    </>}
  </div>;
}

/** Small, safe text renderer: no raw HTML, links, images, or executable Markdown. */
export function AnswerText({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) { i++; continue; }
    if (line.includes("|") && i + 1 < lines.length && lines[i + 1].includes("|") && separator(lines[i + 1])) {
      const headers = cells(line); i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(cells(lines[i++]));
      blocks.push(<PipeTable key={blocks.length} headers={headers} rows={rows}/>);
      continue;
    }
    if (recordFields(line).length >= 3) {
      const rows: string[][] = [];
      while (i < lines.length && recordFields(lines[i]).length >= 3) rows.push(recordFields(lines[i++]));
      blocks.push(<div key={blocks.length} className="grid gap-2">{rows.map((row, index) => <RecordCard key={index} fields={row}/>)}</div>);
      continue;
    }
    if (/^#{1,4}\s/.test(line)) { blocks.push(<h3 key={blocks.length} className="pt-1 font-semibold"><Inline text={line.replace(/^#{1,4}\s+/, "")}/></h3>); i++; continue; }
    if (listLine.test(line)) {
      const rows: string[] = [];
      const ordered = /^\d+[.)]/.test(line);
      while (i < lines.length && listLine.test(lines[i]) && recordFields(lines[i]).length < 3) rows.push(stripList(lines[i++]));
      const items = rows.map((row, index) => <li key={index} className="ps-1"><Inline text={row}/></li>);
      blocks.push(ordered ? <ol key={blocks.length} className="list-decimal space-y-2 ps-5 marker:text-muted-foreground">{items}</ol> : <ul key={blocks.length} className="list-disc space-y-2 ps-5 marker:text-ink-3">{items}</ul>);
      continue;
    }
    const paragraph = [line]; i++;
    while (i < lines.length && lines[i].trim() && !listLine.test(lines[i]) && !/^#{1,4}\s/.test(lines[i]) && recordFields(lines[i]).length < 3) paragraph.push(lines[i++]);
    blocks.push(<p key={blocks.length} className="whitespace-pre-wrap"><Inline text={paragraph.join("\n")}/></p>);
  }
  return <div dir="rtl" className="min-w-0 space-y-3 text-start text-[14px] leading-6 [overflow-wrap:anywhere]">{blocks}</div>;
}
