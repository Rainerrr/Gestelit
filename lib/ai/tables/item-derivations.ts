/**
 * Derived purchase columns (B5): product family, finish and size/thickness are
 * NOT BINA fields. They are read from the item description with the documented
 * rules below, first match wins, and every sheet that shows them says so.
 * Family rules mirror public.paper_item_rules (20261210151000 + the lamination
 * exclusions in 20261210204000), so the AI table and the paper screen agree.
 * Hebrew has no \b in JS regexes, so short Hebrew words use explicit
 * non-letter lookarounds (מט must not match inside מטר).
 */
const HE = "א-ת";
const word = (hebrew: string) => `(?:^|[^${HE}])${hebrew}(?=$|[^${HE}])`;

export const FAMILY_RULES: ReadonlyArray<{ family: string; pattern: RegExp }> = [
  { family: "למינציה", pattern: /למינצ|laminat/i },
  { family: "פילם", pattern: /פילם|\bfilm\b|\bbopp\b/i },
  { family: "לא נייר הדפסה", pattern: /נייר דבק|נייר טואלט|מגבות נייר|נייר זכוכית|נייר מגבת/ },
  { family: "כרומו", pattern: /כרומו|chromo/i },
  { family: "מונקן", pattern: /מונקן|munken/i },
  { family: "אופסט", pattern: /אופסט|offset/i },
  { family: "בריסטול", pattern: /בריסטול|bristol/i },
  { family: "קרטון דופלקס", pattern: /דופלקס|duplex/i },
  { family: "נייר עיתון", pattern: /עיתון/ },
  { family: "נייר מדבקה", pattern: /מדבק|sticker|self[\s-]*adhesive/i },
  { family: "קרטון", pattern: /קרטון|carton/i },
  { family: "נייר אחר", pattern: /נייר|paper/i },
];

export const FINISH_RULES: ReadonlyArray<{ finish: string; pattern: RegExp }> = [
  { finish: "soft touch", pattern: /soft[\s-]*touch|סופט[\s-]*טא?צ|velvet|קטיפ/i },
  { finish: "אנטי סקראץ׳", pattern: /anti[\s-]*scratch|אנטי[\s-]*סקר/i },
  { finish: "משי", pattern: new RegExp(`${word("משי")}|silk|satin|סאטן`, "i") },
  { finish: "מבריק", pattern: /מבריק|גלוס|gloss/i },
  { finish: "מט", pattern: new RegExp(`${word("מט")}|${word("מאט")}|\\bmatt?e?\\b`, "i") },
];

// Thickness in microns: "32 מיקרון", "25מיק'", "30 mic", "24µ".
const MICRONS = /(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:מיקרון|מיקרו|מיק(?:['׳])?|microns?|mic|µm?|um)(?![a-z])/i;
// Grammage (same rule as public.paper_gsm_from_name): "170 גר", "300gsm", "90g".
const GSM = /(\d{2,4})\s*(?:גרם|גר(?:['׳])?|gsm|gr|g(?![a-z]))/i;
// Sheet size: "70x100", "64×90", "50*70".
const DIMENSIONS = /(\d{2,4}(?:[.,]\d{1,2})?)\s*[x×X*]\s*(\d{2,4}(?:[.,]\d{1,2})?)/;
// Roll width when no sheet size: "35 ס"מ", "320mm".
const WIDTH = /(\d{2,4}(?:[.,]\d{1,2})?)\s*(ס["״]?מ|cm|מ["״]מ|mm)(?![a-z])/i;

export function deriveFamily(itemName: string | null | undefined): string {
  const name = itemName ?? "";
  return FAMILY_RULES.find((rule) => rule.pattern.test(name))?.family ?? "לא מסווג";
}

export function deriveFinish(itemName: string | null | undefined): string | null {
  const name = itemName ?? "";
  return FINISH_RULES.find((rule) => rule.pattern.test(name))?.finish ?? null;
}

export function deriveSize(itemName: string | null | undefined): string | null {
  const name = itemName ?? "";
  const parts: string[] = [];
  const microns = MICRONS.exec(name);
  if (microns) parts.push(`${microns[1].replace(",", ".")} מיקרון`);
  else {
    const gsm = GSM.exec(name);
    const grams = gsm ? Number(gsm[1]) : NaN;
    if (grams >= 20 && grams <= 2000) parts.push(`${grams} גרם`);
  }
  const dimensions = DIMENSIONS.exec(name);
  if (dimensions) parts.push(`${dimensions[1].replace(",", ".")}×${dimensions[2].replace(",", ".")}`);
  else {
    const width = WIDTH.exec(name);
    if (width) parts.push(`${width[1].replace(",", ".")} ${/^(?:מ|mm)/i.test(width[2]) ? "מ״מ" : "ס״מ"}`);
  }
  return parts.length ? parts.join(" · ") : null;
}

export const DERIVED_COLUMNS_NOTE =
  "עמודות עם * (משפחה, גימור, גודל/עובי) נגזרו מתיאור הפריט לפי כללי טקסט, ואינן שדה ב-BINA. פריט שלא זוהה מסומן לא מסווג או נשאר ריק.";

/** Thickness in microns (lamination, film): "32 מיקרון" → 32. Split out of גודל/עובי (§4.7). */
export function deriveThickness(itemName: string | null | undefined): number | null {
  const match = MICRONS.exec(itemName ?? "");
  return match ? Number(match[1].replace(",", ".")) : null;
}

/** Grammage (paper weight): "170 גר" → 170 (20–2000 only, as public.paper_gsm_from_name). */
export function deriveGrammage(itemName: string | null | undefined): number | null {
  if (MICRONS.test(itemName ?? "")) return null;
  const match = GSM.exec(itemName ?? "");
  const grams = match ? Number(match[1]) : NaN;
  return grams >= 20 && grams <= 2000 ? grams : null;
}

/** Roll width or sheet size as text: "35 ס״מ", "70×100". */
export function deriveWidth(itemName: string | null | undefined): string | null {
  const name = itemName ?? "";
  const dimensions = DIMENSIONS.exec(name);
  if (dimensions) return `${dimensions[1].replace(",", ".")}×${dimensions[2].replace(",", ".")}`;
  const width = WIDTH.exec(name);
  return width ? `${width[1].replace(",", ".")} ${/^(?:מ|mm)/i.test(width[2]) ? "מ״מ" : "ס״מ"}` : null;
}
