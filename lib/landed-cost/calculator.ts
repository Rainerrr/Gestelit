// Landed cost v1 (plan 3.3): pure calculator and validators, safe for client bundles.
// The SQL function get_landed_costs implements the same rules for stored files;
// this module is used for the editor preview, validation, the import script and
// tests. Keep the two in step (tests/integration/landed-cost-paper.sql).
// No imports on purpose: scripts/import-landed-costs.mjs loads this file directly
// with Node type stripping, so it must use erasable TypeScript syntax only.

export const IMPORT_CURRENCIES = ["ILS", "USD", "EUR", "GBP", "CNY"] as const;
export type ImportCurrency = (typeof IMPORT_CURRENCIES)[number];
export const COST_KINDS = [
  "goods",
  "port_release",
  "freight",
  "customs",
  "broker",
  "insurance",
  "deposit",
  "other",
] as const;
export type CostKind = (typeof COST_KINDS)[number];
export const INCOTERMS = ["FOB", "CIF", "CFR", "EXW", "FCA", "DAP", "DDP", "OTHER"] as const;
export const COST_KIND_LABELS: Record<CostKind, string> = {
  goods: "סחורה",
  port_release: "שחרור מהנמל",
  freight: "הובלה",
  customs: "מכס",
  broker: "עמיל מכס",
  insurance: "ביטוח",
  deposit: "פיקדון (מוחזר)",
  other: "אחר",
};
export const CURRENCY_LABELS: Record<ImportCurrency, string> = {
  ILS: "ש״ח",
  USD: "דולר",
  EUR: "אירו",
  GBP: "ליש״ט",
  CNY: "יואן",
};

export type Stage = "estimated" | "final";
export type CostLine = {
  kind: CostKind;
  stage: Stage;
  amount: number;
  currency: ImportCurrency;
  fx_rate: number | null;
  fx_date?: string | null;
  is_refundable_deposit: boolean;
  source?: "manual" | "hashavshevet_import";
  note?: string;
};
export type ImportFileInput = {
  id?: string | null;
  reference: string;
  po_document_no: string | null;
  work_year: number | null;
  supplier_code: number | null;
  supplier_name: string;
  incoterm: (typeof INCOTERMS)[number] | null;
  origin_port: string;
  paper_type: string | null;
  currency: ImportCurrency;
  fx_rate: number | null;
  fx_date: string | null;
  total_tons: number | null;
  order_date: string | null;
  status: Stage;
  port_release_pct_override: number | null;
  notes: string;
};
export type LandedDefaults = {
  valid_from: string;
  port_release_pct: number;
  freight_amount_ils: number;
  freight_basis_tons: number;
};
export type ComponentSource = "lines" | "default" | "file_pct" | "estimate" | "none" | "missing";
export type Component = { ils: number | null; source: ComponentSource };
export type StageResult = {
  total_ils: number | null;
  per_ton_ils: number | null;
  components: Record<Exclude<CostKind, "deposit">, Component>;
};
export type LandedCostResult = {
  estimated: StageResult;
  final: StageResult;
  deposits_excluded_ils: number | null;
  lines_missing_fx: number;
  defaults_applied: LandedDefaults | null;
};

const COMPONENT_KINDS = COST_KINDS.filter((k) => k !== "deposit") as Exclude<CostKind, "deposit">[];

export const isDeposit = (line: Pick<CostLine, "kind" | "is_refundable_deposit">) =>
  line.kind === "deposit" || line.is_refundable_deposit;

/** ILS = 1; else the line's own rate; else the file rate when currencies match; else unknown. */
export const lineToIls = (
  line: Pick<CostLine, "amount" | "currency" | "fx_rate">,
  file: Pick<ImportFileInput, "currency" | "fx_rate">,
) => {
  if (line.currency === "ILS") return line.amount;
  if (line.fx_rate != null) return line.amount * line.fx_rate;
  if (line.currency === file.currency && file.fx_rate != null) return line.amount * file.fx_rate;
  return null;
};

