// Normalises a landed-cost spreadsheet (one row per cost line) into import files.
// Hila's real file format is not known yet (C4/C5, Q14), so headers are matched by
// a list of Hebrew and English aliases; unknown columns are ignored and reported.

const ALIASES = {
  reference: ["תיק", "מספר תיק", "תיק ייבוא", "אסמכתא", "reference", "file"],
  supplier_name: ["ספק", "שם ספק", "supplier", "supplier_name"],
  supplier_code: ["קוד ספק", "supplier_code"],
  po_document_no: ["הזמנה", "מספר הזמנה", "הזמנת רכש", "po", "po_document_no"],
  work_year: ["שנת עבודה", "work_year"],
  incoterm: ["תנאי מסירה", "incoterm"],
  origin_port: ["נמל", "נמל מוצא", "port", "origin_port"],
  paper_type: ["סוג נייר", "paper_type"],
  file_currency: ["מטבע תיק", "מטבע סחורה", "file_currency"],
  file_fx_rate: ["שער תיק", "file_fx_rate"],
  total_tons: ["טון", "טונות", "משקל בטון", "tons", "total_tons"],
  order_date: ["תאריך הזמנה", "תאריך", "order_date"],
  status: ["מצב", "מצב תיק", "status"],
  kind: ["סוג עלות", "רכיב", "kind"],
  stage: ["שלב", "stage"],
  amount: ["סכום", "amount"],
  currency: ["מטבע", "currency"],
  fx_rate: ["שער", "שער לשח", "fx_rate"],
  fx_date: ["תאריך שער", "fx_date"],
  deposit: ["פיקדון מוחזר", "פיקדון", "deposit", "is_refundable_deposit"],
  note: ["הערה", "הערות", "note"],
};
const KIND_WORDS = [
  ["goods", ["סחורה", "נייר", "מחיר", "goods", "fob", "cif"]],
  ["port_release", ["שחרור", "port_release", "release"]],
  ["freight", ["הובלה", "שילוח", "freight"]],
  ["customs", ["מכס", "customs"]],
  ["broker", ["עמיל", "broker"]],
  ["insurance", ["ביטוח", "insurance"]],
  ["deposit", ["פיקדון", "deposit"]],
  ["other", ["אחר", "other"]],
];
const CURRENCY_WORDS = [
  ["ILS", ["ils", "nis", "₪", "שח", "ש\"ח", "ש״ח", "שקל"]],
  ["USD", ["usd", "$", "דולר"]],
  ["EUR", ["eur", "€", "אירו", "יורו"]],
  ["GBP", ["gbp", "£", "ליש\"ט", "ליש״ט", "פאונד"]],
  ["CNY", ["cny", "rmb", "יואן"]],
];
const INCOTERMS = ["FOB", "CIF", "CFR", "EXW", "FCA", "DAP", "DDP", "OTHER"];

