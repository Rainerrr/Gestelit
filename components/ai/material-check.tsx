import type { ReactNode } from "react";
import type { AiTableArtifact } from "@/lib/ai/tables/types";
import { PressIcon } from "@/components/kit/press-icons";
import type { AskInput } from "./assistant-types";

// These are counts of item lines. Summing quantities across different units
// or treating unverified inventory as a shortage would be misleading.
export function singleOrderReadiness(table: AiTableArtifact) {
  if (table.truncated || table.kind !== "material_readiness" || !table.downloadUrl.startsWith("/api/admin/") || table.totalRows !== 1 || table.previewRows.length !== 1) return;
  const row = table.previewRows[0];
  const id = String(row.work_order_id ?? "");
  const counts = [row.required_item_count, row.ready_item_count, row.purchase_requested_item_count, row.short_or_unknown_item_count];
  if (!/^[1-9]\d*$/.test(id) || !counts.every(n => typeof n === "number" && Number.isSafeInteger(n) && n >= 0)) return;
  const [required, ready, requested, unknown] = counts.map(Number);
  if (!required || required !== ready + requested + unknown) return;
  return { id, required, ready, requested, unknown };
}

export function MaterialCheck({ data, onAsk, disabled, notes }: {
  notes?: ReactNode;
  data: NonNullable<ReturnType<typeof singleOrderReadiness>>;
  onAsk?: (input: AskInput) => void;
  disabled?: boolean;
}) {
  const { id, required, ready, requested, unknown } = data;
  const signals = [
    { count: ready, label: "זמינים לפי אומדן המלאי", color: "hsl(var(--ok))" },
    { count: requested, label: "עם בקשת רכש פתוחה", color: "hsl(var(--primary))" },
    { count: unknown, label: "חסרים או ללא אימות", color: "hsl(var(--due))" },
  ];
  const label = "בדיקת רכש פתוח לפק״ע " + id;
  return (
    <section className="material-check" aria-label={"בדיקת חומרים לפק״ע " + id}>
      <h3><PressIcon name="toRelease" />פק״ע <bdi>{id}</bdi><span>{required === 1 ? "פריט אחד" : required + " פריטים"}</span></h3>
      <div className="material-meter" aria-hidden>
        {signals.map(s => s.count ? <span key={s.label} style={{ flex: s.count, background: s.color }} /> : null)}
      </div>
      <dl>
        {signals.map(s => (
          <div key={s.label}><dt><i style={{ background: s.color }} />{s.label}</dt><dd>{s.count}</dd></div>
        ))}
      </dl>
      {notes}
      {onAsk && unknown > 0 ? (
        <button type="button" className="inventory-evidence" disabled={disabled} onClick={() => onAsk({
          label: "פירוט פריטים לאימות במחסן · פק״ע " + id,
          prompt: "לפי שורות המקור של מוכנות החומרים לפק״ע " + id + ", אילו פריטים חסרים או לא אומתו? הצג מק״ט, שם, כמות נדרשת, יחידה אם ידועה, אומדן מלאי ומועד עדכון לכל שורה. הפרד בין חוסר לבין היעדר מידע. אם אין שורות מקור אל תסיק אילו פריטים חסרים.",
        })}><PressIcon name="toRelease" />פירוט פריטים לאימות במחסן</button>
      ) : null}
      {onAsk && requested + unknown > 0 ? (
        <button type="button" disabled={disabled} onClick={() => onAsk({
          label,
          prompt: "בדוק ברכש בבינה אילו שורות רכש פתוחות מקושרות במפורש לפק״ע " + id + ". הצג בטבלה מספר פק״ע, פריט, ספק, סוג ומספר מסמך, כמות שנותרה, יחידת מידה אם קיימת ומועד אספקה מאומת אם קיים. הפרד בין בקשה להזמנה. אין להסיק מועד אספקה מתאריך המסמך. אם אין קישור מפורש ציין זאת.",
        })}><PressIcon name="dueToday" />{label}</button>
      ) : null}
    </section>
  );
}
