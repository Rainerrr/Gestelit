import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { createServiceSupabase } from "@/lib/supabase/client";
import { paperSheetSpec, tonsFromSheets } from "@/lib/paper/sheet-spec";
import { buildHeSearchTerms, heMatchTier } from "@/lib/search/hebrew";
import { israelToday } from "@/lib/procurement/range";

export type Header = {
  doc: number;
  yr: number;
  vendor: number;
  name?: string;
  d?: string;
  due?: string;
  linked?: number;
  invoice?: number;
  base?: number;
  currency?: string;
  total?: number;
};
export type Detail = {
  orderNo?: number;
  id: number;
  doc: number;
  yr: number;
  vendor?: number;
  item?: string;
  label?: string;
  unit?: string;
  qty?: number;
  currency?: string;
  price?: number;
  amount?: number;
  fx?: number;
};
type Batch = { headers: Header[]; lines: Detail[] };
type FileInfo = { sha: string; rows: number; headers: number };
type Index = {
  version: number;
  synced: string;
  full: string;
  stats: Record<string, [number, number]>;
  files: Record<string, FileInfo>;
};
export const docLabels = {
  requests: "בקשות רכש",
  orders: "הזמנות טובין",
  delivery: "תעודות משלוח ספק",
  invoices: "חשבוניות ספק",
  credits: "זיכויי ספק",
  returns: "החזרות לספק",
  proforma: "פרופורמה מספק",
  imports: "תיקי יבוא בבינה",
};
export type Kind = keyof typeof docLabels;
const state = {
  blocks: new Map<string, Promise<unknown>>(),
  index: undefined as Promise<Index> | undefined,
  expires: 0,
};
async function bytes(path: string) {
  const { data, error } = await createServiceSupabase().storage.from("bina-procurement-v1").download(path);
  if (!data || error) throw Error("PURCHASE_SOURCE_UNAVAILABLE");
  return Buffer.from(await data.arrayBuffer());
}
export async function sourceIndex(): Promise<Index> {
  if (!state.index || state.expires < Date.now()) {
    state.expires = Date.now() + 120000;
    state.index = bytes("index.json")
      .then((raw) => {
        const index: Index = JSON.parse(raw.toString());
        if (index.version !== 1 || !index.synced || !index.stats?.invoices?.[1]) throw Error("PURCHASE_SOURCE_INVALID");
        return index;
      })
      .catch((e) => {
        state.index = undefined;
        throw e;
      });
  }
  return state.index;
}
export async function sourceBlock<T>(m: Index, key: string): Promise<T> {
  const info = m.files[key];
  if (!info || !/^[a-f0-9]{64}$/.test(info.sha)) throw Error("PURCHASE_SOURCE_MISSING");
  const sha = info.sha;
  let block = state.blocks.get(sha);
  if (!block) {
    block = bytes(sha + ".gz")
      .then((raw) => {
        if (createHash("sha256").update(raw).digest("hex") !== sha) throw Error("PURCHASE_SOURCE_DIGEST");
        const value = JSON.parse(gunzipSync(raw, { maxOutputLength: 32 * 1024 * 1024 }).toString());
        if (
          (Array.isArray(value) ? value.length : value.lines.length) !== info.rows ||
          (value.headers?.length ?? 0) !== info.headers
        )
          throw Error("PURCHASE_SOURCE_COUNT");
        return value;
      })
      .catch((e) => {
        state.blocks.delete(sha);
        throw e;
      });
    state.blocks.set(sha, block);
    if (state.blocks.size > 18) state.blocks.delete(state.blocks.keys().next().value!);
  }
  return block as Promise<T>;
}
export function checkedUnit(l: Detail) {
  if (l.unit && l.unit !== "0") return l.unit;
  // Imported paper: do not apply sheet geometry a second time to fractional tonne quantities.
  if (
    l.item?.toLowerCase().startsWith("y.") &&
    l.qty &&
    l.qty > 0 &&
    l.qty < 100 &&
    l.price &&
    l.fx &&
    l.fx > 1 &&
    ["EUR", "$"].includes(l.currency ?? "") &&
    l.price * l.fx >= 1000 &&
    l.price * l.fx <= 10000 &&
    l.amount &&
    Math.abs(l.amount - l.qty * l.price * l.fx) < 0.1
  )
    return "טון (הערכה)";
  if (!l.qty || l.qty < 0 || !l.amount || l.amount < 0 || !Number.isInteger(l.qty)) return null;
  const spec = paperSheetSpec(l.item?.replace(/^y\./i, ""), null);
  const tons = tonsFromSheets(l.qty, spec);
  return tons && l.amount / tons >= 1000 && l.amount / tons <= 50000 ? "גיליון (מחושב)" : null;
}
export function joinBatch(kind: Kind, b: Batch) {
  const key = (r: Header | Detail) =>
    [r.yr, r.doc, ["orders", "requests", "imports"].includes(kind) ? "" : r.vendor].join("/");
  const map = new Map<string, Header | null>();
  for (const h of b.headers) map.set(key(h), map.has(key(h)) ? null : h);
  const sums = new Map<Header, number>();
  const matched: { h: Header; l: Detail }[] = [];
  for (const l of b.lines) {
    const h = map.get(key(l));
    if (!h) continue;
    sums.set(h, (sums.get(h) ?? 0) + (l.amount ?? 0));
    matched.push({ h, l });
  }
  const rows = matched.map(({ h, l }) => {
    // Sahacol is in the document currency even when Mhir is a foreign unit price.
    const ils =
      kind === "invoices" &&
      ((h.base === 0 && !h.currency) || ['ש"ח', "ILS", "₪"].includes(h.currency ?? "")) &&
      h.total != null &&
      Math.abs(h.total - sums.get(h)!) < 0.1;
    const unit = checkedUnit(l);
    return { h, l, unit, ils, netPrice: ils && l.qty && l.amount != null ? l.amount / l.qty : null };
  });
  return { rows, unlinked: b.lines.length - rows.length };
}
export type Matched = ReturnType<typeof joinBatch>["rows"][number];
export function billable(l: Detail) {
  return !!((l.item && l.item !== "_") || l.qty || l.price || l.amount);
}
export function findRows(rows: Matched[], terms: string[]) {
  const searches = terms.map(buildHeSearchTerms).filter((x) => x !== null);
  if (!searches.length) return rows;
  const matches = new Set<Matched>();
  for (const term of searches) {
    let tier = 3,
      selected: Matched[] = [];
    for (const r of rows) {
      const n = heMatchTier([r.l.item, r.l.label, r.h.name].join("|"), term);
      if (n < 0 || n > tier) continue;
      if (n < tier) {
        tier = n;
        selected = [];
      }
      selected.push(r);
    }
    for (const x of selected) matches.add(x);
  }
  return rows.filter((x) => matches.has(x));
}
export async function documents(m: Index, kind: Kind, from: string, to: string) {
  const keys = Object.keys(m.files).filter(
    (k) =>
      k.startsWith(kind + "-") &&
      Number(k.split("-")[1]) >= Number(from.slice(0, 4)) - 1 &&
      Number(k.split("-")[1]) <= Number(to.slice(0, 4)) + 1,
  );
  const rows: Matched[] = [],
    headers: Header[] = [];
  let unlinked = 0;
  const today = israelToday();
  const inRange = (h: Header) => !!h.d && h.d >= from && h.d <= to && h.d <= today;
  async function worker() {
    for (let key = keys.pop(); key; key = keys.pop()) {
      const b = await sourceBlock<Batch>(m, key);
      const result = joinBatch(kind, b);
      unlinked += result.unlinked;
      rows.push(...result.rows.filter((x) => inRange(x.h)));
      headers.push(...b.headers.filter(inRange));
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  rows.sort((a, b) => b.h.d!.localeCompare(a.h.d!) || b.l.id - a.l.id);
  return { rows, headers, unlinked };
}