const clean = (v) => (v == null ? "" : String(v).trim());
const squash = (v) => clean(v).toLowerCase().replace(/["'״׳\s]/g, "");

export function mapHeaders(headers) {
  const map = {};
  const unknown = [];
  headers.forEach((header, index) => {
    const key = Object.entries(ALIASES).find(([, names]) => names.some((n) => squash(n) === squash(header)))?.[0];
    if (key && map[key] === undefined) map[key] = index;
    else if (clean(header)) unknown.push(clean(header));
  });
  return { map, unknown };
}

export function parseNumber(value) {
  if (value == null || clean(value) === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
  const n = Number(clean(value).replace(/[,₪$€£\s]/g, ""));
  return Number.isFinite(n) ? n : NaN;
}
export function parseCurrency(value, fallback = null) {
  const v = squash(value);
  if (!v) return fallback;
  return CURRENCY_WORDS.find(([, words]) => words.some((w) => squash(w) === v))?.[0] ?? null;
}
export function parseKind(value) {
  const v = clean(value).toLowerCase();
  return KIND_WORDS.find(([, words]) => words.some((w) => v.includes(w)))?.[0] ?? null;
}
export function parseDate(value) {
  const v = clean(value);
  if (!v) return null;
  let m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = v.match(/^(\d{1,2})[./](\d{1,2})[./](\d{2,4})$/); // Israeli day/month/year
  if (m) {
    const year = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${year}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }
  return undefined;
}
const yes = (v) => ["כן", "yes", "true", "1", "v", "x", "✓"].includes(squash(v));

/** rows: array of arrays, first row = headers. */
export function normalizeLandedCostRows(rows) {
  const [headers = [], ...body] = rows;
  const { map, unknown } = mapHeaders(headers);
  const errors = [];
  const files = new Map();
  if (map.reference === undefined || map.amount === undefined || map.kind === undefined)
    return { files: [], errors: [{ row: 1, reason: "חסרות עמודות חובה: תיק, סוג עלות, סכום" }], unknownColumns: unknown };
  body.forEach((row, i) => {
    const rowNo = i + 2;
    const get = (key) => (map[key] === undefined ? null : row[map[key]]);
    if (row.every((c) => clean(c) === "")) return;
    const reference = clean(get("reference"));
    if (!reference) return errors.push({ row: rowNo, reason: "שורה ללא מספר תיק" });
    const kind = parseKind(get("kind"));
    const amount = parseNumber(get("amount"));
    const fx = parseNumber(get("fx_rate"));
    const currency = parseCurrency(get("currency"), "ILS");
    const fxDate = parseDate(get("fx_date"));
    if (!kind) return errors.push({ row: rowNo, reason: `סוג עלות לא מזוהה: ${clean(get("kind"))}` });
    if (amount == null || Number.isNaN(amount) || amount < 0) return errors.push({ row: rowNo, reason: "סכום חסר או לא תקין" });
    if (!currency) return errors.push({ row: rowNo, reason: `מטבע לא מזוהה: ${clean(get("currency"))}` });
    if (Number.isNaN(fx) || (fx != null && fx <= 0)) return errors.push({ row: rowNo, reason: "שער לא תקין" });
    if (fxDate === undefined) return errors.push({ row: rowNo, reason: "תאריך שער לא תקין" });
    let entry = files.get(reference.toLowerCase());
    if (!entry) {
      const tons = parseNumber(get("total_tons"));
      const fileFx = parseNumber(get("file_fx_rate"));
      const orderDate = parseDate(get("order_date"));
      const incoterm = clean(get("incoterm")).toUpperCase();
      const supplierCode = parseNumber(get("supplier_code"));
      const workYear = parseNumber(get("work_year"));
      if (Number.isNaN(tons) || (tons != null && tons <= 0)) return errors.push({ row: rowNo, reason: "טונות לא תקינים" });
      if (orderDate === undefined) return errors.push({ row: rowNo, reason: "תאריך הזמנה לא תקין" });
      entry = {
        file: {
          reference,
          po_document_no: clean(get("po_document_no")) || null,
          work_year: Number.isInteger(workYear) ? workYear : null,
          supplier_code: Number.isInteger(supplierCode) && supplierCode > 0 ? supplierCode : null,
          supplier_name: clean(get("supplier_name")),
          incoterm: INCOTERMS.includes(incoterm) ? incoterm : null,
          origin_port: clean(get("origin_port")),
          paper_type: clean(get("paper_type")) || null,
          currency: parseCurrency(get("file_currency"), null) ?? (kind === "goods" ? currency : "USD"),
          fx_rate: Number.isNaN(fileFx) ? null : fileFx,
          fx_date: null,
          total_tons: tons,
          order_date: orderDate,
          status: /סופי|final/i.test(clean(get("status"))) ? "final" : "estimated",
          port_release_pct_override: null,
          notes: "",
        },
        lines: [],
        rows: [],
      };
      files.set(reference.toLowerCase(), entry);
    }
    entry.rows.push(rowNo);
    entry.lines.push({
      kind,
      stage: /בפועל|סופי|final|actual/i.test(clean(get("stage"))) ? "final" : "estimated",
      amount,
      currency,
      fx_rate: currency === "ILS" ? null : fx,
      fx_date: fxDate,
      is_refundable_deposit: kind === "deposit" || yes(get("deposit")),
      source: "hashavshevet_import",
      note: clean(get("note")).slice(0, 1000),
    });
  });
  return { files: [...files.values()], errors, unknownColumns: unknown };
}
