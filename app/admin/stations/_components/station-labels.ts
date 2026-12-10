/**
 * Station type labels (admin spec §5.9: raw English enums never reach the screen). Unknown types that are already
 * Hebrew (types typed by the admin) show as they are; an unknown English code shows as "אחר" with the code in the
 * tooltip.
 */
export const STATION_TYPE_LABELS: Record<string, string> = {
  offset: "אופסט",
  digital_press: "דיגיטלי",
  prepress: "קדם דפוס",
  cutting: "חיתוך",
  lamination: "למינציה",
  shrink: "שרינק",
  folding: "קיפול",
  binding: "כריכה",
  packing: "אריזה",
  pack: "אריזה",
  print: "דפוס",
  other: "אחר",
};

const isLatin = (value: string) => /^[\x00-\x7F]+$/.test(value);

export function stationTypeLabel(type: string | null | undefined): string {
  if (!type) return "אחר";
  const known = STATION_TYPE_LABELS[type];
  if (known) return known;
  return isLatin(type) ? "אחר" : type;
}