/** The default in force on the file's date (order date, else today). */
export const defaultsForDate = (defaults: LandedDefaults[], date: string | null) => {
  const day = date ?? new Date().toISOString().slice(0, 10);
  return (
    [...defaults]
      .filter((d) => d.valid_from <= day)
      .sort((a, b) => (a.valid_from < b.valid_from ? 1 : -1))[0] ?? null
  );
};

const sumIls = (lines: CostLine[], file: ImportFileInput) => {
  let total = 0;
  for (const line of lines) {
    const ils = lineToIls(line, file);
    if (ils == null) return null;
    total += ils;
  }
  return total;
};

const total = (components: Record<string, Component>) =>
  Object.values(components).some((c) => c.ils == null)
    ? null
    : Object.values(components).reduce((s, c) => s + (c.ils ?? 0), 0);

export function calculateLandedCost(
  file: ImportFileInput,
  lines: CostLine[],
  defaults: LandedDefaults | null,
): LandedCostResult {
  const costLines = lines.filter((l) => !isDeposit(l));
  const pick = (stage: Stage, kind: CostKind) =>
    costLines.filter((l) => l.stage === stage && l.kind === kind);
  const pct = file.port_release_pct_override ?? defaults?.port_release_pct ?? null;
  const releaseSource: ComponentSource =
    file.port_release_pct_override != null ? "file_pct" : "default";
  const releaseFrom = (goods: number | null) =>
    goods == null || pct == null ? null : (goods * pct) / 100;

  const estimated = {} as StageResult["components"];
  for (const kind of COMPONENT_KINDS) {
    const own = pick("estimated", kind);
    if (own.length) estimated[kind] = { ils: sumIls(own, file), source: "lines" };
    else if (kind === "goods") estimated[kind] = { ils: null, source: "missing" };
    else if (kind === "port_release") estimated[kind] = { ils: null, source: releaseSource };
    else if (kind === "freight")
      estimated[kind] = {
        // Per started truckload of the default basis (25 t): Q14 asks whether freight scales below it.
        ils:
          file.total_tons == null || !defaults
            ? null
            : Math.ceil(file.total_tons / defaults.freight_basis_tons) * defaults.freight_amount_ils,
        source: "default",
      };
    else estimated[kind] = { ils: 0, source: "none" };
  }
  if (estimated.port_release.source !== "lines")
    estimated.port_release.ils = releaseFrom(estimated.goods.ils);

  const final = {} as StageResult["components"];
  for (const kind of COMPONENT_KINDS) {
    const own = pick("final", kind);
    const est = estimated[kind];
    if (own.length) final[kind] = { ils: sumIls(own, file), source: "lines" };
    else
      final[kind] = {
        ils: est.ils,
        source: est.source === "lines" ? "estimate" : est.source,
      };
  }
  if (["default", "file_pct"].includes(final.port_release.source))
    final.port_release.ils = releaseFrom(final.goods.ils);

  const stage = (components: StageResult["components"]): StageResult => {
    const t = total(components);
    return {
      total_ils: t,
      per_ton_ils: t == null || !file.total_tons ? null : t / file.total_tons,
      components,
    };
  };
  const deposits = lines.filter(isDeposit);
  return {
    estimated: stage(estimated),
    final: stage(final),
    deposits_excluded_ils: deposits.length ? sumIls(deposits, file) : 0,
    lines_missing_fx: lines.filter((l) => lineToIls(l, file) == null).length,
    defaults_applied: defaults,
  };
}

// ---------- validation ----------
const compactDate = (value: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
};
const optionalNumber = (value: unknown) =>
  value == null || value === "" ? null : Number(value);
const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);

