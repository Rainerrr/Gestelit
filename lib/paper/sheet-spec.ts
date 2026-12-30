/**
 * Grammage and sheet size of a paper item: the TypeScript twin of public.paper_sheet_spec()
 * (supabase/migrations/20261212100000_paper_tons_from_sheets.sql). Keep the two in step; the cases in
 * tests/unit/paper-sheet-spec.test.ts were also run against the SQL function.
 *
 * BINA stores no unit on supplier-invoice lines, and paper is bought in sheets (Kamut = sheet count), so the
 * tons come from sheets × sheet area × grammage. Code first: NNN.GGG.WWW.HHH (500.080.090.064 = 80 g/m²,
 * 90 × 64 cm). Then the name: "64*90" / "70X100" / "70 × 100" (never a 3-D box size "33*22*31"); grammage
 * "משקל 80" (not "משקל 25 ק״ג"), "115 גר" / "115gsm", the number right after the size, or the last number.
 * Bounds: 30-600 g/m², 10-200 cm; a value outside them is "not found". Pure and client-safe.
 */

export type SheetSpecSource = "code" | "name" | "code+name";
export type SheetSpec = { gsm: number | null; widthCm: number | null; heightCm: number | null; source: SheetSpecSource | null };

export const GSM_BOUNDS = { min: 30, max: 600 } as const;
export const SHEET_CM_BOUNDS = { min: 10, max: 200 } as const;

const CODE = /^\d{3}\.(\d{3})\.(\d{3})\.(\d{3})$/;
const NUM = String.raw`\d{2,3}(?:[.,]\d{1,2})?`;
const SEP = String.raw` ?[x×*х] ?`;
// A 2-D size not preceded by a digit or separator and not followed by a third dimension.
const SIZE = new RegExp(String.raw`(?:^|[^0-9.,x×*х])(${NUM})${SEP}(${NUM})(?![0-9]|[.,]\d|${SEP}\d)`);
const ANY_SIZE = new RegExp(String.raw`${NUM}${SEP}${NUM}(?:${SEP}${NUM})*`, "g");
const WEIGHT_UNIT = String.raw`ק"ג|ק״ג|קג|קילו|kg`;
const GSM_WEIGHT = new RegExp(String.raw`משקל ?:? ?(\d{2,3})(?![0-9]| ?(?:${WEIGHT_UNIT}))`);
const GSM_UNIT = /(?:^|[^0-9.,])(\d{2,3}) ?(?:גר|gsm|gr|g(?![a-z]))/;
const GSM_AFTER_SIZE = new RegExp(String.raw`§ *(\d{2,3})(?![0-9.,]| ?(?:${WEIGHT_UNIT}|מ"מ|מ״מ|ממ|מיקרון|מטר|ס"מ|ס״מ|סמ|cm|mm|יח|%))`);
const GSM_LAST = /(?:^| )(\d{2,3})$/;

const inside = (value: number | null, bounds: { min: number; max: number }) =>
  value != null && Number.isFinite(value) && value >= bounds.min && value <= bounds.max;
const toNumber = (text: string | undefined) => (text === undefined ? null : Number(text.replace(",", ".")));

export function paperSheetSpec(code: string | null | undefined, name: string | null | undefined): SheetSpec {
  const c = CODE.exec((code ?? "").trim());
  const n = (name ?? "").toLowerCase().replace(/\s+/g, " ").trim();

  const codeGsm = c && inside(Number(c[1]), GSM_BOUNDS) ? Number(c[1]) : null;
  const codeSizeOk = Boolean(c) && inside(Number(c![2]), SHEET_CM_BOUNDS) && inside(Number(c![3]), SHEET_CM_BOUNDS);
  const codeW = codeSizeOk ? Number(c![2]) : null;
  const codeH = codeSizeOk ? Number(c![3]) : null;

  const size = SIZE.exec(n);
  const nameW = toNumber(size?.[1]);
  const nameH = toNumber(size?.[2]);
  const nameSizeOk = inside(nameW, SHEET_CM_BOUNDS) && inside(nameH, SHEET_CM_BOUNDS);
  const noSize = n.replace(ANY_SIZE, " § ");
  const gsmText = GSM_WEIGHT.exec(n)?.[1] ?? GSM_UNIT.exec(n)?.[1] ?? GSM_AFTER_SIZE.exec(noSize)?.[1] ?? GSM_LAST.exec(noSize)?.[1];
  const nameGsm = gsmText !== undefined && inside(Number(gsmText), GSM_BOUNDS) ? Number(gsmText) : null;

  const gsm = codeGsm ?? nameGsm;
  const widthCm = codeW ?? (nameSizeOk ? nameW : null);
  const heightCm = codeH ?? (nameSizeOk ? nameH : null);
  const nameUsedForGsm = codeGsm == null && nameGsm != null;
  const nameUsedForSize = codeW == null && nameSizeOk;
  const codeUsed = codeGsm != null || codeW != null;
  const source: SheetSpecSource | null = gsm == null && widthCm == null ? null
    : !nameUsedForGsm && !nameUsedForSize ? "code"
    : !codeUsed ? "name"
    : "code+name";
  return { gsm, widthCm, heightCm, source };
}

/** Tons of a sheet count: sheets × (w/100 × h/100 m²) × gsm / 1e6. Null when any part is missing. */
export function tonsFromSheets(sheets: number | null | undefined, spec: Pick<SheetSpec, "gsm" | "widthCm" | "heightCm">) {
  if (sheets == null || !Number.isFinite(sheets) || sheets === 0 || spec.gsm == null || spec.widthCm == null || spec.heightCm == null) return null;
  return (sheets * (spec.widthCm / 100) * (spec.heightCm / 100) * spec.gsm) / 1e6;
}

/** BINA paper purchase code: [family.]gsm.length.width. Y marks completion and
 * sometimes replaces the family. No description can change the calculation. */
export function paperPurchaseSpec(raw?: string | null) {
  const code = raw?.trim() ?? "";
  const parts = code.replace(/^y\.?/i, "").split(".");
  if (parts.length === 4) parts.shift();
  else if (!/^y/i.test(code) || parts.length !== 3) return null;
  if (parts.some((value) => !/^\d{3}$/.test(value) || Number(value) === 0)) return null;
  const [gsm, lengthCm, widthCm] = parts.map(Number);
  return { gsm, lengthCm, widthCm, heightCm: lengthCm };
}
