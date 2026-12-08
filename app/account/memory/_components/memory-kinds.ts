import type { MemoryKind } from "@/lib/ai/memory/core";

/** Small status-dot colours per page kind: neutral and distinct, never the brand purple. */
export const KIND_DOT_BG: Record<MemoryKind, string> = {
  about_me: "bg-slate-700",
  customer: "bg-blue-600",
  supplier: "bg-teal-600",
  paper: "bg-amber-500",
  product: "bg-emerald-600",
  person: "bg-sky-500",
  topic: "bg-slate-400",
  rule: "bg-rose-600",
  preference: "bg-orange-500",
};

export const KIND_DOT_FILL: Record<MemoryKind, string> = {
  about_me: "fill-slate-700",
  customer: "fill-blue-600",
  supplier: "fill-teal-600",
  paper: "fill-amber-500",
  product: "fill-emerald-600",
  person: "fill-sky-500",
  topic: "fill-slate-400",
  rule: "fill-rose-600",
  preference: "fill-orange-500",
};

/** Singular names for one page's kind (the list groups use the plural labels from the library). */
export const KIND_SINGULAR: Record<MemoryKind, string> = {
  about_me: "עליי",
  customer: "לקוח",
  supplier: "ספק",
  paper: "נייר או חומר",
  product: "מוצר",
  person: "איש קשר",
  topic: "נושא",
  rule: "כלל",
  preference: "העדפה",
};