export function validateImportFile(body: Record<string, unknown>): ImportFileInput {
  const reference = text(body.reference, 81);
  const currency = String(body.currency ?? "USD") as ImportCurrency;
  const incoterm = body.incoterm ? String(body.incoterm) : null;
  const status = String(body.status ?? "estimated") as Stage;
  const fx_rate = optionalNumber(body.fx_rate);
  const total_tons = optionalNumber(body.total_tons);
  const pctOverride = optionalNumber(body.port_release_pct_override);
  const supplier_code = optionalNumber(body.supplier_code);
  const work_year = optionalNumber(body.work_year);
  const dates = [body.fx_date, body.order_date].map((d) => (d ? String(d) : null));
  const id = body.id ? String(body.id) : null;
  if (
    (id && !/^[0-9a-f-]{36}$/i.test(id)) ||
    reference.length < 1 ||
    reference.length > 80 ||
    !IMPORT_CURRENCIES.includes(currency) ||
    (incoterm && !(INCOTERMS as readonly string[]).includes(incoterm)) ||
    !["estimated", "final"].includes(status) ||
    (fx_rate !== null && (!Number.isFinite(fx_rate) || fx_rate <= 0)) ||
    (total_tons !== null && (!Number.isFinite(total_tons) || total_tons <= 0)) ||
    (pctOverride !== null && (!Number.isFinite(pctOverride) || pctOverride < 0 || pctOverride > 100)) ||
    (supplier_code !== null && (!Number.isInteger(supplier_code) || supplier_code <= 0)) ||
    (work_year !== null && (!Number.isInteger(work_year) || work_year < 2000 || work_year > 2100)) ||
    dates.some((d) => d !== null && !compactDate(d))
  )
    throw Error("INVALID_IMPORT_FILE");
  return {
    id,
    reference,
    po_document_no: text(body.po_document_no, 40) || null,
    work_year,
    supplier_code,
    supplier_name: text(body.supplier_name, 200),
    incoterm: incoterm as ImportFileInput["incoterm"],
    origin_port: text(body.origin_port, 120),
    paper_type: text(body.paper_type, 80) || null,
    currency,
    fx_rate,
    fx_date: dates[0],
    total_tons,
    order_date: dates[1],
    status,
    port_release_pct_override: pctOverride,
    notes: String(body.notes ?? "").slice(0, 5000),
  };
}

export function validateCostLines(value: unknown): CostLine[] {
  if (!Array.isArray(value) || value.length > 200) throw Error("INVALID_COST_LINES");
  return value.map((raw) => {
    const line = (raw ?? {}) as Record<string, unknown>;
    const kind = String(line.kind) as CostKind;
    const stage = String(line.stage ?? "estimated") as Stage;
    const currency = String(line.currency ?? "ILS") as ImportCurrency;
    const amount = Number(line.amount);
    const fx_rate = optionalNumber(line.fx_rate);
    const fx_date = line.fx_date ? String(line.fx_date) : null;
    const source = String(line.source ?? "manual");
    if (
      !COST_KINDS.includes(kind) ||
      !["estimated", "final"].includes(stage) ||
      !IMPORT_CURRENCIES.includes(currency) ||
      line.amount === "" ||
      line.amount == null ||
      !Number.isFinite(amount) ||
      amount < 0 ||
      (fx_rate !== null && (!Number.isFinite(fx_rate) || fx_rate <= 0)) ||
      (fx_date !== null && !compactDate(fx_date)) ||
      !["manual", "hashavshevet_import"].includes(source)
    )
      throw Error("INVALID_COST_LINES");
    return {
      kind,
      stage,
      amount,
      currency,
      fx_rate,
      fx_date,
      is_refundable_deposit: kind === "deposit" || line.is_refundable_deposit === true,
      source: source as CostLine["source"],
      note: String(line.note ?? "").slice(0, 1000),
    };
  });
}

export function validateLandedDefault(body: Record<string, unknown>) {
  const valid_from = String(body.valid_from ?? "");
  const port_release_pct = Number(body.port_release_pct);
  const freight_amount_ils = Number(body.freight_amount_ils);
  const freight_basis_tons = Number(body.freight_basis_tons ?? 25);
  if (
    !compactDate(valid_from) ||
    !Number.isFinite(port_release_pct) ||
    port_release_pct < 0 ||
    port_release_pct > 100 ||
    !Number.isFinite(freight_amount_ils) ||
    freight_amount_ils < 0 ||
    !Number.isFinite(freight_basis_tons) ||
    freight_basis_tons <= 0
  )
    throw Error("INVALID_DEFAULT");
  return {
    valid_from,
    port_release_pct,
    freight_amount_ils,
    freight_basis_tons,
    note: String(body.note ?? "").slice(0, 1000),
  };
}

